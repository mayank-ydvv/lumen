import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginPermission } from '../ipc/plugins';
import { Bridge, RUN_MS, type Page } from './bridge';

function setup(kind: Page['kind'], given: PluginPermission[] = ['read', 'write']) {
  let focused = false;
  const posted: Record<string, unknown>[] = [];
  const effects = {
    may: vi.fn((p: PluginPermission) => Promise.resolve(given.includes(p))),
    lastCommand: vi.fn(() => ({ command: 'ls', output: 'a\n', exit: 0 })),
    insert: vi.fn(),
    notify: vi.fn(),
    openPanel: vi.fn(),
    leave: vi.fn(),
    stop: vi.fn(),
  };
  const bridge = new Bridge(
    { kind, post: (m) => posted.push(m as Record<string, unknown>), focused: () => focused },
    effects,
  );
  let id = 0;
  const call = async (name: unknown, args: unknown = {}) => {
    bridge.receive({ lumen: 1, type: 'call', id: ++id, name, args });
    await vi.advanceTimersByTimeAsync(0);
    return posted.find((m) => m.type === 'answer' && m.id === id);
  };
  return {
    bridge,
    effects,
    posted,
    call,
    focus: () => {
      focused = true;
    },
  };
}

describe('Bridge', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('holds commands until the plugin is ready, and shows why one failed', () => {
    const { bridge, posted, effects } = setup('main');
    bridge.setTheme({ kind: 'dark' });
    bridge.run('greet');
    expect(posted).toEqual([]);
    bridge.receive({ lumen: 1, type: 'ready' });
    expect(posted.map((m) => m.type)).toEqual(['theme', 'run']);
    bridge.receive({ lumen: 1, type: 'done', run: posted[1]?.run, error: 'No luck' });
    expect(effects.notify).toHaveBeenCalledWith('No luck');
    bridge.receive({ lumen: 1, type: 'done', run: posted[1]?.run, error: 'Again' });
    expect(effects.notify).toHaveBeenCalledTimes(1);
  });

  it('lets the hidden page at the terminal only while a command runs', async () => {
    const { bridge, posted, call, effects } = setup('main');
    bridge.receive({ lumen: 1, type: 'ready' });
    expect(await call('lastCommand')).toHaveProperty('error');
    expect(await call('insert', { text: 'x' })).toHaveProperty('error');
    expect(await call('openPanel')).toHaveProperty('error');
    bridge.run('go');
    expect(await call('lastCommand')).toMatchObject({ value: { command: 'ls' } });
    expect(await call('insert', { text: 'x' })).toMatchObject({ value: null });
    bridge.receive({ lumen: 1, type: 'done', run: posted.find((m) => m.type === 'run')?.run });
    expect(await call('lastCommand')).toHaveProperty('error');
    bridge.run('slow');
    await vi.advanceTimersByTimeAsync(RUN_MS);
    expect(await call('lastCommand')).toHaveProperty('error');
    expect(effects.stop).toHaveBeenCalledTimes(1);
    expect(effects.lastCommand).toHaveBeenCalledTimes(1);
    expect(effects.insert).toHaveBeenCalledTimes(1);
  });

  it('lets a panel insert only while the person is in it', async () => {
    const { call, focus, effects } = setup('panel');
    expect(await call('lastCommand')).toHaveProperty('value');
    expect(await call('insert', { text: 'x' })).toHaveProperty('error');
    focus();
    expect(await call('insert', { text: 'x' })).toHaveProperty('value');
    expect(effects.insert).toHaveBeenCalledTimes(1);
  });

  it('asks the core for the permission every time', async () => {
    const { call, focus, effects } = setup('panel', []);
    focus();
    expect(await call('lastCommand')).toMatchObject({
      error: 'The plugin has no "pty.read" permission.',
    });
    expect(await call('insert', { text: 'x' })).toMatchObject({
      error: 'The plugin has no "pty.write" permission.',
    });
    expect(effects.may).toHaveBeenCalledTimes(2);
    expect(effects.insert).not.toHaveBeenCalled();
  });

  it('refuses what is not a call, and stops a page that floods', async () => {
    const { bridge, call, focus, effects } = setup('panel');
    focus();
    for (const [name, args] of [
      ['constructor', {}],
      ['__proto__', {}],
      ['insert', { text: 5 }],
      ['insert', { text: 'x'.repeat(5000) }],
      ['insert', null],
      [7, {}],
    ]) {
      expect(await call(name, args)).toHaveProperty('error');
    }
    for (const junk of [null, 'x', 4, [], {}, { lumen: 1 }, { type: 'ready' }])
      bridge.receive(junk);
    expect(effects.insert).not.toHaveBeenCalled();
    for (let i = 0; i < 500; i++) bridge.receive({ lumen: 1, type: 'x' });
    expect(effects.stop).toHaveBeenCalledTimes(1);
  });
});
