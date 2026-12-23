import { expect, it } from 'vitest';
import { placeBox, placeFrame } from './placement';
import { Recall } from './recall';

const grid = { rows: 10, cols: 80, cellWidth: 8, cellHeight: 20 };

it('starts at the input and grows down, then up, then scrolls', () => {
  expect(placeBox(grid, 3, 5, 20)).toEqual({
    left: 40,
    top: 60,
    width: 600,
    maxHeight: 200,
    lifted: false,
  });
  expect(placeBox(grid, 9, 5, 20)).toMatchObject({ top: 180, lifted: false });
  expect(placeBox(grid, 9, 5, 60)).toMatchObject({ top: 140, lifted: true });
  expect(placeBox(grid, 9, 5, 900)).toMatchObject({ top: 0, lifted: true });
});

it('leaves the screen with its prompt when scrolled', () => {
  expect(placeBox(grid, 14, 0, 20)).toMatchObject({ top: 280, lifted: false });
  expect(placeBox(grid, -2, 0, 20)).toMatchObject({ top: -40, lifted: false });
});

it('frames the prompt, moves up at the bottom and leaves with the prompt when scrolled', () => {
  expect(placeFrame(100, 70, 400, true)).toEqual({ top: 100, clip: 0 });
  expect(placeFrame(360, 70, 400, true)).toEqual({ top: 330, clip: 0 });
  expect(placeFrame(360, 900, 400, true)).toEqual({ top: 0, clip: 0 });
  expect(placeFrame(360, 70, 400, false)).toEqual({ top: 360, clip: 30 });
  expect(placeFrame(900, 70, 400, false)).toEqual({ top: 900, clip: 70 });
});

it('recalls past commands that start like the draft, and gives the draft back', async () => {
  let loads = 0;
  const recall = new Recall(() => {
    loads++;
    return Promise.resolve(['git push', 'ls', 'git push', 'git status']);
  });
  expect(await recall.older('git ')).toBe('git push');
  expect(await recall.older('git push')).toBe('git status');
  expect(await recall.older('git status')).toBeNull();
  expect(recall.newer()).toBe('git push');
  expect(recall.newer()).toBe('git ');
  expect(recall.newer()).toBeNull();
  recall.edited();
  expect(await recall.older('')).toBe('git push');
  expect(await recall.older('')).toBe('ls');
  expect(loads).toBe(1);
  recall.reset();
  expect(await recall.older('')).toBe('git push');
  expect(loads).toBe(2);
});
