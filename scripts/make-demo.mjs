/*
 * Makes demo/rounds.json: a small active-learning loop on synthetic data, so that the demo shows the tool with numbers that
 * belong to nobody. Nothing in the file is typed in; every value comes from this script and the seed below.
 *
 *   300 candidates with two descriptors in the unit square, and a hidden property f(x) (a smooth function plus nothing else).
 *   Ten of them, drawn at random, are measured before round 1 and never shown. A Gaussian-process model (squared-exponential
 *   kernel, fixed length scale and noise) is fitted to everything measured so far; its mean is the predicted value, its
 *   standard deviation is the uncertainty score, the interval is the mean plus and minus 1.96 deviations, and the expected
 *   improvement is taken over the best measured value so far. Each round proposes the 12 candidates of largest uncertainty and
 *   then the 8 of largest expected improvement among the rest. The bench value is f(x) plus noise. The last round has
 *   proposals only, to show a round that waits for its measurements.
 *
 *   node scripts/make-demo.mjs            writes demo/rounds.json
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SEED = 20261210;
export const SETTINGS = Object.freeze({ candidates: 300, initial: 10, rounds: 5, byUncertainty: 12, byImprovement: 8, lengthScale: 0.25, noiseSd: 0.08, hitQuantile: 0.8, decimals: 6 });

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const truth = ([a, b]) => Math.sin(3 * a) + 0.5 * Math.cos(5 * b) + 0.3 * a * b;

function erf(x) { // Abramowitz and Stegun 7.1.26, error below 1.5e-7
  const s = Math.sign(x), t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
const pdf = (z) => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
const cdf = (z) => 0.5 * (1 + erf(z / Math.SQRT2));

function cholesky(K) {
  const n = K.length, L = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = K[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(s) : s / L[j][j];
    }
  }
  return L;
}
function solveLower(L, b) { const x = new Float64Array(b.length); for (let i = 0; i < b.length; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * x[k]; x[i] = s / L[i][i]; } return x; }
function solveUpper(L, b) { const n = b.length, x = new Float64Array(n); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; } return x; }

/** A Gaussian process on points X with values y: returns predict(x) -> { mean, sd }. */
function gp(X, y, { lengthScale, noiseSd }) {
  const k = (a, b) => Math.exp(-((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) / (2 * lengthScale * lengthScale));
  const n = X.length, m = y.reduce((s, v) => s + v, 0) / n;
  const K = X.map((a, i) => X.map((b, j) => k(a, b) + (i === j ? noiseSd * noiseSd : 0)));
  const L = cholesky(K);
  const alpha = solveUpper(L, solveLower(L, y.map((v) => v - m)));
  return (x) => {
    const ks = X.map((a) => k(a, x));
    const mean = m + ks.reduce((s, v, i) => s + v * alpha[i], 0);
    const v = solveLower(L, ks);
    const sd = Math.sqrt(Math.max(0, 1 - v.reduce((s, q) => s + q * q, 0)));
    return { mean, sd };
  };
}

export function generate(settings = SETTINGS) {
  const S = { ...SETTINGS, ...settings };
  const r = rng(SEED);
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const pool = Array.from({ length: S.candidates }, (_, i) => {
    const x = [r(), r()];
    return { id: `S${String(i + 1).padStart(3, '0')}`, x, f: truth(x) };
  });
  const bench = (c) => c.f + S.noiseSd * normal();
  const order = pool.map((_, i) => i).sort((a, b) => a - b);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const seedSet = order.slice(0, S.initial).map((i) => pool[i]);
  const seedIds = new Set(seedSet.map((c) => c.id));
  const train = seedSet.map((c) => ({ x: c.x, y: bench(c) }));
  let open = pool.filter((c) => !seedIds.has(c.id));
  const sorted = [...pool.map((c) => c.f)].sort((a, b) => a - b);
  const rd = (v) => Number(v.toFixed(S.decimals));
  const threshold = Number(sorted[Math.floor(S.hitQuantile * (sorted.length - 1))].toFixed(3));
  const rounds = [];
  for (let round = 1; round <= S.rounds; round++) {
    const model = gp(train.map((t) => t.x), train.map((t) => t.y), S);
    const best = Math.max(...train.map((t) => t.y));
    const rows = open.map((c) => {
      const { mean, sd } = model(c.x);
      const z = sd > 0 ? (mean - best) / sd : 0;
      const ei = sd > 0 ? (mean - best) * cdf(z) + sd * pdf(z) : Math.max(0, mean - best);
      return { c, mean, sd, ei };
    });
    const byU = [...rows].sort((a, b) => b.sd - a.sd || (a.c.id < b.c.id ? -1 : 1)).slice(0, S.byUncertainty);
    const left = rows.filter((x) => !byU.includes(x));
    const byE = [...left].sort((a, b) => b.ei - a.ei || (a.c.id < b.c.id ? -1 : 1)).slice(0, S.byImprovement);
    const reason = new Map([...byU.map((x) => [x, 'max_uncertainty']), ...byE.map((x) => [x, 'expected_improvement'])]);
    const measuredHere = round < S.rounds;
    const candidates = rows.map((x) => {
      const o = { id: x.c.id, predicted: rd(x.mean), ci_width: rd(2 * 1.96 * x.sd), uncertainty: rd(x.sd), ei: rd(x.ei) };
      if (reason.has(x)) {
        o.proposed = true;
        o.reason = reason.get(x);
        if (measuredHere) { const y = bench(x.c); o.measured = rd(y); train.push({ x: x.c.x, y: o.measured }); }
      }
      return o;
    });
    rounds.push({ round, candidates });
    const taken = new Set([...reason.keys()].map((x) => x.c.id));
    open = open.filter((c) => !taken.has(c.id));
  }
  return {
    title: 'A synthetic active-learning loop',
    unit: 'synthetic score',
    high_threshold: threshold,
    rounds,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = fileURLToPath(new URL('../demo/rounds.json', import.meta.url));
  writeFileSync(out, `${JSON.stringify(generate())}\n`);
  console.log(`wrote ${out}`);
}
