import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { provenance, validateRounds, VERSION } from '../src/core.js';
import { sha256 } from '../src/sha256.js';

const demo = JSON.parse(readFileSync(new URL('../demo/rounds.json', import.meta.url), 'utf8'));
const base = () => ({ unit: 'u', rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 1, ci_width: 2, proposed: true, measured: 1.5 }, { id: 'b', predicted: 2 }] }] });

// Pinned on 10 December 2026. The rules hash changes when a definition, TOP_K or a limit changes; change it here in the same
// commit, on purpose. The input hash of the demo changes when the demo data or the way a document is cleaned changes.
const PIN = { rules: 'c7ff9dea3b67afeef807f2fb3fb0f797099e9ac9083a1b5f96039db44bdfc1c8', demo: '72136803178319b06a0212243598bc2feee4f310cdb403b47ab24d89dc034d32' };

test('the hash function agrees with node:crypto on texts of every length near a block boundary, and with the published vectors', () => {
  const ref = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
  assert.equal(sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (let n = 0; n < 200; n++) assert.equal(sha256('x'.repeat(n)), ref('x'.repeat(n)), `length ${n}`);
  assert.equal(sha256('é€😀'), ref('é€😀'));
});

test('the record names the tool, the version, the counts and two hashes', () => {
  const p = provenance(base());
  assert.equal(p.tool, 'al-round-player');
  assert.equal(p.version, VERSION);
  assert.deepEqual(p.counts, { rounds: 1, candidates: 2, proposed: 1, measured: 1 });
  assert.match(p.inputSha256, /^[0-9a-f]{64}$/);
  assert.match(p.rulesSha256, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(p).match(/20\d\d-\d\d-\d\d/), 'no date in the record');
});

test('the same content gives the same record whatever the order of the keys', () => {
  const a = base();
  const b = { rounds: [{ candidates: [{ measured: 1.5, proposed: true, ci_width: 2, predicted: 1, id: 'a' }, { predicted: 2, id: 'b' }], round: 1 }], unit: 'u' };
  assert.deepEqual(provenance(a), provenance(b));
});

test('any change of a number, an id, the order of the candidates, a threshold or a unit changes the input hash', () => {
  const h = (d) => provenance(d).inputSha256;
  const ref = h(base());
  const edits = [
    (d) => { d.rounds[0].candidates[0].predicted = 1.0000001; },
    (d) => { d.rounds[0].candidates[0].measured = 1.6; },
    (d) => { d.rounds[0].candidates[0].id = 'z'; },
    (d) => { d.rounds[0].candidates.reverse(); },
    (d) => { d.high_threshold = 1; },
    (d) => { d.unit = 'v'; },
    (d) => { d.rounds[0].round = 2; },
    (d) => { d.rounds[0].candidates[1].proposed = true; },
    (d) => { d.rounds[0].candidates[0].ci_width = 2.5; },
  ];
  edits.forEach((edit, i) => { const d = base(); edit(d); assert.notEqual(h(d), ref, `edit ${i}`); });
});

test('an interval given as ci_width and the same interval written out give the same record', () => {
  const a = base();
  const b = base();
  delete b.rounds[0].candidates[0].ci_width;
  b.rounds[0].candidates[0].interval = [0, 2];
  assert.equal(provenance(a).inputSha256, provenance(b).inputSha256);
});

test('the rules hash and the demo hash are the pinned ones', () => {
  assert.equal(provenance(base()).rulesSha256, PIN.rules);
  assert.equal(provenance(demo).inputSha256, PIN.demo);
});

test('a refused document has no record, and the message says why', () => {
  const bad = base();
  bad.rounds[0].candidates[1].measured = 3;
  assert.equal(validateRounds(bad).ok, false);
  assert.throws(() => provenance(bad), (e) => e instanceof RangeError && /was not proposed/.test(e.message));
});
