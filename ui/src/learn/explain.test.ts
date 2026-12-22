import { describe, expect, it } from 'vitest';
import type { ExplainedPart } from '../ipc/learn';
import { fillable, partAt } from './explain';

const part = (start: number, end: number, title: string): ExplainedPart => ({
  start,
  end,
  title,
  kind: 'argument',
  about: '',
  known: true,
});

describe('partAt', () => {
  // echo "a $(ls -l)" b
  const parts = [
    part(0, 4, 'echo'),
    part(5, 17, 'text'),
    part(8, 16, 'substitution'),
    part(10, 12, 'ls'),
    part(13, 15, '-l'),
    part(18, 19, 'b'),
  ];
  it('finds the smallest part around a character', () => {
    const at = (i: number) => partAt(parts, i)?.title;
    expect([0, 3, 4, 6, 8, 10, 14, 16, 18].map(at)).toEqual([
      'echo',
      'echo',
      undefined,
      'text',
      'substitution',
      'ls',
      '-l',
      'text',
      'b',
    ]);
    expect(partAt(parts, 19)).toBeNull();
    expect(partAt([], 0)).toBeNull();
  });
});

it('turns an example into text to edit', () => {
  expect(fillable('tar xf {{path/to/a.tar}} {{b}}')).toBe('tar xf path/to/a.tar b');
});
