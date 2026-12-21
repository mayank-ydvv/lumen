/**
 * Dev-only performance probe, enabled with `VITE_LUMEN_BENCH=1` at build time.
 * Records frame times and key-to-echo latency in bounded ring buffers.
 */

const CAPACITY = 2000;

/** Fixed-size ring buffer of numbers. O(1) push, O(n) snapshot. */
class Ring {
  private readonly values = new Float64Array(CAPACITY);
  private count = 0;
  private next = 0;

  push(value: number): void {
    this.values[this.next] = value;
    this.next = (this.next + 1) % CAPACITY;
    this.count = Math.min(this.count + 1, CAPACITY);
  }

  snapshot(): number[] {
    return Array.from(this.values.subarray(0, this.count));
  }

  clear(): void {
    this.count = 0;
    this.next = 0;
  }
}

export interface Summary {
  count: number;
  p50: number;
  p95: number;
  max: number;
}

/** Percentiles of `values`. O(n log n) for the sort, with n ≤ the ring capacity. */
export function summarize(values: readonly number[]): Summary {
  if (values.length === 0) return { count: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { count: sorted.length, p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] ?? 0 };
}

export class FrameStats {
  readonly frames = new Ring();
  readonly echo = new Ring();
  firstOutputMs: number | undefined;
  private lastFrame = 0;
  private pendingInput: number | undefined;
  private running = false;

  start(): void {
    if (this.running) return;
    this.running = true;
    const tick = (now: number) => {
      this.frame(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    document.addEventListener('visibilitychange', () => {
      this.resetClock();
    });
  }

  /** Records the time since the previous frame. */
  frame(now: number): void {
    if (this.lastFrame > 0) this.frames.push(now - this.lastFrame);
    this.lastFrame = now;
  }

  /** Forgets the previous frame, so a hidden period is not counted as one long frame. */
  resetClock(): void {
    this.lastFrame = 0;
  }

  /** A key was sent to the PTY. */
  markInput(): void {
    this.pendingInput ??= performance.now();
  }

  /** xterm finished parsing a write: the echo (if any) is now on screen next frame. */
  markWrite(): void {
    this.firstOutputMs ??= performance.now();
    if (this.pendingInput !== undefined) {
      this.echo.push(performance.now() - this.pendingInput);
      this.pendingInput = undefined;
    }
  }

  reset(): void {
    this.frames.clear();
    this.echo.clear();
  }
}

/** The probe, or `undefined` in normal builds (so callers pay one null check). */
export const bench: FrameStats | undefined =
  import.meta.env.VITE_LUMEN_BENCH === '1' ? new FrameStats() : undefined;
