import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DangerRule } from '../ipc/learn';
import { CHECK_MS, SendGuard } from './sendGuard';

const rule: DangerRule = {
  id: 'x',
  severe: true,
  title: 'Bad',
  why: '',
  instead: '',
  powershell: false,
};

function setup(over: { on?: boolean; answer?: boolean; check?: () => Promise<DangerRule[]> } = {}) {
  const log: string[] = [];
  const guard: SendGuard = new SendGuard({
    enabled: () => over.on ?? true,
    check: over.check ?? ((c) => Promise.resolve(c.includes('rm') ? [rule] : [])),
    ask: (command) => {
      log.push(`ask ${command}`);
      return Promise.resolve(over.answer ?? false);
    },
    replay: (key) => {
      log.push(`key ${key}`);
      if (key === '\r') enter('second');
    },
  });
  const enter = (command: string) =>
    guard.send({
      commands: () => [command],
      go: () => log.push(`sent ${command}`),
      cancelled: () => log.push('cancelled'),
    });
  return { guard, log, enter };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('SendGuard', () => {
  it('sends a harmless command and then the keys pressed meanwhile, in order', async () => {
    const { guard, log, enter } = setup();
    expect(enter('ls')).toBe(true);
    expect(enter('other')).toBe(false);
    for (const key of ['a', '\r', 'b']) expect(guard.hold(key)).toBe(true);
    await vi.runAllTimersAsync();
    // The Enter among them is checked too, and holds the key after it.
    expect(log).toEqual(['sent ls', 'key a', 'key \r', 'sent second', 'key b']);
    expect(guard.hold('c')).toBe(false);
  });

  it('asks about a dangerous one, and a no drops the keys', async () => {
    const { guard, log, enter } = setup();
    enter('rm');
    guard.hold('y');
    await vi.runAllTimersAsync();
    expect(log).toEqual(['ask rm', 'cancelled']);
    expect(guard.busy).toBe(false);
  });

  it('runs it on a yes', async () => {
    const { log, enter } = setup({ answer: true });
    enter('rm');
    await vi.runAllTimersAsync();
    expect(log).toEqual(['ask rm', 'sent rm']);
  });

  it('never locks anyone out: a failed or slow check runs the command', async () => {
    const failing = setup({ check: () => Promise.reject(new Error('no')) });
    failing.enter('rm');
    await vi.advanceTimersByTimeAsync(0);
    expect(failing.log).toEqual(['sent rm']);
    const slow = setup({ check: () => new Promise(() => undefined) });
    slow.enter('rm');
    await vi.advanceTimersByTimeAsync(CHECK_MS);
    expect(slow.log).toEqual(['sent rm']);
  });

  it('is out of the way when it is off, and sends nothing once the pane is gone', async () => {
    const off = setup({ on: false });
    off.enter('rm');
    expect(off.log).toEqual(['sent rm']);
    const gone = setup();
    gone.enter('ls');
    gone.guard.dispose();
    await vi.runAllTimersAsync();
    expect(gone.log).toEqual([]);
  });
});
