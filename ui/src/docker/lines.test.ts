import { describe, expect, it } from 'vitest';
import { lastLines } from './lines';

describe('the end of a log', () => {
  it('keeps the last lines and counts the others', () => {
    expect(lastLines('a\nb\nc\nd\n', 2)).toEqual({ shown: 'c\nd', before: 2 });
    expect(lastLines('a\nb\nc', 1)).toEqual({ shown: 'c', before: 2 });
  });

  it('leaves a short one whole', () => {
    expect(lastLines('a\nb\n', 2)).toEqual({ shown: 'a\nb', before: 0 });
    expect(lastLines('a\nb', 5)).toEqual({ shown: 'a\nb', before: 0 });
    expect(lastLines('', 5)).toEqual({ shown: '', before: 0 });
  });

  it('counts empty lines at the start', () => {
    expect(lastLines('\nb', 1)).toEqual({ shown: 'b', before: 1 });
    expect(lastLines('\n\nb', 1)).toEqual({ shown: 'b', before: 2 });
  });
});
