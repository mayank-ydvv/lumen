import { describe, expect, it } from 'vitest';
import { FrameStats, summarize } from './frameStats';

describe('summarize', () => {
  it('handles empty input', () => {
    expect(summarize([])).toEqual({ count: 0, p50: 0, p95: 0, max: 0 });
  });

  it('computes percentiles and max', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(summarize(values)).toEqual({ count: 100, p50: 51, p95: 96, max: 100 });
  });
});

describe('FrameStats', () => {
  it('records one echo sample per input, keeping the earliest input time', () => {
    const stats = new FrameStats();
    stats.markInput();
    stats.markInput();
    stats.markWrite();
    stats.markWrite();
    expect(stats.echo.snapshot()).toHaveLength(1);
    expect(stats.firstOutputMs).toBeDefined();
  });

  it('does not count a hidden period as a frame', () => {
    const stats = new FrameStats();
    stats.frame(1000);
    stats.frame(1016);
    stats.resetClock();
    stats.frame(900_000);
    stats.frame(900_017);
    expect(stats.frames.snapshot()).toEqual([16, 17]);
  });
});
