import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, validateRounds, provenance, summarizeRound, trajectory, errorStats, metricOf, METRICS, extents, availableAxes, describeRound, parseCsv, roundFromCsv } from '../src/core.js';

// Seeded, so a failure repeats. The seeds are fixed in the file; to explore, change them and run again.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ODD = [0, -0, 1e-300, -1e-300, 1e300, -1e300, Infinity, -Infinity, NaN, null, undefined, '2', 'abc', '', ' a ', 'a\nb', true, false, [], [1], {}, 5e-324, Number.MAX_SAFE_INTEGER, -1, 1e9, 1e9 + 1];
const show = (x) => JSON.stringify(x, (k, v) => (v === undefined ? '<undefined>' : typeof v === 'number' && !Number.isFinite(v) ? String(v) : v));
const finite = (x) => typeof x === 'number' && Number.isFinite(x);

// A document that is meant to be valid. Optional fields come and go at random.
function validDoc(r) {
  const nr = 1 + Math.floor(r() * 5);
  let round = 0;
  const rounds = [];
  const used = new Set();
  for (let i = 0; i < nr; i++) {
    round += 1 + Math.floor(r() * 3);
    const n = 1 + Math.floor(r() * 40);
    const candidates = [];
    for (let j = 0; j < n; j++) {
      let id;
      do id = `c${Math.floor(r() * 100000)}`; while (used.has(id));
      used.add(id);
      const c = { id, predicted: (r() - 0.5) * 10 };
      if (r() < 0.6) c.ci_width = r() * 4; else if (r() < 0.5) c.interval = [c.predicted - r() * 2, c.predicted + r() * 2];
      if (r() < 0.7) c.uncertainty = r();
      if (r() < 0.6) c.ei = r() < 0.2 ? 0 : r();
      if (r() < 0.3) c.combined = (r() - 0.5) * 3;
      if (r() < 0.5) { c.proposed = true; if (r() < 0.8) c.reason = r() < 0.5 ? 'max_uncertainty' : 'expected_improvement'; if (r() < 0.7) c.measured = c.predicted + (r() - 0.5) * 3; }
      candidates.push(c);
    }
    rounds.push({ round, candidates });
  }
  const d = { rounds };
  if (r() < 0.5) d.high_threshold = (r() - 0.5) * 4;
  if (r() < 0.5) d.unit = 'u';
  return d;
}

// Independent reference for the summaries, written out directly from the definitions on the raw input.
function reference(raw, threshold) {
  const props = raw.candidates.filter((c) => c.proposed === true);
  const prs = props.filter((c) => c.measured !== undefined);
  const out = { n_candidates: raw.candidates.length, n_proposed: props.length, n_measured: prs.length };
  const e = prs.map((c) => c.measured - c.predicted);
  out.bias = e.length ? e.reduce((a, b) => a + b, 0) / e.length : null;
  out.rmse = e.length ? Math.sqrt(e.reduce((a, b) => a + b * b, 0) / e.length) : null;
  out.mae = e.length ? e.reduce((a, b) => a + Math.abs(b), 0) / e.length : null;
  const iv = (c) => (c.interval ? c.interval : c.ci_width !== undefined ? [c.predicted - c.ci_width / 2, c.predicted + c.ci_width / 2] : null);
  const withIv = prs.filter((c) => iv(c));
  out.coverage = withIv.length ? withIv.filter((c) => c.measured >= iv(c)[0] && c.measured <= iv(c)[1]).length / withIv.length : null;
  out.hits = threshold !== undefined && prs.length ? prs.filter((c) => c.measured >= threshold).length / prs.length : null;
  const unc = raw.candidates.filter((c) => c.uncertainty !== undefined).map((c) => c.uncertainty);
  out.mean_uncertainty = unc.length ? unc.reduce((a, b) => a + b, 0) / unc.length : null;
  const ei = raw.candidates.filter((c) => c.ei !== undefined).map((c) => c.ei);
  out.max_ei = ei.length ? Math.max(...ei) : null;
  return out;
}
const close = (a, b, label) => (a === null || b === null ? assert.equal(a, b, label) : assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${label}: ${a} vs ${b}`));

test('fuzz: a valid document is accepted, every summary matches an independent calculation, and the record is stable (6 seeds x 400 documents)', () => {
  let docs = 0;
  for (const seed of [20261210, 1, 2, 3, 4, 5]) {
    const r = rng(seed);
    for (let i = 0; i < 400; i++) {
      const raw = validDoc(r);
      const label = `seed ${seed} document ${i}`;
      const v = validateRounds(raw);
      assert.equal(v.ok, true, `${label}: ${v.errors}`);
      docs++;
      const t = trajectory(v.doc);
      assert.equal(t.length, raw.rounds.length, label);
      let before = 0;
      t.forEach((row, k) => {
        const ref = reference(raw.rounds[k], raw.high_threshold);
        const l = `${label}, round ${row.round}`;
        assert.deepEqual([row.n_candidates, row.n_proposed, row.n_measured], [ref.n_candidates, ref.n_proposed, ref.n_measured], l);
        close(row.errors.bias, ref.bias, `${l} bias`);
        close(row.errors.rmse, ref.rmse, `${l} rmse`);
        close(row.errors.mae, ref.mae, `${l} mae`);
        close(row.errors.coverage, ref.coverage, `${l} coverage`);
        close(row.hits ? row.hits.rate : null, ref.hits, `${l} hit rate`);
        close(row.mean_uncertainty, ref.mean_uncertainty, `${l} mean uncertainty`);
        close(row.max_ei, ref.max_ei, `${l} max ei`);
        assert.equal(row.n_assayed_before, before, l);
        before += row.n_measured;
        // invariants
        if (row.errors.n) {
          assert.ok(row.errors.rmse + 1e-12 >= Math.abs(row.errors.bias) && row.errors.rmse + 1e-12 >= row.errors.mae, `${l}: rmse below |bias| or mae`);
          if (row.errors.coverage !== null) assert.ok(row.errors.coverage >= 0 && row.errors.coverage <= 1, l);
          if (row.errors.r !== null) assert.ok(row.errors.r >= -1 && row.errors.r <= 1, `${l}: r = ${row.errors.r}`);
        } else for (const k of ['bias', 'mae', 'rmse', 'r', 'coverage']) assert.equal(row.errors[k], null, `${l}: ${k} without a pair`);
        for (const k of Object.keys(METRICS)) { const m = metricOf(row, k); assert.ok(m === null || finite(m), `${l}: ${k}`); }
        assert.equal(row.reasons.reduce((s, x) => s + x.n, 0), row.n_proposed, l);
        assert.ok(describeRound(row, 'measured').startsWith(`Round ${row.round}:`), l);
      });
      const e = extents(v.doc);
      assert.ok(e.x[0] <= e.x[1], label);
      for (const rd of v.doc.rounds) for (const a of availableAxes(rd)) assert.ok(e.y[a] && e.y[a][0] <= e.y[a][1], `${label}: axis ${a}`);
      const p = provenance(raw);
      assert.match(p.inputSha256, /^[0-9a-f]{64}$/, label);
      assert.deepEqual(p, provenance(JSON.parse(JSON.stringify(raw))), `${label}: the record changes with a copy`);
    }
  }
  assert.equal(docs, 2400);
});

test('fuzz: the order of the candidates and the names of the ids change no summary', () => {
  const r = rng(77);
  for (let i = 0; i < 300; i++) {
    const raw = validDoc(r);
    const shuffled = JSON.parse(JSON.stringify(raw));
    for (const rd of shuffled.rounds) {
      for (let k = rd.candidates.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [rd.candidates[k], rd.candidates[j]] = [rd.candidates[j], rd.candidates[k]]; }
      rd.candidates.forEach((c, k) => { c.id = `renamed-${k}`; });
    }
    const a = trajectory(validateRounds(raw).doc), b = trajectory(validateRounds(shuffled).doc);
    a.forEach((row, k) => {
      for (const key of Object.keys(METRICS)) {
        const x = metricOf(row, key), y = metricOf(b[k], key);
        if (x === null || y === null) assert.equal(x, y, `document ${i} round ${row.round} ${key}`);
        else assert.ok(Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x)), `document ${i} round ${row.round} ${key}: ${x} vs ${y}`);
      }
      assert.deepEqual(row.reasons, b[k].reasons);
    });
  }
});

test('fuzz: shifting predicted and measured together, or scaling both, leaves r unchanged and moves the error as it should', () => {
  const r = rng(5);
  for (let i = 0; i < 500; i++) {
    const n = 3 + Math.floor(r() * 20);
    const pairs = Array.from({ length: n }, () => { const p = (r() - 0.5) * 10; return { predicted: p, measured: p + (r() - 0.5) * 4, interval: null }; });
    const base = errorStats(pairs);
    const shift = (r() - 0.5) * 100, scale = 0.1 + r() * 10;
    const moved = errorStats(pairs.map((q) => ({ predicted: q.predicted + shift, measured: q.measured + shift, interval: null })));
    const scaled = errorStats(pairs.map((q) => ({ predicted: q.predicted * scale, measured: q.measured * scale, interval: null })));
    if (base.r !== null) { assert.ok(Math.abs(moved.r - base.r) < 1e-9, `shift r, case ${i}`); assert.ok(Math.abs(scaled.r - base.r) < 1e-9, `scale r, case ${i}`); }
    assert.ok(Math.abs(moved.rmse - base.rmse) < 1e-9 * Math.max(1, Math.abs(shift)), `shift rmse, case ${i}`);
    assert.ok(Math.abs(scaled.rmse - base.rmse * scale) < 1e-9 * Math.max(1, base.rmse * scale), `scale rmse, case ${i}`);
  }
});

function hostileDoc(r) {
  const pick = (a) => a[Math.floor(r() * a.length)];
  const val = () => (r() < 0.3 ? pick(ODD) : (r() - 0.5) * 20);
  const cand = () => {
    if (r() < 0.04) return pick(ODD);
    const c = {};
    for (const k of ['id', 'predicted', 'interval', 'ci_width', 'uncertainty', 'ei', 'combined', 'reason', 'label', 'proposed', 'measured', 'extra']) {
      if (r() > 0.55) continue;
      c[k] = k === 'id' ? (r() < 0.8 ? `c${Math.floor(r() * 50)}` : pick(ODD)) : k === 'interval' ? (r() < 0.5 ? [val(), val()] : pick(ODD)) : k === 'proposed' ? (r() < 0.7 ? true : pick(ODD)) : k === 'reason' || k === 'label' ? (r() < 0.7 ? 'text' : pick(ODD)) : val();
    }
    return c;
  };
  const round = (i) => (r() < 0.05 ? pick(ODD) : { ...(r() < 0.9 ? { round: r() < 0.9 ? i + 1 : pick(ODD) } : {}), ...(r() < 0.1 ? { note: pick(ODD) } : {}), candidates: r() < 0.05 ? pick(ODD) : Array.from({ length: Math.floor(r() * 8) }, cand) });
  const d = { rounds: r() < 0.05 ? pick(ODD) : Array.from({ length: Math.floor(r() * 5) }, (_, i) => round(i)) };
  if (r() < 0.2) d.unit = pick(ODD);
  if (r() < 0.2) d.high_threshold = val();
  if (r() < 0.1) d.title = pick(ODD);
  return r() < 0.03 ? pick(ODD) : d;
}

// A valid document with a few things broken in it, so that the accepted and the refused cases both stay frequent.
function mutated(r) {
  const pick = (a) => a[Math.floor(r() * a.length)];
  const d = validDoc(r);
  const n = r() < 0.3 ? 0 : 1 + Math.floor(r() * 2);
  for (let m = 0; m < n; m++) {
    if (!Array.isArray(d.rounds) || !d.rounds.length) break;
    const rd = pick(d.rounds);
    if (!rd || !Array.isArray(rd.candidates) || !rd.candidates.length) break;
    const c = pick(rd.candidates);
    const keys = Object.keys(c);
    switch (Math.floor(r() * 7)) {
      case 0: c[pick(keys)] = pick(ODD); break;
      case 1: delete c[pick(keys)]; break;
      case 2: c.extra = 1; break;
      case 3: c.id = pick(rd.candidates).id; break;
      case 4: rd.round = pick(ODD); break;
      case 5: c.proposed = false; break;
      default: d[pick(['unit', 'title', 'high_threshold', 'rounds', 'note'])] = pick(ODD); break;
    }
  }
  return d;
}

test('fuzz: hostile documents never throw; ok agrees with the error list; what is accepted can be summarised and recorded (6 seeds x 2500)', () => {
  let ok = 0, refused = 0;
  for (const seed of [20261210, 1, 2, 3, 4, 5]) {
    const r = rng(seed);
    for (let i = 0; i < 2500; i++) {
      const input = r() < 0.3 ? hostileDoc(r) : mutated(r);
      const label = `seed ${seed} case ${i}: ${show(input).slice(0, 400)}`;
      let v;
      try { v = validateRounds(input); } catch (e) { assert.fail(`${label}: threw ${e}`); }
      assert.equal(v.ok, v.errors.length === 0, label);
      assert.equal(v.doc === null, !v.ok, label);
      assert.ok(v.errors.every((m) => typeof m === 'string' && m.length > 8), label);
      assert.ok(v.errors.length <= LIMITS.problems + 1, label);
      if (!v.ok) {
        refused++;
        assert.throws(() => provenance(input), RangeError, label);
        continue;
      }
      ok++;
      const t = trajectory(v.doc);
      for (const row of t) for (const k of Object.keys(METRICS)) { const m = metricOf(row, k); assert.ok(m === null || finite(m), `${label}: ${k} = ${m}`); }
      assert.match(provenance(input).inputSha256, /^[0-9a-f]{64}$/, label);
      const nIn = input.rounds.reduce((s, rd) => s + rd.candidates.length, 0), nOut = v.doc.rounds.reduce((s, rd) => s + rd.candidates.length, 0);
      assert.equal(nOut, nIn, `${label}: a candidate was lost`);
    }
  }
  assert.ok(refused > 3000, `only ${refused} documents were refused: the generator is not hostile enough`);
  assert.ok(ok > 1500, `only ${ok} documents were accepted: the generator refuses too much`);
});

test('fuzz: random text given to the CSV reader either parses to equal-width rows or throws a RangeError', () => {
  const r = rng(11);
  const alphabet = ['a', 'b', '1', '-', '.', 'e', ',', ',', '\n', '\r\n', '"', '""', ' ', 'compound_id', 'predicted_kpuu', '﻿', '\u0000'];
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: Math.floor(r() * 40) }, () => alphabet[Math.floor(r() * alphabet.length)]).join('');
    try {
      const rows = parseCsv(text);
      assert.ok(rows.length >= 1 && rows.every((x) => x.length === rows[0].length), `case ${i}: ${show(text)}`);
    } catch (e) { assert.ok(e instanceof RangeError, `case ${i}: ${show(text)}: ${e}`); }
    try { roundFromCsv(text, 1); } catch (e) { assert.ok(e instanceof RangeError, `case ${i}: ${show(text)}: ${e}`); }
  }
});
