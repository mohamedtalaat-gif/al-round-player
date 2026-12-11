/*!
 * al-round-player, the drawing. Pure functions from numbers to SVG text: no DOM, so Node can run and check them.
 * Every coordinate comes from a validated document, so every number in the markup is finite and inside the plot area.
 * MIT licence.
 */
import { yOf, Y_AXES, METRICS, metricOf } from './core.js';

export const W = 720, H = 300;
export const M = Object.freeze({ l: 62, r: 20, t: 14, b: 42 });
export const SHAPES = 4; // reasons beyond the fourth reuse a shape and a colour; the table under the chart still names them

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function num(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return 'n/a';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a < 1e-3 || a >= 1e5) return v.toExponential(2);
  return String(Number(v.toPrecision(3)));
}

const f1 = (v) => v.toFixed(1);

function niceStep(span, target = 5) {
  const raw = span / target, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
}

/** Tick values inside [lo, hi]. */
export function ticks(lo, hi) {
  const step = niceStep(hi - lo);
  const out = [];
  const first = Math.ceil(lo / step - 1e-9);
  for (let k = 0; k < 40; k++) {
    const v = Number(((first + k) * step).toPrecision(12)); // a multiple of the step, without the drift of adding it up
    if (v > hi + step * 1e-9) break;
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

const pad = ([lo, hi], f = 0.04) => (hi > lo ? [lo - (hi - lo) * f, hi + (hi - lo) * f] : [lo - 1, hi + 1]);

/** The vertical domain of a score: from zero when the scores are not negative, with room above the largest. */
export function yDomain(range) {
  if (!range) return [0, 1];
  let [lo, hi] = range;
  if (lo >= 0) lo = 0;
  if (hi <= lo) hi = lo + 1;
  return [lo, hi + (hi - lo) * 0.06];
}

const circle = (x, y, r) => `M${f1(x - r)} ${f1(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const SHAPE = [
  (x, y) => circle(x, y, 4.5),
  (x, y) => `M${f1(x - 4)} ${f1(y - 4)}h8v8h-8z`,
  (x, y) => `M${f1(x)} ${f1(y - 5.5)}l5.5 5.5l-5.5 5.5l-5.5 -5.5z`,
  (x, y) => `M${f1(x)} ${f1(y - 5.5)}l5 9h-10z`,
];
export const shapePath = (i, x, y) => SHAPE[i % SHAPES](x, y);
const cross = (x, y) => `M${f1(x - 4)} ${f1(y - 4)}l8 8M${f1(x - 4)} ${f1(y + 4)}l8 -8`;

/** Which reason gets which shape and colour: sorted names over the whole document, so a reason keeps its look from round to round. */
export function reasonIndex(doc) {
  const names = new Set();
  for (const r of doc.rounds) for (const c of r.candidates) if (c.proposed) names.add(c.reason ?? 'not stated');
  return new Map([...names].sort().map((n, i) => [n, i]));
}

function frame({ xd, yd, xTitle, yTitle, xTicks, yTicks, plotW = W - M.l - M.r, plotH = H - M.t - M.b, sx, sy }) {
  let s = '';
  for (const t of yTicks) s += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${f1(sy(t))}" y2="${f1(sy(t))}"/><text x="${M.l - 6}" y="${f1(sy(t) + 4)}" text-anchor="end">${esc(num(t))}</text>`;
  for (const t of xTicks) s += `<line class="grid" y1="${M.t}" y2="${H - M.b}" x1="${f1(sx(t))}" x2="${f1(sx(t))}"/><text x="${f1(sx(t))}" y="${H - M.b + 15}" text-anchor="middle">${esc(num(t))}</text>`;
  s += `<line class="axis" x1="${M.l}" x2="${W - M.r}" y1="${H - M.b}" y2="${H - M.b}"/><line class="axis" x1="${M.l}" x2="${M.l}" y1="${M.t}" y2="${H - M.b}"/>`;
  s += `<text class="big" x="${f1(M.l + plotW / 2)}" y="${H - 6}" text-anchor="middle">${esc(xTitle)}</text>`;
  s += `<text class="big" transform="translate(14 ${f1(M.t + plotH / 2)}) rotate(-90)" text-anchor="middle">${esc(yTitle)}</text>`;
  return s;
}

/**
 * The scatter of one round: predicted value against a score. Returns { svg, drawn, missing }, where `drawn` lists
 * { c, x, y } for every candidate on the picture (in SVG units) and `missing` counts those that have no value for the axis.
 *   phase 'before'   every candidate the same, the model's picture before the round
 *   phase 'proposed' proposed compounds by reason, with their intervals
 *   phase 'measured' and the bench values, joined to the predictions
 */
export function scatterSvg({ doc, ext, round, phase, axis, reasons, sel = null }) {
  const xd = pad(ext.x), yd = yDomain(ext.y[axis]);
  const sx = (v) => M.l + ((v - xd[0]) / (xd[1] - xd[0])) * (W - M.l - M.r);
  const sy = (v) => H - M.b - ((v - yd[0]) / (yd[1] - yd[0])) * (H - M.t - M.b);
  let svg = frame({ xd, yd, sx, sy, xTitle: `predicted value${doc.unit ? ` (${doc.unit})` : ''}`, yTitle: Y_AXES[axis], xTicks: ticks(...xd), yTicks: ticks(...yd) });
  const drawn = [];
  let missing = 0;
  for (const c of round.candidates) {
    const v = yOf(c, axis);
    if (v === null) { missing++; continue; }
    drawn.push({ c, x: sx(c.predicted), y: sy(v) });
  }
  const showProposed = phase !== 'before';
  const pool = drawn.filter((d) => !(showProposed && d.c.proposed));
  if (pool.length) svg += `<path class="pool" d="${pool.map((d) => `M${f1(d.x)} ${f1(d.y)}h0`).join('')}"/>`;
  if (showProposed) {
    const prop = drawn.filter((d) => d.c.proposed);
    const whiskers = prop.filter((d) => d.c.interval).map((d) => `M${f1(sx(d.c.interval[0]))} ${f1(d.y)}H${f1(sx(d.c.interval[1]))}`).join('');
    if (whiskers) svg += `<path class="whisk" d="${whiskers}"/>`;
    if (phase === 'measured') {
      const meas = prop.filter((d) => d.c.measured !== null);
      const conn = meas.map((d) => `M${f1(d.x)} ${f1(d.y)}H${f1(sx(d.c.measured))}`).join('');
      if (conn) svg += `<path class="conn" d="${conn}"/>`;
    }
    const byReason = new Map();
    for (const d of prop) { const k = reasons.get(d.c.reason ?? 'not stated') ?? 0; if (!byReason.has(k)) byReason.set(k, []); byReason.get(k).push(d); }
    for (const [k, list] of [...byReason].sort((a, b) => a[0] - b[0])) svg += `<path class="r${k % SHAPES}" d="${list.map((d) => shapePath(k, d.x, d.y)).join('')}"/>`;
    if (phase === 'measured') {
      const ins = [], outs = [], plain = [];
      for (const d of prop) {
        if (d.c.measured === null) continue;
        const x = sx(d.c.measured);
        if (!d.c.interval) plain.push(circle(x, d.y, 2.2));
        else if (d.c.measured >= d.c.interval[0] && d.c.measured <= d.c.interval[1]) ins.push(circle(x, d.y, 3.2));
        else outs.push(cross(x, d.y));
      }
      if (ins.length) svg += `<path class="in" d="${ins.join('')}"/>`;
      if (outs.length) svg += `<path class="out" d="${outs.join('')}"/>`;
      if (plain.length) svg += `<path class="plain" d="${plain.join('')}"/>`;
    }
  }
  if (sel) svg += `<path class="sel" d="${circle(sel.x, sel.y, 9)}"/>`;
  return { svg, drawn, missing, xd, yd };
}

/** Predicted against measured for one round, with the earlier rounds faint behind it. Returns { svg, n }. */
export function pairsSvg({ doc, ext, index, showEarlier }) {
  const d = pad(ext.x);
  const sx = (v) => M.l + ((v - d[0]) / (d[1] - d[0])) * (W - M.l - M.r);
  const sy = (v) => H - M.b - ((v - d[0]) / (d[1] - d[0])) * (H - M.t - M.b);
  const u = doc.unit ? ` (${doc.unit})` : '';
  let svg = frame({ xd: d, yd: d, sx, sy, xTitle: `predicted value${u}`, yTitle: `measured value${u}`, xTicks: ticks(...d), yTicks: ticks(...d) });
  svg += `<path class="id" d="M${f1(sx(d[0]))} ${f1(sy(d[0]))}L${f1(sx(d[1]))} ${f1(sy(d[1]))}"/>`;
  const pairs = (r) => r.candidates.filter((c) => c.proposed && c.measured !== null);
  if (showEarlier) {
    const before = doc.rounds.slice(0, index).flatMap(pairs);
    if (before.length) svg += `<path class="pool" d="${before.map((c) => `M${f1(sx(c.predicted))} ${f1(sy(c.measured))}h0`).join('')}"/>`;
  }
  const cur = pairs(doc.rounds[index]);
  const whiskers = cur.filter((c) => c.interval).map((c) => `M${f1(sx(c.interval[0]))} ${f1(sy(c.measured))}H${f1(sx(c.interval[1]))}`).join('');
  if (whiskers) svg += `<path class="whisk" d="${whiskers}"/>`;
  const ins = [], outs = [], plain = [];
  for (const c of cur) {
    const x = sx(c.predicted), y = sy(c.measured);
    if (!c.interval) plain.push(circle(x, y, 2.6));
    else if (c.measured >= c.interval[0] && c.measured <= c.interval[1]) ins.push(circle(x, y, 3.6));
    else outs.push(cross(x, y));
  }
  if (ins.length) svg += `<path class="in" d="${ins.join('')}"/>`;
  if (outs.length) svg += `<path class="out" d="${outs.join('')}"/>`;
  if (plain.length) svg += `<path class="plain" d="${plain.join('')}"/>`;
  if (!cur.length) svg += `<text class="big" x="${W / 2}" y="${H / 2}" text-anchor="middle">no measured values in this round</text>`;
  return { svg, n: cur.length };
}

/** The domain of a metric on the trend chart. */
export function metricDomain(key, values) {
  const v = values.filter((x) => x !== null);
  if (!v.length) return [0, 1];
  const lo = Math.min(...v), hi = Math.max(...v);
  switch (key) {
    case 'coverage': case 'hit_rate': return [0, 1];
    case 'r': return [Math.max(-1, Math.min(lo, 0) - 0.1), 1];
    case 'bias': { const m = Math.max(Math.abs(lo), Math.abs(hi)) * 1.15 || 1; return [-m, m]; }
    default: return [0, hi > 0 ? hi * 1.1 : 1];
  }
}

/** How one metric moves over the rounds. Returns { svg, points } with { i, x, y, v } for every round that has a value. */
export function trendSvg({ doc, rows, metric, index }) {
  if (!Object.hasOwn(METRICS, metric)) throw new RangeError(`unknown metric "${metric}"`);
  const n = rows.length;
  const values = rows.map((r) => metricOf(r, metric));
  const yd = metricDomain(metric, values);
  const plotW = W - M.l - M.r;
  const px = (i) => M.l + ((i + 0.5) / n) * plotW;
  const sy = (v) => H - M.b - ((v - yd[0]) / (yd[1] - yd[0])) * (H - M.t - M.b);
  const yTitle = METRICS[metric].unit && doc.unit ? `${METRICS[metric].label} (${doc.unit})` : METRICS[metric].label;
  let svg = frame({ xd: [0, n], yd, sx: (i) => px(i), sy, xTitle: 'round', yTitle, xTicks: [], yTicks: ticks(...yd) });
  const every = Math.max(1, Math.ceil(n / 14));
  rows.forEach((r, i) => { if (i % every === 0 || i === index) svg += `<text x="${f1(px(i))}" y="${H - M.b + 15}" text-anchor="middle">${r.round}</text>`; });
  const points = [];
  let d = '', pen = false;
  values.forEach((v, i) => {
    if (v === null) { pen = false; return; }
    points.push({ i, x: px(i), y: sy(v), v });
    d += `${pen ? 'L' : 'M'}${f1(px(i))} ${f1(sy(v))}`;
    pen = true;
  });
  if (d) svg += `<path class="line" d="${d}"/>`;
  if (points.length) svg += `<path class="dots" d="${points.map((p) => `M${f1(p.x)} ${f1(p.y)}h0`).join('')}"/>`;
  else svg += `<text class="big" x="${W / 2}" y="${H / 2}" text-anchor="middle">no round has a value for this</text>`;
  const here = points.find((p) => p.i === index);
  svg += `<line class="mk" x1="${f1(px(index))}" x2="${f1(px(index))}" y1="${M.t}" y2="${H - M.b}"/>`;
  if (here) svg += `<path class="sel" d="${circle(here.x, here.y, 7)}"/>`;
  else svg += `<text x="${f1(px(index))}" y="${M.t + 11}" text-anchor="middle">n/a</text>`;
  return { svg, points, domain: yd };
}
