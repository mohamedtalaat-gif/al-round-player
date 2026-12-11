/*!
 * al-round-player, the calculation. No DOM, so it runs in Node and in the browser alike.
 *
 * An active-learning loop is replayed from the numbers it produced. Each round holds the candidates as the model saw them
 * before the round (a predicted value, an interval, an uncertainty score, an expected-improvement score), which of them the
 * round proposed, and what the bench measured for the proposed ones. Nothing is fitted or predicted here: the page only
 * computes summaries of what it is given (error, bias, coverage of the stated interval, hit rate, how the scores moved) and
 * refuses a file it cannot read without guessing. MIT licence.
 */

import { sha256 } from './sha256.js';

export const VERSION = '1.0.0'; // the same as package.json; a test keeps the two equal

// What a file may hold. Larger files are refused, not cut.
export const LIMITS = Object.freeze({ rounds: 100, candidates: 20000, proposed: 2000, total: 200000, chars: 200, maxAbs: 1e9, problems: 100, csvChars: 20e6 });
// The mean expected improvement is taken over this many of the highest scores of the pool.
export const TOP_K = 30;
export const SCORES = Object.freeze(['uncertainty', 'ei', 'combined']);
// The scores a chart can put on its vertical axis: the three above and the width of the interval.
export const Y_AXES = Object.freeze({ uncertainty: 'uncertainty score', ei: 'expected improvement', combined: 'combined score', width: 'width of the interval' });
export const METRICS = Object.freeze({
  rmse: { label: 'RMSE of the proposed, measured', unit: true },
  mae: { label: 'mean absolute error', unit: true },
  bias: { label: 'bias, measured minus predicted', unit: true },
  r: { label: 'Pearson r, predicted and measured', unit: false },
  coverage: { label: 'measured inside the interval', unit: false },
  hit_rate: { label: 'hit rate of the measured', unit: false },
  mean_uncertainty: { label: 'mean uncertainty score of the pool', unit: false },
  max_ei: { label: 'largest expected improvement in the pool', unit: false },
});

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const missing = (x) => x === null || x === undefined;
const CONTROL = /[\u0000-\u001f\u007f]/;
const SHOWN = (v) => (typeof v === 'string' ? JSON.stringify(v.length > 30 ? `${v.slice(0, 30)}...` : v) : Array.isArray(v) ? 'a list' : isObj(v) ? 'an object' : String(v));

/** A plain-text field: a string without control characters, at most LIMITS.chars long. Returns a problem or ''. */
function textProblem(v, what, { allowEdges = false } = {}) {
  if (typeof v !== 'string') return `${what} must be text, not ${SHOWN(v)}`;
  if (v.length === 0) return `${what} cannot be empty`;
  if (v.length > LIMITS.chars) return `${what} is longer than ${LIMITS.chars} characters`;
  if (CONTROL.test(v)) return `${what} contains a control character`;
  if (!allowEdges && v !== v.trim()) return `${what} has spaces at its ends (nothing is trimmed for you)`;
  return '';
}

const numberProblem = (v, what) => (!finite(v) ? `${what} must be a finite number, not ${SHOWN(v)}` : Math.abs(v) > LIMITS.maxAbs ? `${what} is larger than ${LIMITS.maxAbs} in size` : '');

const DOC_KEYS = ['title', 'unit', 'high_threshold', 'rounds'];
const ROUND_KEYS = ['round', 'note', 'candidates'];
const CAND_KEYS = ['id', 'label', 'predicted', 'interval', 'ci_width', 'uncertainty', 'ei', 'combined', 'reason', 'proposed', 'measured'];

/**
 * Check a document and return { ok, errors, warnings, doc }. `doc` is a clean copy (only the known fields, every optional
 * field either a value or null) when ok, otherwise null. Nothing is repaired: a text with spaces at its ends, a number given
 * as text, an unknown field or a measured value on a compound that was not proposed are errors that name the place.
 *
 *   { title?, unit?, high_threshold?, rounds: [ { round: 1, note?, candidates: [
 *       { id, predicted, interval: [lo, hi] | ci_width, uncertainty?, ei?, combined?, reason?, label?, proposed?, measured? } ] } ] }
 *
 * ci_width is the full width of an interval centred on the prediction; interval gives the two ends and must contain the
 * prediction. Give one of them or none. Round numbers must rise; gaps are allowed (a round may have no file).
 */
export function validateRounds(doc) {
  const errors = [];
  const warnings = [];
  let more = false;
  const add = (m) => { if (errors.length < LIMITS.problems) errors.push(m); else more = true; };
  const full = () => errors.length >= LIMITS.problems;
  const done = (out) => {
    if (more || full()) errors.push(`the list stops at the first ${LIMITS.problems} problems; more may follow`);
    return { ok: errors.length === 0, errors, warnings, doc: errors.length === 0 ? out : null };
  };
  if (!isObj(doc)) { add('the file must hold one object with a "rounds" list'); return done(null); }
  for (const k of Object.keys(doc)) if (!DOC_KEYS.includes(k)) add(`unknown field "${k}" (known: ${DOC_KEYS.join(', ')})`);
  const out = { title: null, unit: null, high_threshold: null, rounds: [] };
  if (!missing(doc.title)) { const p = textProblem(doc.title, 'title', { allowEdges: true }); if (p) add(p); else out.title = doc.title; }
  if (!missing(doc.unit)) { const p = textProblem(doc.unit, 'unit'); if (p) add(p); else out.unit = doc.unit; }
  if (!missing(doc.high_threshold)) { const p = numberProblem(doc.high_threshold, 'high_threshold'); if (p) add(p); else out.high_threshold = doc.high_threshold; }
  if (!Array.isArray(doc.rounds)) { add('"rounds" must be a list'); return done(null); }
  if (doc.rounds.length === 0) add('"rounds" is empty');
  if (doc.rounds.length > LIMITS.rounds) add(`more than ${LIMITS.rounds} rounds (${doc.rounds.length})`);
  let total = 0, last = -Infinity;
  const measuredIn = new Map();
  let reused = 0;
  for (let ri = 0; ri < doc.rounds.length && ri < LIMITS.rounds && !full(); ri++) {
    const r = doc.rounds[ri];
    const at = `round entry ${ri + 1}`;
    if (!isObj(r)) { add(`${at}: not an object`); continue; }
    for (const k of Object.keys(r)) if (!ROUND_KEYS.includes(k)) add(`${at}: unknown field "${k}"`);
    const o = { round: null, note: null, candidates: [] };
    if (!Number.isInteger(r.round) || r.round < 1 || r.round > 1e6) add(`${at}: "round" must be a whole number from 1`);
    else if (r.round <= last) add(`${at}: round ${r.round} does not come after round ${last} (the rounds must rise, with no repeats)`);
    else { o.round = r.round; last = r.round; }
    const label = `round ${Number.isInteger(r.round) ? r.round : ri + 1}`;
    if (!missing(r.note)) { const p = textProblem(r.note, `${label}: note`, { allowEdges: true }); if (p) add(p); else o.note = r.note; }
    if (!Array.isArray(r.candidates) || r.candidates.length === 0) { add(`${label}: "candidates" must be a list with at least one entry`); continue; }
    if (r.candidates.length > LIMITS.candidates) { add(`${label}: more than ${LIMITS.candidates} candidates (${r.candidates.length})`); continue; }
    total += r.candidates.length;
    if (total > LIMITS.total) { add(`more than ${LIMITS.total} candidates in all`); break; }
    const ids = new Set();
    let proposed = 0;
    const roundMeasured = [];
    for (let ci = 0; ci < r.candidates.length && !full(); ci++) {
      const c = r.candidates[ci];
      const where = `${label}, candidate ${ci + 1}${isObj(c) && typeof c.id === 'string' ? ` (${c.id.slice(0, 40)})` : ''}`;
      if (!isObj(c)) { add(`${where}: not an object`); continue; }
      let bad = false;
      const fail = (m) => { add(`${where}: ${m}`); bad = true; };
      for (const k of Object.keys(c)) if (!CAND_KEYS.includes(k)) fail(`unknown field "${k}"`);
      const n = { id: null, label: null, predicted: null, interval: null, uncertainty: null, ei: null, combined: null, reason: null, proposed: false, measured: null };
      let p = textProblem(c.id, 'id');
      if (p) fail(p); else if (ids.has(c.id)) fail(`id "${c.id}" is used twice in this round`); else { ids.add(c.id); n.id = c.id; }
      if (!missing(c.label)) { p = textProblem(c.label, 'label', { allowEdges: true }); if (p) fail(p); else n.label = c.label; }
      p = numberProblem(c.predicted, 'predicted');
      if (p) fail(p); else n.predicted = c.predicted;
      if (!missing(c.interval) && !missing(c.ci_width)) fail('give "interval" or "ci_width", not both');
      else if (!missing(c.interval)) {
        if (!Array.isArray(c.interval) || c.interval.length !== 2) fail('"interval" must be a list of two numbers, [low, high]');
        else {
          const pl = numberProblem(c.interval[0], 'interval low') || numberProblem(c.interval[1], 'interval high');
          if (pl) fail(pl);
          else if (c.interval[0] > c.interval[1]) fail('the interval has its low end above its high end');
          else if (n.predicted !== null && (n.predicted < c.interval[0] || n.predicted > c.interval[1])) fail('the interval does not contain the predicted value');
          else n.interval = [c.interval[0], c.interval[1]];
        }
      } else if (!missing(c.ci_width)) {
        p = numberProblem(c.ci_width, 'ci_width');
        if (p) fail(p);
        else if (c.ci_width < 0) fail('ci_width cannot be negative');
        else if (n.predicted !== null) n.interval = [n.predicted - c.ci_width / 2, n.predicted + c.ci_width / 2]; // both bounded by LIMITS.maxAbs, so finite
      }
      for (const k of SCORES) {
        if (missing(c[k])) continue;
        p = numberProblem(c[k], k);
        if (p) fail(p);
        else if ((k === 'uncertainty' || k === 'ei') && c[k] < 0) fail(`${k} cannot be negative`);
        else n[k] = c[k];
      }
      if (!missing(c.reason)) { p = textProblem(c.reason, 'reason'); if (p) fail(p); else n.reason = c.reason; }
      if (!missing(c.proposed) && typeof c.proposed !== 'boolean') fail(`"proposed" must be true or false, not ${SHOWN(c.proposed)}`);
      else n.proposed = c.proposed === true;
      if (!missing(c.measured)) {
        p = numberProblem(c.measured, 'measured');
        if (p) fail(p);
        else if (n.proposed !== true) fail('a measured value on a compound that was not proposed in this round');
        else n.measured = c.measured;
      }
      if (n.proposed) proposed++;
      if (!bad) { o.candidates.push(n); if (n.measured !== null) roundMeasured.push(n.id); if (measuredIn.has(n.id)) reused++; }
    }
    if (proposed > LIMITS.proposed) add(`${label}: more than ${LIMITS.proposed} proposed compounds (${proposed})`);
    for (const id of roundMeasured) measuredIn.set(id, o.round);
    out.rounds.push(o);
  }
  if (reused) warnings.push(`${reused} candidate${reused === 1 ? ' was' : 's were'} already measured in an earlier round and appear${reused === 1 ? 's' : ''} as candidates again`);
  return done(out);
}

// ---- summaries ---------------------------------------------------------------------------------------------------

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/**
 * Error statistics of pairs { predicted, measured, interval }. Error is measured minus predicted. Pearson r needs three
 * pairs and a spread in both variables, otherwise it is null; coverage is taken over the pairs that have an interval.
 */
export function errorStats(pairs) {
  const n = pairs.length;
  const none = { n, bias: null, mae: null, rmse: null, r: null, coverage: null, n_interval: 0, mean_width: null };
  if (n === 0) return none;
  const e = pairs.map((p) => p.measured - p.predicted);
  const withInterval = pairs.filter((p) => p.interval);
  const px = pairs.map((p) => p.predicted), my = pairs.map((p) => p.measured);
  let r = null;
  if (n >= 3) {
    const mx = mean(px), mm = mean(my);
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < n; i++) { const dx = px[i] - mx, dy = my[i] - mm; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    if (sxx > 0 && syy > 0) r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  }
  return {
    n, bias: mean(e), mae: mean(e.map(Math.abs)), rmse: Math.sqrt(mean(e.map((x) => x * x))), r,
    coverage: withInterval.length ? withInterval.filter((p) => p.measured >= p.interval[0] && p.measured <= p.interval[1]).length / withInterval.length : null,
    n_interval: withInterval.length,
    mean_width: withInterval.length ? mean(withInterval.map((p) => p.interval[1] - p.interval[0])) : null,
  };
}

/** The proposed compounds of a round that have a measured value, as pairs. */
export const pairsOf = (round) => round.candidates.filter((c) => c.proposed && c.measured !== null).map((c) => ({ id: c.id, predicted: c.predicted, measured: c.measured, interval: c.interval }));

const topMean = (values, k) => {
  if (!values.length) return null;
  const top = [...values].sort((a, b) => b - a).slice(0, k);
  return mean(top);
};

/** Everything the page shows about one round of a validated document. `threshold` is the document's high_threshold or null. */
export function summarizeRound(round, threshold = null) {
  const cands = round.candidates;
  const proposed = cands.filter((c) => c.proposed);
  const pairs = pairsOf(round);
  const vals = (list, k) => list.map((c) => c[k]).filter((v) => v !== null);
  const unc = vals(cands, 'uncertainty'), uncP = vals(proposed, 'uncertainty'), ei = vals(cands, 'ei');
  const reasons = new Map();
  for (const c of proposed) reasons.set(c.reason ?? 'not stated', (reasons.get(c.reason ?? 'not stated') || 0) + 1);
  const hits = threshold === null || pairs.length === 0 ? null : { n_measured: pairs.length, n_high: pairs.filter((p) => p.measured >= threshold).length };
  if (hits) hits.rate = hits.n_high / hits.n_measured;
  return {
    round: round.round, n_candidates: cands.length, n_proposed: proposed.length, n_measured: pairs.length, n_pending: proposed.length - pairs.length,
    predicted_min: Math.min(...cands.map((c) => c.predicted)), predicted_max: Math.max(...cands.map((c) => c.predicted)),
    mean_uncertainty: unc.length ? mean(unc) : null, mean_uncertainty_proposed: uncP.length ? mean(uncP) : null,
    max_ei: ei.length ? Math.max(...ei) : null, mean_ei_top: topMean(ei, TOP_K),
    reasons: [...reasons].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n || (a.reason < b.reason ? -1 : 1)),
    errors: errorStats(pairs), hits,
  };
}

/** One summary per round, with the number of compounds measured before the round and after it. */
export function trajectory(doc, threshold = doc.high_threshold) {
  let before = 0;
  return doc.rounds.map((r) => {
    const s = summarizeRound(r, threshold);
    const row = { ...s, n_assayed_before: before, n_assayed_after: before + s.n_measured };
    before += s.n_measured;
    return row;
  });
}

/** The value of a metric (a key of METRICS) in one row of trajectory(), or null where the round has none. */
export function metricOf(row, key) {
  switch (key) {
    case 'rmse': case 'mae': case 'bias': case 'r': case 'coverage': return row.errors[key];
    case 'hit_rate': return row.hits ? row.hits.rate : null;
    case 'mean_uncertainty': return row.mean_uncertainty;
    case 'max_ei': return row.max_ei;
    default: throw new RangeError(`unknown metric "${key}" (known: ${Object.keys(METRICS).join(', ')})`);
  }
}

/** The value a candidate has for a vertical axis of the scatter, or null. */
export function yOf(c, axis) {
  if (axis === 'width') return c.interval ? c.interval[1] - c.interval[0] : null;
  if (!SCORES.includes(axis)) throw new RangeError(`unknown axis "${axis}" (known: ${Object.keys(Y_AXES).join(', ')})`);
  return c[axis];
}

/** The vertical axes at least one candidate of the round has a value for. */
export function availableAxes(round) {
  return Object.keys(Y_AXES).filter((a) => round.candidates.some((c) => yOf(c, a) !== null));
}

/** Extents over the whole document, so that the axes do not move from round to round: { x: [lo, hi], y: { axis: [lo, hi] } }. */
export function extents(doc) {
  let xl = Infinity, xh = -Infinity;
  const y = {};
  for (const a of Object.keys(Y_AXES)) y[a] = [Infinity, -Infinity];
  for (const r of doc.rounds) {
    for (const c of r.candidates) {
      const xs = [c.predicted];
      if (c.interval) xs.push(c.interval[0], c.interval[1]);
      if (c.measured !== null) xs.push(c.measured);
      for (const v of xs) { if (v < xl) xl = v; if (v > xh) xh = v; }
      for (const a of Object.keys(Y_AXES)) {
        const v = yOf(c, a);
        if (v !== null) { if (v < y[a][0]) y[a][0] = v; if (v > y[a][1]) y[a][1] = v; }
      }
    }
  }
  for (const a of Object.keys(y)) if (y[a][0] === Infinity) y[a] = null;
  return { x: [xl, xh], y };
}

const fmt = (v, d = 3) => (v === null ? 'n/a' : String(Number(v.toPrecision(d))));

/** One sentence that says what the picture shows, for the text alternative of the chart. */
export function describeRound(s, phase, unit = null) {
  const u = unit ? ` ${unit}` : '';
  const head = `Round ${s.round}: ${s.n_candidates} candidates, ${s.n_proposed} proposed, ${s.n_measured} measured${s.n_pending ? ` and ${s.n_pending} still without a measurement` : ''}.`;
  if (phase === 'before') return `${head} Predicted values run from ${fmt(s.predicted_min)} to ${fmt(s.predicted_max)}${u}.`;
  const why = s.reasons.length ? ` Proposed for: ${s.reasons.map((x) => `${x.reason} (${x.n})`).join(', ')}.` : '';
  if (phase === 'proposed' || s.n_measured === 0) return `${head}${why}`;
  const e = s.errors;
  return `${head}${why} Measured minus predicted: bias ${fmt(e.bias)}${u}, RMSE ${fmt(e.rmse)}${u}${e.coverage === null ? '' : `, ${fmt(e.coverage * 100, 3)}% inside the stated interval`}${s.hits ? `, ${s.hits.n_high} of ${s.hits.n_measured} at or above the threshold` : ''}.`;
}

// ---- the record --------------------------------------------------------------------------------------------------

// Keys sorted at every level, so the same content always gives the same text.
function canonical(x) {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`;
  return JSON.stringify(x);
}

/**
 * The record of what is shown: a SHA-256 of the validated document as canonical JSON, the counts, and a SHA-256 of the rules
 * the summaries follow. Deterministic on purpose (no date, no machine). Throws a RangeError with the first problem when the
 * document is not valid.
 */
export function provenance(doc) {
  const v = validateRounds(doc);
  if (!v.ok) throw new RangeError(`the document cannot be summarised: ${v.errors[0]}`);
  const rules = {
    error: 'measured minus predicted, over the proposed compounds that have a measured value',
    bias: 'mean of the error', mae: 'mean of the absolute error', rmse: 'square root of the mean of the squared error',
    r: 'Pearson r of predicted and measured, from three pairs, null without a spread in both',
    interval: 'ci_width is the full width of an interval centred on the prediction; an interval is [low, high] and must contain the prediction',
    coverage: 'share of the measured values inside their interval, over the pairs that have one (ends included)',
    hit: 'a measured value at or above high_threshold; no rate is given without a threshold',
    topK: TOP_K, meanEiTop: 'mean of the topK largest ei values of the pool', limits: LIMITS,
  };
  const rounds = v.doc.rounds;
  const counts = {
    rounds: rounds.length,
    candidates: rounds.reduce((s, r) => s + r.candidates.length, 0),
    proposed: rounds.reduce((s, r) => s + r.candidates.filter((c) => c.proposed).length, 0),
    measured: rounds.reduce((s, r) => s + r.candidates.filter((c) => c.measured !== null).length, 0),
  };
  return { tool: 'al-round-player', version: VERSION, inputSha256: sha256(canonical(v.doc)), counts, rules, rulesSha256: sha256(canonical(rules)) };
}

// ---- reading the engine's files -----------------------------------------------------------------------------------

/**
 * Read CSV text into a list of rows of text. Quoted fields, doubled quotes inside them, CRLF and a leading byte-order mark
 * are handled. A quote that is never closed, a row of the wrong length or text beyond LIMITS.csvChars throws a RangeError.
 */
export function parseCsv(text) {
  if (typeof text !== 'string') throw new RangeError('the CSV must be given as text');
  if (text.length > LIMITS.csvChars) throw new RangeError(`the CSV is longer than ${LIMITS.csvChars} characters`);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = '', quoted = false, started = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (closed && ch !== ',' && ch !== '\n' && ch !== '\r') throw new RangeError('the CSV has text after the closing quote of a field');
    closed = false;
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } } else field += ch;
    } else if (ch === '"' && field === '' && !started) { quoted = true; started = true; }
    else if (ch === ',') { row.push(field); field = ''; started = false; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = ''; started = false;
      if (!(row.length === 1 && row[0] === '')) rows.push(row);
      row = [];
    } else { field += ch; started = true; }
  }
  if (quoted) throw new RangeError('the CSV has a quoted field that is never closed');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) throw new RangeError('the CSV is empty');
  const width = rows[0].length;
  rows.forEach((r, i) => { if (r.length !== width) throw new RangeError(`CSV line ${i + 1} has ${r.length} fields, the header has ${width}`); });
  return rows;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const cell = (v, what, where) => {
  if (!NUMBER.test(v.trim())) throw new RangeError(`${where}: ${what} "${v.length > 30 ? `${v.slice(0, 30)}...` : v}" is not a number`);
  return Number(v);
};

/** The column names the BBB Engine writes in its per-round files, and the field of this tool each one is read into. */
export const ENGINE_COLUMNS = Object.freeze({
  compound_id: 'id', predicted_kpuu: 'predicted', predicted_ci_width: 'ci_width', uncertainty_score: 'uncertainty', ei_score: 'ei', combined_score: 'combined', selection_reason: 'reason',
});

/**
 * One round from a CSV of proposals in the engine's column names. Every row is a proposed compound; compound_id and
 * predicted_kpuu are required, the other columns of the table above are read when they are there, and any other column (the
 * structure, for one) is not read. Returns a round object ready for validateRounds.
 */
export function roundFromCsv(text, round) {
  const rows = parseCsv(text);
  const head = rows[0].map((h) => h.trim());
  for (const need of ['compound_id', 'predicted_kpuu']) if (!head.includes(need)) throw new RangeError(`the CSV has no column "${need}"`);
  const seen = new Set();
  head.forEach((h) => { if (seen.has(h)) throw new RangeError(`the CSV has the column "${h}" twice`); seen.add(h); });
  const candidates = rows.slice(1).map((r, i) => {
    const where = `CSV line ${i + 2}`;
    const c = { proposed: true };
    head.forEach((h, j) => {
      const field = Object.hasOwn(ENGINE_COLUMNS, h) ? ENGINE_COLUMNS[h] : null;
      if (!field || r[j].trim() === '') return;
      c[field] = field === 'id' || field === 'reason' ? r[j] : cell(r[j], h, where);
    });
    return c;
  });
  return { round, candidates };
}

/**
 * A copy of `round` with measured values added from a CSV with the columns id and measured. A compound that is not in the
 * round, an id given twice, an empty or non-numeric value is a RangeError; compounds without a line stay unmeasured.
 */
export function attachMeasured(round, text) {
  const rows = parseCsv(text);
  const head = rows[0].map((h) => h.trim());
  const iId = head.indexOf('id'), iM = head.indexOf('measured');
  if (iId < 0 || iM < 0) throw new RangeError('the measured values need the columns "id" and "measured"');
  const by = new Map();
  rows.slice(1).forEach((r, i) => {
    const where = `measured line ${i + 2}`;
    if (by.has(r[iId])) throw new RangeError(`${where}: id "${r[iId]}" is given twice`);
    by.set(r[iId], cell(r[iM], 'measured', where));
  });
  const ids = new Set(round.candidates.map((c) => c.id));
  for (const id of by.keys()) if (!ids.has(id)) throw new RangeError(`measured values for "${id}", which is not a candidate of round ${round.round}`);
  return { ...round, candidates: round.candidates.map((c) => (by.has(c.id) ? { ...c, measured: by.get(c.id) } : c)) };
}
