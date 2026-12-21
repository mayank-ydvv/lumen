import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debounce, GridSize } from './resize';

describe('debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs once, after the last call settles', () => {
    const fn = vi.fn<(n: number) => void>();
    const d = debounce(fn, 50);
    d(1);
    vi.advanceTimersByTime(30);
    d(2);
    vi.advanceTimersByTime(49);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(2);
  });

  it('can be cancelled', () => {
    const fn = vi.fn();
    const d = debounce(fn, 50);
    d();
    d.cancel();
    vi.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('GridSize', () => {
  it('reports only real size changes', () => {
    const grid = new GridSize();
    expect(grid.update(80, 24)).toBe(true);
    expect(grid.update(80, 24)).toBe(false);
    expect(grid.update(100, 24)).toBe(true);
  });
});
