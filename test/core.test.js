import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VERSION, LIMITS, TOP_K, METRICS, Y_AXES, validateRounds, errorStats, pairsOf, summarizeRound, trajectory, metricOf, yOf, availableAxes, extents, describeRound,
} from '../src/core.js';

const near = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} is not ${b}`);
const cand = (id, predicted, more = {}) => ({ id, predicted, ...more });
const good = (doc) => { const v = validateRounds(doc); assert.equal(v.ok, true, v.errors.join('; ')); return v.doc; };

test('the version in the code is the version in package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, pkg.version);
});

test('error statistics of three pairs, worked by hand', () => {
  // errors (measured minus predicted) 1, 0, 2: bias 1, mae 1, rmse sqrt(5/3); r = 3 / sqrt(2 x 6)
  const s = errorStats([
    { predicted: 1, measured: 2, interval: [0, 3] },
    { predicted: 2, measured: 2, interval: [1, 2] },
    { predicted: 3, measured: 5, interval: [2.5, 3.5] },
  ]);
  assert.equal(s.n, 3);
  near(s.bias, 1);
  near(s.mae, 1);
  near(s.rmse, Math.sqrt(5 / 3));
  near(s.r, 3 / Math.sqrt(12));
  near(s.coverage, 2 / 3); // 2 is inside [0, 3], 2 is inside [1, 2] (an end counts), 5 is outside [2.5, 3.5]
  assert.equal(s.n_interval, 3);
  near(s.mean_width, (3 + 1 + 1) / 3);
});

test('no pairs, fewer than three pairs and no spread give null where a number would be invented', () => {
  const none = errorStats([]);
  assert.deepEqual([none.n, none.bias, none.rmse, none.r, none.coverage], [0, null, null, null, null]);
  const two = errorStats([{ predicted: 1, measured: 2, interval: null }, { predicted: 2, measured: 4, interval: null }]);
  assert.equal(two.r, null);
  assert.equal(two.coverage, null);
  assert.equal(two.n_interval, 0);
  assert.equal(two.mean_width, null);
  near(two.rmse, Math.sqrt((1 + 4) / 2));
  const flat = errorStats([1, 2, 3].map((p) => ({ predicted: p, measured: 7, interval: null })));
  assert.equal(flat.r, null, 'measured does not vary, so there is no correlation');
  const same = errorStats([1, 2, 3].map((m) => ({ predicted: 5, measured: m, interval: null })));
  assert.equal(same.r, null, 'predicted does not vary');
});

test('a document is read into a clean copy: ci_width becomes an interval, absent fields are null, unmeasured stays null', () => {
  const doc = good({
    title: 'T', unit: 'u', high_threshold: 1,
    rounds: [{ round: 2, candidates: [cand('a', 1, { ci_width: 0.5, uncertainty: 0.25, proposed: true, reason: 'why', measured: 1.1 }), cand('b', -1, { interval: [-2, 0] })] }],
  });
  assert.deepEqual(doc.rounds[0].candidates[0], { id: 'a', label: null, predicted: 1, interval: [0.75, 1.25], uncertainty: 0.25, ei: null, combined: null, reason: 'why', proposed: true, measured: 1.1 });
  assert.deepEqual(doc.rounds[0].candidates[1], { id: 'b', label: null, predicted: -1, interval: [-2, 0], uncertainty: null, ei: null, combined: null, reason: null, proposed: false, measured: null });
  assert.equal(doc.title, 'T');
  assert.equal(doc.high_threshold, 1);
  assert.equal(good({ rounds: [{ round: 1, candidates: [cand('a', 0)] }] }).high_threshold, null);
});

test('round numbers may skip (a round can have no file) but must rise', () => {
  good({ rounds: [1, 3, 4, 5].map((round) => ({ round, candidates: [cand('a', 0)] })) });
  assert.equal(validateRounds({ rounds: [{ round: 3, candidates: [cand('a', 0)] }, { round: 3, candidates: [cand('a', 0)] }] }).ok, false);
  assert.equal(validateRounds({ rounds: [{ round: 3, candidates: [cand('a', 0)] }, { round: 2, candidates: [cand('a', 0)] }] }).ok, false);
});

test('a compound measured in an earlier round and offered again is a warning, not an error', () => {
  const v = validateRounds({ rounds: [
    { round: 1, candidates: [cand('a', 0, { proposed: true, measured: 1 })] },
    { round: 2, candidates: [cand('a', 0), cand('b', 0)] },
  ] });
  assert.equal(v.ok, true);
  assert.equal(v.warnings.length, 1);
  assert.match(v.warnings[0], /already measured in an earlier round/);
});

test('a round summary counts, orders the reasons and reads the scores of the pool', () => {
  const doc = good({
    high_threshold: 1,
    rounds: [{ round: 1, candidates: [
      cand('a', 0, { uncertainty: 0.2, ei: 0.5, proposed: true, reason: 'max_uncertainty', measured: 1.5, ci_width: 4 }),
      cand('b', 1, { uncertainty: 0.4, ei: 0.1, proposed: true, reason: 'expected_improvement', measured: 0.5, ci_width: 1 }),
      cand('c', 2, { uncertainty: 0.6, ei: 0.3, proposed: true, reason: 'expected_improvement' }),
      cand('d', 3, { uncertainty: 0.8, ei: 0 }),
    ] }],
  });
  const s = summarizeRound(doc.rounds[0], doc.high_threshold);
  assert.deepEqual([s.n_candidates, s.n_proposed, s.n_measured, s.n_pending], [4, 3, 2, 1]);
  assert.deepEqual([s.predicted_min, s.predicted_max], [0, 3]);
  near(s.mean_uncertainty, 0.5);
  near(s.mean_uncertainty_proposed, 0.4);
  assert.equal(s.max_ei, 0.5);
  near(s.mean_ei_top, 0.225); // fewer ei values than TOP_K: the mean of all four
  assert.deepEqual(s.reasons, [{ reason: 'expected_improvement', n: 2 }, { reason: 'max_uncertainty', n: 1 }]);
  assert.deepEqual(s.hits, { n_measured: 2, n_high: 1, rate: 0.5 }); // 1.5 is at or above 1, 0.5 is not
  assert.equal(s.errors.n, 2);
  near(s.errors.bias, (1.5 + -0.5) / 2);
  assert.equal(s.errors.coverage, 1); // 1.5 is inside [-2, 2] and 0.5 is inside [0.5, 1.5], where an end counts
});

test('the mean expected improvement is taken over the TOP_K largest values of the pool', () => {
  const cs = Array.from({ length: TOP_K + 10 }, (_, i) => cand(`c${i}`, 0, { ei: i }));
  const s = summarizeRound(good({ rounds: [{ round: 1, candidates: cs }] }).rounds[0]);
  const top = Array.from({ length: TOP_K }, (_, i) => TOP_K + 9 - i);
  near(s.mean_ei_top, top.reduce((a, b) => a + b, 0) / TOP_K);
});

test('a hit rate is given only with a threshold and a measured compound', () => {
  const doc = good({ rounds: [{ round: 1, candidates: [cand('a', 0, { proposed: true, measured: 2 }), cand('b', 0, { proposed: true })] }] });
  assert.equal(summarizeRound(doc.rounds[0], null).hits, null);
  assert.equal(summarizeRound(doc.rounds[0], 1).hits.rate, 1);
  const unmeasured = good({ rounds: [{ round: 1, candidates: [cand('b', 0, { proposed: true })] }] });
  assert.equal(summarizeRound(unmeasured.rounds[0], 1).hits, null);
  assert.deepEqual(summarizeRound(unmeasured.rounds[0], 1).reasons, [{ reason: 'not stated', n: 1 }]);
});

test('the trajectory counts the compounds measured before each round and carries every metric', () => {
  const doc = good({ high_threshold: 0, rounds: [
    { round: 1, candidates: [cand('a', 0, { proposed: true, measured: 1, uncertainty: 1 }), cand('b', 0, { proposed: true, measured: -1, uncertainty: 3 })] },
    { round: 2, candidates: [cand('c', 0, { proposed: true, measured: 2, uncertainty: 1 })] },
    { round: 4, candidates: [cand('d', 0, { proposed: true })] },
  ] });
  const t = trajectory(doc);
  assert.deepEqual(t.map((r) => [r.round, r.n_assayed_before, r.n_assayed_after]), [[1, 0, 2], [2, 2, 3], [4, 3, 3]]);
  assert.equal(metricOf(t[0], 'rmse'), 1);
  assert.equal(metricOf(t[0], 'hit_rate'), 0.5);
  assert.equal(metricOf(t[0], 'mean_uncertainty'), 2);
  assert.equal(metricOf(t[2], 'rmse'), null);
  assert.equal(metricOf(t[2], 'hit_rate'), null);
  for (const k of Object.keys(METRICS)) assert.doesNotThrow(() => metricOf(t[0], k), k);
  assert.throws(() => metricOf(t[0], 'nonsense'), RangeError);
});

test('vertical axes: the width of the interval, the scores, and only those a round has', () => {
  const doc = good({ rounds: [{ round: 1, candidates: [cand('a', 0, { ci_width: 2, ei: 0.1 }), cand('b', 5, { ei: 0.3 })] }] });
  const r = doc.rounds[0];
  assert.equal(yOf(r.candidates[0], 'width'), 2);
  assert.equal(yOf(r.candidates[1], 'width'), null);
  assert.equal(yOf(r.candidates[1], 'ei'), 0.3);
  assert.deepEqual(availableAxes(r), ['ei', 'width']);
  assert.throws(() => yOf(r.candidates[0], 'colour'), RangeError);
  assert.deepEqual(Object.keys(Y_AXES), ['uncertainty', 'ei', 'combined', 'width']);
});

test('extents cover predicted values, intervals and measured values of every round, so the axes stay put', () => {
  const doc = good({ rounds: [
    { round: 1, candidates: [cand('a', 0, { ci_width: 2, ei: 1, proposed: true, measured: 7 })] },
    { round: 2, candidates: [cand('b', -3, { ei: 4 })] },
  ] });
  const e = extents(doc);
  assert.deepEqual(e.x, [-3, 7]);
  assert.deepEqual(e.y.ei, [1, 4]);
  assert.deepEqual(e.y.width, [2, 2]);
  assert.equal(e.y.uncertainty, null);
});

test('the sentence that describes a round follows what the phase shows', () => {
  const doc = good({ unit: 'u', rounds: [{ round: 3, candidates: [cand('a', 1, { proposed: true, measured: 2, reason: 'r1', ci_width: 4 }), cand('b', 5, { proposed: true, reason: 'r1' })] }] });
  const s = summarizeRound(doc.rounds[0]);
  assert.match(describeRound(s, 'before', 'u'), /^Round 3: 2 candidates, 2 proposed, 1 measured and 1 still without a measurement\. Predicted values run from 1 to 5 u\.$/);
  assert.match(describeRound(s, 'proposed', 'u'), /Proposed for: r1 \(2\)\.$/);
  assert.match(describeRound(s, 'measured', 'u'), /bias 1 u, RMSE 1 u, 100% inside the stated interval\.$/);
});

test('pairsOf takes only the proposed compounds that have a measured value', () => {
  const doc = good({ rounds: [{ round: 1, candidates: [cand('a', 0, { proposed: true, measured: 1 }), cand('b', 0, { proposed: true }), cand('c', 0)] }] });
  assert.deepEqual(pairsOf(doc.rounds[0]).map((p) => p.id), ['a']);
});

test('the limits are the ones the README states', () => {
  assert.deepEqual(LIMITS.rounds, 100);
  assert.deepEqual(LIMITS.candidates, 20000);
  assert.equal(TOP_K, 30);
});

test('a measured value equal to the threshold is a hit, and one just below it is not', () => {
  const round = good({ rounds: [{ round: 1, candidates: [
    cand('a', 0, { proposed: true, measured: 1 }), cand('b', 0, { proposed: true, measured: 1 - 1e-9 }), cand('c', 0, { proposed: true, measured: 2 }), cand('d', 0, { proposed: true }),
  ] }] }).rounds[0];
  const s = summarizeRound(round, 1);
  assert.equal(s.hits.n_measured, 3, 'a compound without a measurement is not counted');
  assert.equal(s.hits.n_high, 2);
  near(s.hits.rate, 2 / 3);
  assert.equal(summarizeRound(round, null).hits, null, 'no threshold in the file, no hit rate');
});
