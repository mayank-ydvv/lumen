import { expect, it } from 'vitest';
import { ranges } from './suggestions';

it('joins neighbouring matches into ranges', () => {
  expect(ranges([])).toEqual([]);
  expect(ranges([0, 1, 2, 5, 7, 8])).toEqual([0, 3, 5, 6, 7, 9]);
});
