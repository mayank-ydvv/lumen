import { expect, it } from 'vitest';
import { advance, lessonRun, type Current } from './lessons';

const current: Current = {
  run: {
    run: 'files-1',
    lesson: 'files',
    title: 'Files',
    terminal: true,
    panel: false,
    step: 0,
    steps: [],
    words: [],
  },
  step: 1,
  miss: null,
};

it('knows lesson panes by their profile', () => {
  expect(lessonRun('lesson:files-1')).toBe('files-1');
  expect(lessonRun('zsh')).toBeUndefined();
  expect(lessonRun(undefined)).toBeUndefined();
});

it('only takes news about its own run', () => {
  expect(advance(current, { run: 'files-1', step: 2, miss: null })).toMatchObject({ step: 2 });
  expect(advance(current, { run: 'files-1', step: 1, miss: 'No.' })?.miss).toBe('No.');
  expect(advance(current, { run: 'files-2', step: 5, miss: null })).toBe(current);
  expect(advance(null, { run: 'files-1', step: 5, miss: null })).toBeNull();
});
