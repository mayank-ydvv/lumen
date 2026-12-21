import { describe, expect, it, vi } from 'vitest';
import { concatChunks, WriteScheduler } from './writeScheduler';

function setup() {
  const frames: (() => void)[] = [];
  const writes: { data: Uint8Array; done: () => void }[] = [];
  const ack = vi.fn<(bytes: number) => void>();
  const scheduler = new WriteScheduler({
    write: (data, done) => writes.push({ data, done }),
    ack,
    requestFrame: (cb) => frames.push(cb),
  });
  const runFrame = () => {
    const cb = frames.shift();
    cb?.();
  };
  return { scheduler, frames, writes, ack, runFrame };
}

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('WriteScheduler', () => {
  it('writes everything queued in a frame as one write, in order', () => {
    const { scheduler, frames, writes, runFrame } = setup();
    scheduler.push(bytes('ab'));
    scheduler.push(bytes('cd'));
    scheduler.push(bytes('é'));
    expect(frames).toHaveLength(1);
    runFrame();
    expect(writes).toHaveLength(1);
    expect(text(writes[0]?.data ?? new Uint8Array())).toBe('abcdé');
  });

  it('acks the byte count only after xterm has parsed the write', () => {
    const { scheduler, writes, ack, runFrame } = setup();
    scheduler.push(bytes('hello'));
    runFrame();
    expect(ack).not.toHaveBeenCalled();
    writes[0]?.done();
    expect(ack).toHaveBeenCalledWith(5);
  });

  it('schedules a new frame for output that arrives after a flush', () => {
    const { scheduler, frames, writes, runFrame } = setup();
    scheduler.push(bytes('1'));
    runFrame();
    scheduler.push(bytes('2'));
    expect(frames).toHaveLength(1);
    runFrame();
    expect(writes.map((w) => text(w.data))).toEqual(['1', '2']);
  });

  it('ignores empty chunks and stops after dispose', () => {
    const { scheduler, frames, writes, runFrame } = setup();
    scheduler.push(new Uint8Array());
    expect(frames).toHaveLength(0);
    scheduler.push(bytes('x'));
    scheduler.dispose();
    runFrame();
    scheduler.push(bytes('y'));
    expect(writes).toHaveLength(0);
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
