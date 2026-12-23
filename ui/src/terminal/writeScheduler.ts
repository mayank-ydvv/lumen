/**
 * Batches PTY output so xterm.js is written at most once per animation frame, and acks
 * the bytes back to the core after xterm has parsed them (flow control). Shell events are
 * fired in order, each right after the bytes before it are parsed, so a marker registered
 * then lands on the exact line.
 */

import type { ShellEvent } from '../ipc/pty';

export interface WriteSchedulerDeps {
  /** Writes to the terminal; calls `done` once the data is parsed. */
  write: (data: Uint8Array, done: () => void) => void;
  /** Reports parsed bytes to the core. */
  ack: (bytes: number) => void;
  /** Runs `cb` before the next frame (see {@link nextFrame}). */
  requestFrame: (cb: () => void) => void;
  /** A shell event, once the output before it is parsed. */
  onEvent?: (event: ShellEvent) => void;
}

/**
 * Joins chunks into one buffer. O(total bytes) time and one allocation; a single chunk
 * is returned as is.
 */
export function concatChunks(chunks: readonly Uint8Array[], total: number): Uint8Array {
  if (chunks.length === 1 && chunks[0]) return chunks[0];
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Longest wait for an animation frame before a timer runs the flush instead. */
export const FRAME_FALLBACK_MS = 100;

/**
 * Runs `cb` once, on the next animation frame or after {@link FRAME_FALLBACK_MS},
 * whichever comes first. Hidden windows get no animation frames (and a window can be
 * hidden while a frame is pending), so the timer keeps output flowing and acked;
 * otherwise a minimised Lumen would stall long-running commands at the flow-control gate.
 */
export function nextFrame(cb: () => void): void {
  if (document.hidden) {
    setTimeout(cb, 16);
    return;
  }
  let ran = false;
  const run = () => {
    if (ran) return;
    ran = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    cb();
  };
  const frame = requestAnimationFrame(run);
  const timer = setTimeout(run, FRAME_FALLBACK_MS);
}

export class WriteScheduler {
  private chunks: Uint8Array[] = [];
  private events: ShellEvent[] = [];
  private queuedBytes = 0;
  private consumed = 0;
  private scheduled = false;
  private disposed = false;

  constructor(private readonly deps: WriteSchedulerDeps) {}

  /**
   * Writes output at once, or queues it if there was a write in this frame. `events` have offsets
   * into `chunk`; `consumed` is what to ack (the core's raw byte count, markers included).
   * A chunk can be empty and still carry events or bytes to ack. O(events).
   */
  push(chunk: Uint8Array, events: readonly ShellEvent[] = [], consumed = chunk.byteLength): void {
    if (this.disposed || (chunk.byteLength === 0 && events.length === 0 && consumed === 0)) return;
    for (const event of events) {
      const offset = Math.min(event.offset, chunk.byteLength) + this.queuedBytes;
      this.events.push({ ...event, offset });
    }
    this.chunks.push(chunk);
    this.queuedBytes += chunk.byteLength;
    this.consumed += consumed;
    // The first output after a quiet frame goes out at once: xterm draws on the next frame
    // after a write, so waiting for one here would show every typed key a frame later.
    if (!this.scheduled) {
      this.flush();
      this.waitForFrame();
    }
  }

  /** Holds output back until the next frame, for as long as more keeps coming. */
  private waitForFrame(): void {
    this.scheduled = true;
    this.deps.requestFrame(() => {
      this.scheduled = false;
      if (this.chunks.length === 0) return;
      this.flush();
      this.waitForFrame();
    });
  }

  /** Writes what is queued now instead of at the next frame, so text written straight to the
   * terminal afterwards (xterm keeps writes in order) lands after it. */
  flushNow(): void {
    this.flush();
  }

  dispose(): void {
    this.disposed = true;
    this.chunks = [];
    this.events = [];
    this.queuedBytes = 0;
    this.consumed = 0;
  }

  /** One write when there are no events; otherwise one per event position (an empty write
   * keeps an event at the very start in order behind earlier writes). O(bytes + events). */
  private flush(): void {
    if (this.disposed || this.chunks.length === 0) return;
    const data = concatChunks(this.chunks, this.queuedBytes);
    const { events, consumed } = this;
    this.chunks = [];
    this.events = [];
    this.queuedBytes = 0;
    this.consumed = 0;
    let start = 0;
    let i = 0;
    while (i < events.length) {
      const at = events[i]?.offset ?? start;
      const group: ShellEvent[] = [];
      for (let e = events[i]; e?.offset === at; e = events[++i]) group.push(e);
      this.deps.write(data.subarray(start, at), () => {
        for (const event of group) this.deps.onEvent?.(event);
      });
      start = at;
    }
    if (start < data.byteLength || consumed > 0 || events.length === 0) {
      this.deps.write(data.subarray(start), () => {
        if (consumed > 0) this.deps.ack(consumed);
      });
    }
  }
}
