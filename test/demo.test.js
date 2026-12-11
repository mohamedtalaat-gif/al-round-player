import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generate, SETTINGS } from '../scripts/make-demo.mjs';
import { validateRounds, trajectory } from '../src/core.js';

const file = readFileSync(new URL('../demo/rounds.json', import.meta.url), 'utf8');

test('the demo file is exactly what the generator writes: no number in it is typed in', () => {
  assert.equal(file, `${JSON.stringify(generate())}\n`);
});

test('the generator is deterministic', () => {
  assert.equal(JSON.stringify(generate()), JSON.stringify(generate()));
});

test('the demo is a valid document of the planned size, and its last round waits for the bench', () => {
  const v = validateRounds(JSON.parse(file));
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.equal(v.warnings.length, 0);
  const t = trajectory(v.doc);
  assert.equal(t.length, SETTINGS.rounds);
  t.forEach((row, i) => {
    assert.equal(row.n_proposed, SETTINGS.byUncertainty + SETTINGS.byImprovement, `round ${row.round}`);
    assert.equal(row.n_candidates, SETTINGS.candidates - SETTINGS.initial - (SETTINGS.byUncertainty + SETTINGS.byImprovement) * i, `round ${row.round}`);
    assert.equal(row.n_measured, i < SETTINGS.rounds - 1 ? row.n_proposed : 0, `round ${row.round}`);
  });
  assert.ok(v.doc.high_threshold !== null);
});

test('a compound proposed in one round is not offered again, and the first round holds no leftover of the unseen starting set', () => {
  const v = validateRounds(JSON.parse(file));
  const seen = new Set();
  for (const r of v.doc.rounds) {
    for (const c of r.candidates) assert.ok(!seen.has(c.id), `${c.id} was proposed before`);
    for (const c of r.candidates) if (c.proposed) seen.add(c.id);
  }
});

test('the demo says in its title and unit that it is synthetic, and holds no structure', () => {
  const d = JSON.parse(file);
  assert.match(d.title, /synthetic/i);
  assert.match(d.unit, /synthetic/i);
  assert.doesNotMatch(file, /smiles/i);
});
