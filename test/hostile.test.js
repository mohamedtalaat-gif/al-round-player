import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS, validateRounds, provenance, parseCsv, roundFromCsv, attachMeasured } from '../src/core.js';

const hostile = JSON.parse(readFileSync(new URL('./hostile.json', import.meta.url), 'utf8'));
const one = (c) => ({ rounds: [{ round: 1, candidates: [{ id: 'a', predicted: 0, ...c }] }] });

test('every hostile document is refused with a message that names the place and the reason, and nothing is returned from it', () => {
  assert.ok(hostile.documents.length >= 60);
  for (const c of hostile.documents) {
    let v;
    assert.doesNotThrow(() => { v = validateRounds(c.value); }, c.name);
    assert.equal(v.ok, false, c.name);
    assert.equal(v.doc, null, `${c.name}: a refused document returns no copy`);
    assert.ok(v.errors.some((e) => e.includes(c.expect)), `${c.name}: wanted "${c.expect}" in ${JSON.stringify(v.errors)}`);
    assert.throws(() => provenance(c.value), (e) => e instanceof RangeError && e.message.length > 20, `${c.name}: no record for a refused document`);
  }
});

test('values JSON cannot carry are refused too: NaN, infinities and negative-zero bounds', () => {
  for (const [name, v] of [['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity]]) {
    for (const field of ['predicted', 'ci_width', 'uncertainty', 'ei', 'combined']) {
      const r = validateRounds(one({ [field]: v }));
      assert.equal(r.ok, false, `${field} ${name}`);
      assert.ok(r.errors.some((e) => e.includes(`${field} must be a finite number`)), `${field} ${name}: ${r.errors}`);
    }
    assert.equal(validateRounds(one({ proposed: true, measured: v })).ok, false, `measured ${name}`);
    assert.equal(validateRounds({ high_threshold: v, ...one({}) }).ok, false, `threshold ${name}`);
  }
  assert.equal(validateRounds(one({ interval: [NaN, 1] })).ok, false);
  assert.equal(validateRounds(one({ interval: [0, Infinity] })).ok, false);
  assert.equal(validateRounds(one({ predicted: -0 })).ok, true, 'negative zero is a number like any other');
});

test('ci_width is bounded like every number, and the interval made from it is always finite', () => {
  const r = validateRounds(one({ predicted: 1e9, ci_width: 1e9 }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.doc.rounds[0].candidates[0].interval, [5e8, 1.5e9]);
  assert.equal(validateRounds(one({ ci_width: 1e10 })).ok, false);
});

test('a field named __proto__, constructor or toString is an unknown field, not a way into the object', () => {
  for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const text = `{"rounds":[{"round":1,"candidates":[{"id":"a","predicted":0,${JSON.stringify(key)}:1}]}]}`;
    const v = validateRounds(JSON.parse(text));
    assert.equal(v.ok, false, key);
    assert.ok(v.errors.some((e) => e.includes(`unknown field "${key}"`)), `${key}: ${v.errors}`);
  }
  const top = validateRounds(JSON.parse('{"__proto__":{"rounds":1},"rounds":[{"round":1,"candidates":[{"id":"a","predicted":0}]}]}'));
  assert.equal(top.ok, false);
  assert.equal(({}).rounds, undefined, 'the global Object prototype was not touched');
});

test('too many rounds, candidates or proposals are refused, not cut', () => {
  const rounds = Array.from({ length: LIMITS.rounds + 1 }, (_, i) => ({ round: i + 1, candidates: [{ id: 'a', predicted: 0 }] }));
  assert.match(validateRounds({ rounds }).errors.join(';'), /more than 100 rounds/);
  const many = Array.from({ length: LIMITS.candidates + 1 }, (_, i) => ({ id: `c${i}`, predicted: 0 }));
  assert.match(validateRounds({ rounds: [{ round: 1, candidates: many }] }).errors.join(';'), /more than 20000 candidates/);
  const proposed = Array.from({ length: LIMITS.proposed + 1 }, (_, i) => ({ id: `c${i}`, predicted: 0, proposed: true }));
  assert.match(validateRounds({ rounds: [{ round: 1, candidates: proposed }] }).errors.join(';'), /more than 2000 proposed/);
  const edge = Array.from({ length: LIMITS.candidates }, (_, i) => ({ id: `c${i}`, predicted: i }));
  assert.equal(validateRounds({ rounds: [{ round: 1, candidates: edge }] }).ok, true, 'exactly the limit is accepted');
  const all = Array.from({ length: 11 }, (_, i) => ({ round: i + 1, candidates: edge }));
  assert.match(validateRounds({ rounds: all }).errors.join(';'), /more than 200000 candidates in all/);
});

test('a document full of problems stops listing at the cap and says so, quickly', () => {
  const bad = Array.from({ length: 5000 }, () => ({ id: 5, predicted: 'x', measured: 1, extra: 1 }));
  const t0 = performance.now();
  const v = validateRounds({ rounds: [{ round: 1, candidates: bad }] });
  const ms = performance.now() - t0;
  assert.equal(v.ok, false);
  assert.equal(v.errors.length, LIMITS.problems + 1);
  assert.match(v.errors.at(-1), /the list stops at the first 100 problems/);
  assert.ok(ms < 500, `${ms} ms to refuse a hostile document`);
});

test('a long text is refused where it is long, and a deeply nested value is just a wrong type', () => {
  assert.equal(validateRounds(one({ id: 'x'.repeat(LIMITS.chars) })).ok, true);
  assert.equal(validateRounds(one({ id: 'x'.repeat(LIMITS.chars + 1) })).ok, false);
  let deep = [];
  for (let i = 0; i < 5000; i++) deep = [deep];
  assert.equal(validateRounds(one({ predicted: deep })).ok, false);
  assert.equal(validateRounds(one({ id: deep })).ok, false);
});

test('hostile CSV is refused with a RangeError and never anything else', () => {
  const cases = [
    ['not text', 5], ['empty', ''], ['unclosed quote', 'a,b\n"x,1'], ['text after a closing quote', 'a,b\n"x"y,1'],
    ['ragged row', 'a,b\n1,2,3'], ['short row', 'a,b\n1'], ['too long', 'a'.repeat(LIMITS.csvChars + 1)],
  ];
  for (const [name, text] of cases) assert.throws(() => parseCsv(text), (e) => e instanceof RangeError && e.message.length > 10, name);
  const engine = 'compound_id,predicted_kpuu,uncertainty_score\n';
  for (const [name, text, expect] of [
    ['no id column', 'predicted_kpuu\n1', 'compound_id'],
    ['no predicted column', 'compound_id\nx', 'predicted_kpuu'],
    ['a column twice', 'compound_id,compound_id,predicted_kpuu\nx,y,1', 'twice'],
    ['predicted not a number', `${engine}x,abc,1`, 'predicted_kpuu "abc" is not a number'],
    ['a number with a unit', `${engine}x,1 mg,1`, 'is not a number'],
    ['a hex number', `${engine}x,0x10,1`, 'is not a number'],
    ['NaN', `${engine}x,NaN,1`, 'is not a number'],
    ['inf', `${engine}x,1,inf`, 'is not a number'],
    ['a column named constructor', `constructor,compound_id,predicted_kpuu\n1,x,1`, null],
  ]) {
    if (expect === null) { assert.doesNotThrow(() => roundFromCsv(text, 1), name); continue; }
    assert.throws(() => roundFromCsv(text, 1), (e) => e instanceof RangeError && e.message.includes(expect), name);
  }
  const base = { round: 1, candidates: [{ id: 'a', predicted: 0, proposed: true, measured: null }] };
  for (const [name, text, expect] of [
    ['no measured column', 'id\na', 'columns "id" and "measured"'],
    ['unknown id', 'id,measured\nzzz,1', 'not a candidate of round 1'],
    ['id twice', 'id,measured\na,1\na,2', 'given twice'],
    ['empty value', 'id,measured\na,', 'is not a number'],
    ['text value', 'id,measured\na,high', 'is not a number'],
  ]) assert.throws(() => attachMeasured(base, text), (e) => e instanceof RangeError && e.message.includes(expect), name);
});
