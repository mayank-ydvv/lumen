import { describe, expect, it, vi } from 'vitest';
import { concatChunks, FRAME_FALLBACK_MS, nextFrame, WriteScheduler } from './writeScheduler';

function setup() {
  const frames: (() => void)[] = [];
  const writes: { data: Uint8Array; done: () => void }[] = [];
  const ack = vi.fn<(bytes: number) => void>();
  const fired: string[] = [];
  const scheduler = new WriteScheduler({
    write: (data, done) => writes.push({ data, done }),
    ack,
    requestFrame: (cb) => frames.push(cb),
    onEvent: (e) => fired.push(`${e.kind.kind}@${String(e.offset)}`),
  });
  const runFrame = () => {
    const cb = frames.shift();
    cb?.();
  };
  return { scheduler, frames, writes, ack, runFrame, fired };
}

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('WriteScheduler', () => {
  it('writes the first output at once and the rest of the frame as one write, in order', () => {
    const { scheduler, frames, writes, runFrame } = setup();
    scheduler.push(bytes('key'));
    expect(writes.map((w) => text(w.data))).toEqual(['key']);
    scheduler.push(bytes('ab'));
    scheduler.push(bytes('cd'));
    scheduler.push(bytes('é'));
    expect(frames).toHaveLength(1);
    expect(writes).toHaveLength(1);
    runFrame();
    expect(writes.map((w) => text(w.data))).toEqual(['key', 'abcdé']);
    // That was a write in this frame, so the next output waits for another one.
    scheduler.push(bytes('more'));
    expect(writes).toHaveLength(2);
    runFrame();
    runFrame();
    expect(frames).toHaveLength(0);
    scheduler.push(bytes('later'));
    expect(writes.map((w) => text(w.data))).toEqual(['key', 'abcdé', 'more', 'later']);
  });

  it('flushNow writes what is queued at once, and the pending frame then does nothing', () => {
    const { scheduler, writes, runFrame } = setup();
    scheduler.push(bytes('first'));
    scheduler.push(bytes('last words'));
    scheduler.flushNow();
    expect(writes.map((w) => text(w.data))).toEqual(['first', 'last words']);
    runFrame();
    expect(writes).toHaveLength(2);
  });

  it('acks the byte count only after xterm has parsed the write', () => {
    const { scheduler, writes, ack, runFrame } = setup();
    scheduler.push(bytes('hello'));
    runFrame();
    expect(ack).not.toHaveBeenCalled();
    writes[0]?.done();
    expect(ack).toHaveBeenCalledWith(5);
  });

  it('ignores empty chunks and stops after dispose', () => {
    const { scheduler, frames, writes, runFrame } = setup();
    scheduler.push(new Uint8Array());
    expect(frames).toHaveLength(0);
    scheduler.push(bytes('x'));
    scheduler.push(bytes('waiting'));
    scheduler.dispose();
    runFrame();
    scheduler.push(bytes('y'));
    expect(writes.map((w) => text(w.data))).toEqual(['x']);
    expect(frames).toHaveLength(0);
  });
});

describe('concatChunks', () => {
  it('returns a single chunk without copying and joins several', () => {
    const one = bytes('a');
    expect(concatChunks([one], 1)).toBe(one);
    expect(text(concatChunks([bytes('a'), bytes('bc')], 3))).toBe('abc');
  });
});

describe('nextFrame', () => {
  it('falls back to a timer when no animation frame arrives (window hidden mid-wait)', () => {
    vi.useFakeTimers();
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const cb = vi.fn();
    nextFrame(cb);
    vi.advanceTimersByTime(FRAME_FALLBACK_MS - 1);
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(cb).toHaveBeenCalledTimes(1);
    raf.mockRestore();
    vi.useRealTimers();
  });

  it('runs once when the frame arrives first', () => {
    vi.useFakeTimers();
    let frame: FrameRequestCallback | undefined;
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => {
      frame = f;
      return 1;
    });
    const cb = vi.fn();
    nextFrame(cb);
    frame?.(0);
    vi.advanceTimersByTime(FRAME_FALLBACK_MS * 2);
    expect(cb).toHaveBeenCalledTimes(1);
    raf.mockRestore();
    vi.useRealTimers();
  });
});

describe('WriteScheduler with shell events', () => {
  const prompt = (offset: number) => ({ offset, kind: { kind: 'promptStart' as const } });
  const end = (offset: number) => ({ offset, kind: { kind: 'commandEnd' as const, exit: 0 } });

  it('splits the frame at events and fires each after the bytes before it are parsed', () => {
    const { scheduler, writes, ack, runFrame, fired } = setup();
    scheduler.push(bytes('x'));
    writes.pop();
    scheduler.push(bytes('out\r\n'), [end(5)], 30);
    scheduler.push(bytes('$ '), [prompt(0)], 20);
    runFrame();
    expect(writes.map((w) => text(w.data))).toEqual(['out\r\n', '$ ']);
    expect(fired).toEqual([]);
    writes[0]?.done();
    expect(fired).toEqual(['commandEnd@5', 'promptStart@5']);
    expect(ack).not.toHaveBeenCalled();
    writes[1]?.done();
    expect(ack).toHaveBeenCalledWith(50);
  });

  it('keeps an event at the very start behind earlier writes with an empty write', () => {
    const { scheduler, writes, runFrame, fired } = setup();
    scheduler.push(bytes('$ '), [prompt(0)], 2);
    runFrame();
    expect(writes.map((w) => text(w.data))).toEqual(['', '$ ']);
    writes[0]?.done();
    expect(fired).toEqual(['promptStart@0']);
  });

  it('acks a batch that was only markers', () => {
    const { scheduler, writes, ack, runFrame, fired } = setup();
    scheduler.push(new Uint8Array(), [prompt(0)], 25);
    runFrame();
    for (const w of writes) w.done();
    expect(fired).toEqual(['promptStart@0']);
    expect(ack).toHaveBeenCalledWith(25);
  });
});
