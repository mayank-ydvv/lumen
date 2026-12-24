import { expect, it, vi } from 'vitest';
import { nextSize, shellStarts } from './launchSize';

it('a resized window doesn’t count for the next launch, a changed layout does', () => {
  const now = { cols: 60, rows: 20 };
  expect(nextSize(now)).toBe(now);
  shellStarts(90, 28);
  shellStarts(44, 28); // a second pane
  expect(nextSize(now)).toBe(now);
  vi.stubGlobal('innerWidth', window.innerWidth + 500);
  expect(nextSize({ cols: 150, rows: 50 })).toEqual({ cols: 90, rows: 28 });
  expect(nextSize({ cols: 0, rows: 0 })).toEqual({ cols: 0, rows: 0 });
  vi.unstubAllGlobals();
});
