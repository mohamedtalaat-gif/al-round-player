import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRounds, trajectory, extents, availableAxes, METRICS, Y_AXES, yOf, metricOf } from '../src/core.js';
import { W, H, M, esc, num, ticks, yDomain, shapePath, reasonIndex, scatterSvg, pairsSvg, trendSvg, metricDomain } from '../src/draw.js';

const good = (doc) => { const v = validateRounds(doc); assert.equal(v.ok, true, v.errors.join('; ')); return v.doc; };
const demo = good(JSON.parse(readFileSync(new URL('../demo/rounds.json', import.meta.url), 'utf8')));

// Markers are a few pixels wide around the point they mark; a point on an axis may reach this far past the plot area.
const MARK = 6;
const inside = (x, y) => x >= M.l - MARK && x <= W - M.r + MARK && y >= M.t - MARK && y <= H - M.b + MARK;

/** Every pair of coordinates the markup gives as an absolute move or line, and every horizontal run, checked to be in the plot area. */
function checkMarkup(svg, what) {
  assert.doesNotMatch(svg, /NaN|undefined|Infinity|null/, `${what}: the markup holds a value that is not a number`);
  for (const m of svg.matchAll(/[ML]\s*(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/g)) {
    const x = Number(m[1]), y = Number(m[2]);
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && inside(x, y), `${what}: point ${x}, ${y} is outside the plot area`);
  }
  for (const m of svg.matchAll(/H(-?\d+(?:\.\d+)?)/g)) {
    const x = Number(m[1]);
    assert.ok(x >= M.l - MARK && x <= W - M.r + MARK, `${what}: horizontal run to ${x} is outside the plot area`);
  }
  for (const m of svg.matchAll(/\b(?:x|x1|x2|y|y1|y2)="(-?\d+(?:\.\d+)?)"/g)) assert.ok(Number.isFinite(Number(m[1])), `${what}: attribute ${m[0]}`);
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('numbers are written short, with an exponent only at the extremes', () => {
  assert.equal(num(0), '0');
  assert.equal(num(0.123456), '0.123');
  assert.equal(num(-12.3456), '-12.3');
  assert.equal(num(1234.5), '1230');
  assert.equal(num(0.0004), '4.00e-4');
  assert.equal(num(250000), '2.50e+5');
  assert.equal(num(null), 'n/a');
  assert.equal(num(undefined), 'n/a');
  assert.equal(num(NaN), 'n/a');
});

test('text put into the markup is escaped', () => {
  assert.equal(esc('<img src=x onerror="a()">&\'"'), '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;&quot;');
  assert.equal(esc(5), '5');
  const d = good({ unit: '<img src=x onerror=alert(1)>', rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 1, uncertainty: 0.5 }, { id: 'b', predicted: 2, uncertainty: 0.7 }] }] });
  const ext = extents(d), reasons = reasonIndex(d);
  const a = scatterSvg({ doc: d, ext, round: d.rounds[0], phase: 'before', axis: 'uncertainty', reasons }).svg;
  const b = pairsSvg({ doc: d, ext, index: 0, showEarlier: true }).svg;
  const c = trendSvg({ doc: d, rows: trajectory(d), metric: 'rmse', index: 0 }).svg;
  for (const s of [a, b, c]) { assert.doesNotMatch(s, /<img/); assert.match(s, /&lt;img/); }
});

test('tick values lie inside the range, are few, and include zero when it is inside', () => {
  const r = rng(11);
  for (let i = 0; i < 500; i++) {
    const lo = (r() - 0.7) * 10 ** (Math.floor(r() * 8) - 3), hi = lo + r() * 10 ** (Math.floor(r() * 8) - 3) + 1e-9;
    const t = ticks(lo, hi);
    assert.ok(t.length >= 1 && t.length <= 40, `${t.length} ticks for ${lo}..${hi}`);
    for (let k = 0; k < t.length; k++) {
      assert.ok(t[k] >= lo - 1e-9 * (hi - lo) && t[k] <= hi + 1e-9 * (hi - lo), `${t[k]} outside ${lo}..${hi}`);
      if (k) assert.ok(t[k] > t[k - 1]);
    }
    if (lo < 0 && hi > 0 && t.length > 1) assert.ok(t.includes(0), `no zero tick for ${lo}..${hi}`);
  }
  assert.deepEqual(ticks(0, 1), [0, 0.2, 0.4, 0.6, 0.8, 1]);
});

test('the vertical domain of a score starts at zero when no score is negative, and leaves room above the largest', () => {
  assert.deepEqual(yDomain(null), [0, 1]);
  const [lo, hi] = yDomain([0.2, 1]);
  assert.equal(lo, 0);
  assert.ok(Math.abs(hi - 1.06) < 1e-12);
  assert.deepEqual(yDomain([0, 0]), [0, 1.06]);
  const [l2, h2] = yDomain([-2, 3]);
  assert.equal(l2, -2);
  assert.ok(Math.abs(h2 - 3.3) < 1e-12);
});

test('metric domains: fractions run 0 to 1, bias is symmetric about zero, a correlation never leaves -1 to 1', () => {
  assert.deepEqual(metricDomain('coverage', [0.5, 0.9]), [0, 1]);
  assert.deepEqual(metricDomain('hit_rate', [0.1]), [0, 1]);
  const [bl, bh] = metricDomain('bias', [-0.2, 0.5]);
  assert.equal(bl, -bh);
  assert.ok(bh >= 0.5);
  assert.deepEqual(metricDomain('bias', [0, 0]), [-1, 1]);
  const [rl, rh] = metricDomain('r', [-2, 0.4].map((v) => Math.max(-1, v)));
  assert.ok(rl >= -1 && rh === 1);
  assert.deepEqual(metricDomain('rmse', [null, null]), [0, 1]);
  assert.deepEqual(metricDomain('rmse', [0, 0]), [0, 1]);
  assert.ok(metricDomain('rmse', [0.2, 0.5])[1] > 0.5);
});

test('shapes and colours go with the reason, in sorted order over the whole file, and repeat after four', () => {
  const idx = reasonIndex(demo);
  assert.deepEqual([...idx], [['expected_improvement', 0], ['max_uncertainty', 1]]);
  const d = good({ rounds: [{ round: 1, candidates: ['d', 'b', 'a', 'c', 'e'].map((r, i) => ({ id: `x${i}`, predicted: i, proposed: true, reason: r })).concat([{ id: 'y', predicted: 9, proposed: true }]) }] });
  assert.deepEqual([...reasonIndex(d)].map((e) => e[0]), ['a', 'b', 'c', 'd', 'e', 'not stated']);
  assert.equal(shapePath(0, 10, 10), shapePath(4, 10, 10));
  assert.notEqual(shapePath(0, 10, 10), shapePath(1, 10, 10));
  const ids = good({ rounds: [{ round: 1, candidates: [{ id: 'z', predicted: 1, proposed: false, reason: 'x' }] }, { round: 2, candidates: [{ id: 'w', predicted: 1, proposed: true, reason: 'x' }] }] });
  assert.deepEqual([...reasonIndex(ids)], [['x', 0]], 'a reason on a candidate that was not proposed gives no shape');
});

test('the scatter of every round, phase and axis of the demo is clean, inside the plot area, and accounts for every candidate', () => {
  const ext = extents(demo), reasons = reasonIndex(demo);
  let n = 0;
  demo.rounds.forEach((round, i) => {
    for (const phase of ['before', 'proposed', 'measured']) {
      for (const axis of Object.keys(Y_AXES)) {
        const r = scatterSvg({ doc: demo, ext, round, phase, axis, reasons });
        const has = round.candidates.filter((c) => yOf(c, axis) !== null).length;
        assert.equal(r.drawn.length, has);
        assert.equal(r.missing, round.candidates.length - has);
        checkMarkup(r.svg, `round ${i + 1} ${phase} ${axis}`);
        for (const d of r.drawn) assert.ok(inside(d.x, d.y));
        n++;
      }
    }
  });
  assert.equal(n, 5 * 3 * 4);
});

test('a hand-built round draws what it should: the pool as one path, each reason in its own shape, inside and outside the interval apart', () => {
  const d = good({ rounds: [{ round: 1, candidates: [
    { id: 'p1', predicted: 0, uncertainty: 0.1 }, { id: 'p2', predicted: 1, uncertainty: 0.2 }, { id: 'p3', predicted: 2, uncertainty: 0.3 },
    { id: 'a', predicted: 0.5, interval: [0, 1], uncertainty: 0.9, proposed: true, reason: 'one', measured: 0.8 },
    { id: 'b', predicted: 1.5, interval: [1, 2], uncertainty: 0.8, proposed: true, reason: 'one', measured: 2.5 },
    { id: 'c', predicted: 1.0, interval: [0.5, 1.5], uncertainty: 0.7, proposed: true, reason: 'two' },
    { id: 'e', predicted: 1.2, uncertainty: 0.6, proposed: true, reason: 'two', measured: 1.1 },
  ] }] });
  const ext = extents(d), reasons = reasonIndex(d), round = d.rounds[0];
  const draw = (phase) => scatterSvg({ doc: d, ext, round, phase, axis: 'uncertainty', reasons });
  const count = (svg, cls, ch) => { const m = svg.match(new RegExp(`<path class="${cls}" d="([^"]*)"`)); return m ? (m[1].match(new RegExp(ch, 'g')) || []).length : 0; };

  const before = draw('before');
  assert.equal(count(before.svg, 'pool', 'h0'), 7, 'before the round every candidate is the same');
  assert.equal(count(before.svg, 'r0', 'M'), 0);

  const prop = draw('proposed');
  assert.equal(count(prop.svg, 'pool', 'h0'), 3, 'only the compounds that were not proposed stay in the pool');
  assert.equal(count(prop.svg, 'r0', 'M'), 2, 'reason one');
  assert.equal(count(prop.svg, 'r1', 'M'), 2, 'reason two');
  assert.equal(count(prop.svg, 'whisk', 'M'), 3, 'one whisker for each proposed compound that has an interval');
  assert.equal(count(prop.svg, 'in', 'M'), 0, 'nothing is measured yet in this phase');

  const meas = draw('measured');
  assert.equal(count(meas.svg, 'in', 'M'), 1, 'a (0.8 in [0, 1])');
  assert.equal(count(meas.svg, 'out', 'M'), 2, 'b (2.5 outside [1, 2]) is one cross of two strokes');
  assert.equal(count(meas.svg, 'plain', 'M'), 1, 'e has no interval, so it is not judged');
  assert.equal(count(meas.svg, 'conn', 'M'), 3, 'a, b and e are joined to their predictions; c is not measured');
  assert.equal(draw('before').svg.includes('class="sel"'), false);
  const sel = scatterSvg({ doc: d, ext, round, phase: 'proposed', axis: 'uncertainty', reasons, sel: prop.drawn[0] });
  assert.equal((sel.svg.match(/class="sel"/g) || []).length, 1);
});

test('a candidate without a value for the axis is counted, not drawn', () => {
  const d = good({ rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 1, uncertainty: 0.4 }, { id: 'b', predicted: 2 }, { id: 'c', predicted: 3, ei: 0.2 }] }] });
  const ext = extents(d), reasons = reasonIndex(d);
  const u = scatterSvg({ doc: d, ext, round: d.rounds[0], phase: 'before', axis: 'uncertainty', reasons });
  assert.equal(u.drawn.length, 1);
  assert.equal(u.missing, 2);
  assert.deepEqual(availableAxes(d.rounds[0]), ['uncertainty', 'ei']);
});

test('predicted against measured: the right count, earlier rounds only when asked, a note when nothing was measured', () => {
  const ext = extents(demo);
  const rows = trajectory(demo);
  demo.rounds.forEach((_, i) => {
    const a = pairsSvg({ doc: demo, ext, index: i, showEarlier: true });
    const b = pairsSvg({ doc: demo, ext, index: i, showEarlier: false });
    assert.equal(a.n, rows[i].n_measured);
    assert.equal(b.n, rows[i].n_measured);
    checkMarkup(a.svg, `pairs ${i}`);
    checkMarkup(b.svg, `pairs ${i} alone`);
    assert.equal(/class="pool"/.test(a.svg), i > 0, 'faint earlier rounds from the second round on');
    assert.equal(/class="pool"/.test(b.svg), false);
    assert.equal(a.svg.includes('no measured values in this round'), rows[i].n_measured === 0);
  });
  assert.equal(pairsSvg({ doc: demo, ext, index: 4, showEarlier: true }).n, 0, 'the last round of the demo is still waiting for the bench');
});

test('the trend chart: one point for each round that has a value, the marked round in the right column, a gap where there is none', () => {
  const rows = trajectory(demo);
  for (const metric of Object.keys(METRICS)) {
    for (const index of [0, 2, 4]) {
      const r = trendSvg({ doc: demo, rows, metric, index });
      checkMarkup(r.svg, `${metric} at ${index}`);
      const expected = rows.filter((row) => metricOf(row, metric) !== null).length;
      assert.equal(r.points.length, expected);
      for (let k = 1; k < r.points.length; k++) assert.ok(r.points[k].x > r.points[k - 1].x);
      assert.ok(r.domain[1] > r.domain[0]);
    }
  }
  const r = trendSvg({ doc: demo, rows, metric: 'rmse', index: 4 });
  assert.equal(r.points.length, 4, 'the fifth round has no measurements, so no RMSE');
  assert.match(r.svg, />n\/a</);
  assert.throws(() => trendSvg({ doc: demo, rows, metric: 'nope', index: 0 }), RangeError);
  assert.throws(() => trendSvg({ doc: demo, rows, metric: '__proto__', index: 0 }), RangeError);
});

test('degenerate documents draw without a bad number: one candidate, equal values, all scores zero, a single round, no scores at all', () => {
  const docs = [
    { rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 1, uncertainty: 0.5 }] }] },
    { rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 2, uncertainty: 0 }, { id: 'b', predicted: 2, uncertainty: 0 }] }] },
    { rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 0, ei: 0, proposed: true, reason: 'r', measured: 0, ci_width: 0 }] }] },
    { rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 1 }, { id: 'b', predicted: 5 }] }, { round: 2, candidates: [{ id: 'c', predicted: 3, proposed: true, measured: 3 }] }] },
    { rounds: [{ round: 1, candidates: [{ id: 'a', predicted: -1e8, uncertainty: 1e8, proposed: true, measured: 1e8 }, { id: 'b', predicted: 1e8, uncertainty: 0 }] }] },
    { rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 1e-9, uncertainty: 1e-12, proposed: true, measured: 2e-9, interval: [0, 3e-9] }, { id: 'b', predicted: 2e-9, uncertainty: 2e-12 }] }] },
  ].map(good);
  docs.forEach((d, k) => {
    const ext = extents(d), reasons = reasonIndex(d), rows = trajectory(d);
    d.rounds.forEach((round, i) => {
      for (const phase of ['before', 'proposed', 'measured']) for (const axis of availableAxes(round)) checkMarkup(scatterSvg({ doc: d, ext, round, phase, axis, reasons }).svg, `doc ${k} ${phase} ${axis}`);
      checkMarkup(pairsSvg({ doc: d, ext, index: i, showEarlier: true }).svg, `doc ${k} pairs`);
      for (const metric of Object.keys(METRICS)) checkMarkup(trendSvg({ doc: d, rows, metric, index: i }).svg, `doc ${k} ${metric}`);
    });
  });
});

test('seeded random documents draw without a bad number and with every marker in the plot area', () => {
  const r = rng(20261210);
  let drawn = 0;
  for (let n = 0; n < 150; n++) {
    const rounds = [];
    let round = 0;
    const used = new Set();
    for (let i = 0, nr = 1 + Math.floor(r() * 5); i < nr; i++) {
      round += 1 + Math.floor(r() * 2);
      const candidates = [];
      const scale = 10 ** (Math.floor(r() * 6) - 3);
      for (let j = 0, nc = 1 + Math.floor(r() * 30); j < nc; j++) {
        let id; do id = `c${Math.floor(r() * 1e6)}`; while (used.has(id)); used.add(id);
        const c = { id, predicted: (r() - 0.5) * scale * 10 };
        if (r() < 0.5) c.ci_width = r() * scale * 4;
        if (r() < 0.7) c.uncertainty = r() < 0.2 ? 0 : r() * scale;
        if (r() < 0.5) c.ei = r() * scale;
        if (r() < 0.3) c.combined = (r() - 0.5) * scale;
        if (r() < 0.5) { c.proposed = true; if (r() < 0.8) c.reason = `reason${Math.floor(r() * 6)}`; if (r() < 0.7) c.measured = c.predicted + (r() - 0.5) * scale * 3; }
        candidates.push(c);
      }
      rounds.push({ round, candidates });
    }
    const d = good({ rounds, unit: r() < 0.5 ? 'u' : undefined });
    const ext = extents(d), reasons = reasonIndex(d), rows = trajectory(d);
    d.rounds.forEach((rd, i) => {
      for (const phase of ['before', 'proposed', 'measured']) for (const axis of availableAxes(rd)) { checkMarkup(scatterSvg({ doc: d, ext, round: rd, phase, axis, reasons }).svg, `doc ${n}`); drawn++; }
      checkMarkup(pairsSvg({ doc: d, ext, index: i, showEarlier: r() < 0.5 }).svg, `doc ${n} pairs`);
    });
    for (const metric of Object.keys(METRICS)) checkMarkup(trendSvg({ doc: d, rows, metric, index: Math.floor(r() * rows.length) }).svg, `doc ${n} ${metric}`);
  }
  assert.ok(drawn > 500);
});

test('on the trend chart round k sits in the middle of the k-th of n equal columns, so a click maps to the nearest round', () => {
  const rows = trajectory(demo);
  const n = rows.length;
  const r = trendSvg({ doc: demo, rows, metric: 'rmse', index: 0 });
  r.points.forEach((p) => assert.ok(Math.abs(p.x - (M.l + ((p.i + 0.5) / n) * (W - M.l - M.r))) < 1e-9, `round index ${p.i} at x ${p.x}`));
  const width = (W - M.l - M.r) / n;
  assert.ok(Math.abs(r.points[1].x - r.points[0].x - width) < 1e-9);
  assert.ok(r.points[0].x - M.l > 0 && W - M.r - r.points[r.points.length - 1].x > 0, 'the first and last points are not on the frame');
});
