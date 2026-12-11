import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, roundFromCsv, attachMeasured, validateRounds, ENGINE_COLUMNS } from '../src/core.js';

// Synthetic rows in the column names of the engine's per-round files. The values belong to nobody.
const HEAD = 'compound_id,canonical_smiles,uncertainty_score,ei_score,combined_score,selection_round,selection_reason,predicted_kpuu,predicted_ci_width';
const ROWS = [
  'X1,CCO,0.5,0.0,0.5,1,max_uncertainty,-1.25,1.5',
  'X2,"C(C)O",0.25,0.125,0.25,1,expected_improvement,0.5,0.75',
];
const CSV = `${HEAD}\n${ROWS.join('\n')}\n`;

test('parseCsv reads quoted fields, doubled quotes, CRLF, a byte-order mark, blank lines and a last line without a newline', () => {
  assert.deepEqual(parseCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n\r\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']]);
  assert.deepEqual(parseCsv('﻿a,b\n"x,y","he said ""hi"""\n'), [['a', 'b'], ['x,y', 'he said "hi"']]);
  assert.deepEqual(parseCsv('a,b\n"multi\nline",2\n'), [['a', 'b'], ['multi\nline', '2']]);
  assert.deepEqual(parseCsv('a,b\n,\n'), [['a', 'b'], ['', '']]);
  assert.deepEqual(parseCsv('a\n1\n'), [['a'], ['1']]);
});

test('a round is read from the engine column names; every row is a proposal and the structure is not read', () => {
  const r = roundFromCsv(CSV, 1);
  assert.equal(r.round, 1);
  assert.deepEqual(r.candidates[0], { proposed: true, id: 'X1', uncertainty: 0.5, ei: 0, combined: 0.5, reason: 'max_uncertainty', predicted: -1.25, ci_width: 1.5 });
  assert.equal(r.candidates[1].id, 'X2');
  assert.equal('canonical_smiles' in r.candidates[0], false);
  assert.equal('selection_round' in r.candidates[0], false);
  const v = validateRounds({ rounds: [r] });
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.deepEqual(v.doc.rounds[0].candidates[0].interval, [-2, -0.5]);
  assert.equal(Object.keys(ENGINE_COLUMNS).length, 7);
});

test('a blank cell in an optional column leaves the field out; a blank predicted value is caught by the validator', () => {
  const r = roundFromCsv('compound_id,predicted_kpuu,ei_score\nA,1,\nB,,0.5\n', 2);
  assert.equal('ei' in r.candidates[0], false);
  const v = validateRounds({ rounds: [r] });
  assert.equal(v.ok, false);
  assert.match(v.errors.join(';'), /candidate 2 \(B\): predicted must be a finite number/);
});

test('numbers may be written with a sign, a point, an exponent', () => {
  const r = roundFromCsv('compound_id,predicted_kpuu\nA,+1.5\nB,-.5\nC,2.\nD,1e-3\nE,-2.5E+2\n', 1);
  assert.deepEqual(r.candidates.map((c) => c.predicted), [1.5, -0.5, 2, 0.001, -250]);
});

test('measured values are attached by id; compounds without a line stay unmeasured; the round is not changed in place', () => {
  const r = roundFromCsv(CSV, 1);
  const m = attachMeasured(r, 'id,measured\nX2,0.75\n');
  assert.equal(m.candidates[0].measured, undefined);
  assert.equal(m.candidates[1].measured, 0.75);
  assert.equal(r.candidates[1].measured, undefined);
  const v = validateRounds({ rounds: [m] });
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.equal(v.doc.rounds[0].candidates[1].measured, 0.75);
  assert.equal(v.doc.rounds[0].candidates[0].measured, null);
});

test('measured values can come with other columns and in any order of rows', () => {
  const r = roundFromCsv(CSV, 1);
  const m = attachMeasured(r, 'note,measured,id\nx,0.1,X2\ny,-0.2,X1\n');
  assert.deepEqual(m.candidates.map((c) => c.measured), [-0.2, 0.1]);
});
