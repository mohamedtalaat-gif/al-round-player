import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { validateRounds, trajectory, provenance, extents, availableAxes, LIMITS } from '../src/core.js';
import { scatterSvg, pairsSvg, trendSvg, reasonIndex } from '../src/draw.js';

// Budgets. Each is the value measured on 10 December 2026 plus a margin; a feature that needs more raises the number here
// in the same change, so growth is a decision and not an accident. The timings are medians on an Apple laptop with Node 24.
// source shipped to the page: 66,839 bytes, 21,836 gzipped; demo data 115,293 bytes, 21,375 gzipped
// a document at the limits (10 rounds of 20,000 candidates): check + summarise 100 ms, record (SHA-256 of the canonical text) 1.1 s, one redraw 10 ms
const BUDGET = { rawBytes: 74000, gzipBytes: 24500, demoRawBytes: 130000, demoGzipBytes: 26000, loadMs: 400, recordMs: 4000, drawMs: 60 };

const SRC = new URL('../src/', import.meta.url);
const files = readdirSync(SRC).filter((f) => f.endsWith('.js'));
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

test('the code shipped to the page stays within its size budget', (t) => {
  let raw = 0, gz = 0;
  for (const f of files) {
    const b = readFileSync(new URL(f, SRC));
    raw += b.length;
    gz += gzipSync(b, { level: 9 }).length;
  }
  t.diagnostic(`source ${raw} bytes, ${gz} gzipped, in ${files.length} files`);
  assert.ok(raw <= BUDGET.rawBytes, `${raw} bytes raw is over the budget of ${BUDGET.rawBytes}`);
  assert.ok(gz <= BUDGET.gzipBytes, `${gz} bytes gzipped is over the budget of ${BUDGET.gzipBytes}`);
});

test('the demo data stay within their size budget', (t) => {
  const b = readFileSync(new URL('../demo/rounds.json', import.meta.url));
  const gz = gzipSync(b, { level: 9 }).length;
  t.diagnostic(`demo data ${b.length} bytes, ${gz} gzipped`);
  assert.ok(b.length <= BUDGET.demoRawBytes, `${b.length} bytes is over ${BUDGET.demoRawBytes}`);
  assert.ok(gz <= BUDGET.demoGzipBytes, `${gz} gzipped is over ${BUDGET.demoGzipBytes}`);
});

test('nothing is loaded from another origin: no remote import, fetch or script in the code or the demo', () => {
  const texts = [...files.map((f) => readFileSync(new URL(f, SRC), 'utf8')), readFileSync(new URL('../demo/index.html', import.meta.url), 'utf8')];
  for (const s of texts) {
    assert.doesNotMatch(s, /(?:import|from)\s*\(?\s*['"`]https?:/);
    assert.doesNotMatch(s, /fetch\(\s*['"`]https?:/);
    assert.doesNotMatch(s, /<(?:script|link)[^>]+(?:src|href)=["']https?:/);
    assert.doesNotMatch(s, /@import\s+url\(\s*['"]?https?:/);
    assert.doesNotMatch(s, /XMLHttpRequest|sendBeacon|WebSocket|new EventSource|navigator\.(?:geolocation|clipboard)|document\.cookie|localStorage|sessionStorage/);
  }
});

test('the component file is valid JavaScript and imports only its own files', () => {
  const r = spawnSync(process.execPath, ['--check', new URL('../src/al-round-player.js', import.meta.url).pathname], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(new URL('al-round-player.js', SRC), 'utf8');
  const imports = [...text.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./core.js', './draw.js']);
  for (const spec of imports) assert.ok(files.includes(spec.slice(2)), `${spec} is not a file of src`);
});

/** A document at the stated limits: the most candidates in one round the validator accepts, spread over several rounds. */
function bigDoc(perRound, rounds) {
  let seed = 7;
  const r = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const out = [];
  for (let k = 1; k <= rounds; k++) {
    const candidates = [];
    for (let i = 0; i < perRound; i++) {
      const predicted = (r() - 0.5) * 6, sd = r();
      const c = { id: `r${k}c${i}`, predicted, uncertainty: sd, ci_width: 3.92 * sd, ei: r() * 0.3 };
      if (i < 40) { c.proposed = true; c.reason = i % 2 ? 'max_uncertainty' : 'expected_improvement'; c.measured = predicted + (r() - 0.5); }
      candidates.push(c);
    }
    out.push({ round: k, candidates });
  }
  return { title: 'budget', unit: 'u', high_threshold: 1, rounds: out };
}

test('a document at the limits is checked and summarised, recorded, and drawn within the time budget', (t) => {
  const per = LIMITS.candidates, rounds = Math.floor(LIMITS.total / per);
  const raw = bigDoc(per, rounds);
  const v = validateRounds(raw);
  assert.equal(v.ok, true, v.errors.slice(0, 3).join('; '));
  const load = () => { const x = validateRounds(raw); trajectory(x.doc); };
  load(); // warm-up
  const a = [];
  for (let i = 0; i < 5; i++) { const t0 = performance.now(); load(); a.push(performance.now() - t0); }
  const doc = v.doc, rows = trajectory(doc), ext = extents(doc), reasons = reasonIndex(doc);
  let t1 = performance.now();
  provenance(doc);
  const rec = performance.now() - t1;
  const draw = () => {
    const round = doc.rounds[0];
    for (const phase of ['before', 'proposed', 'measured']) scatterSvg({ doc, ext, round, phase, axis: availableAxes(round)[0], reasons });
    pairsSvg({ doc, ext, index: rounds - 1, showEarlier: true });
    trendSvg({ doc, rows, metric: 'rmse', index: 0 });
  };
  draw();
  const b = [];
  for (let i = 0; i < 9; i++) { t1 = performance.now(); draw(); b.push(performance.now() - t1); }
  t.diagnostic(`${rounds} rounds of ${per} candidates: check + summarise median ${median(a).toFixed(0)} ms; record ${rec.toFixed(0)} ms; one redraw median ${median(b).toFixed(1)} ms`);
  assert.ok(median(a) <= BUDGET.loadMs, `loading took ${median(a)} ms, over ${BUDGET.loadMs}`);
  assert.ok(rec <= BUDGET.recordMs, `the record took ${rec} ms, over ${BUDGET.recordMs}`);
  assert.ok(median(b) <= BUDGET.drawMs, `a redraw took ${median(b)} ms, over ${BUDGET.drawMs}`);
});
