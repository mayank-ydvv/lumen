import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, judge, median } from './gate.mjs';

test('a met budget fails when it breaks', () => {
  assert.equal(judge('size', 19.9).ok, true);
  assert.equal(judge('size', 20.1).ok, false);
});

test('a missed budget fails only past its limit, and says that it is missed', () => {
  const now = judge('start', 500, 'darwin');
  assert.equal(now.ok, true);
  assert.match(now.line, /budget MISSED/);
  assert.equal(judge('start', 5000, 'darwin').ok, false);
  assert.match(judge('start', 250, 'darwin').line, /within budget/);
});

test('a system without a limit is only reported', () => {
  const unknown = judge('memory', 9999, 'win32');
  assert.equal(unknown.ok, true);
  assert.match(unknown.line, /no limit set/);
});

test('percentiles', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(at([1, 2, 3, 4], 0.95), 4);
});
