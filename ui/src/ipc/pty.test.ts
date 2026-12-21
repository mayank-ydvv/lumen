import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, events } from './bindings';
import { binaryStringToBytes, onPaneExit, spawnPane, unframe } from './pty';

type Listener = (event: { payload: { pane: number; code: number | null } }) => void;

const channels: { handler: (data: unknown) => void; id: string }[] = [];

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    readonly id: string;
    constructor(public handler: (data: unknown) => void) {
      this.id = `__CHANNEL__:${String(channels.length + 1)}`;
      channels.push(this);
    }
    toJSON() {
      return this.id;
    }
  },
}));

vi.mock('./bindings', () => ({
  commands: { ptySpawn: vi.fn() },
  events: { ptyExited: { listen: vi.fn() } },
}));

describe('ipc/pty', () => {
  beforeEach(() => {
    channels.length = 0;
    vi.mocked(commands.ptySpawn).mockReset();
  });

  it('spawns with the channel id and delivers raw output as bytes', async () => {
    vi.mocked(commands.ptySpawn).mockResolvedValue({ pane: 7, shell: 'zsh', integration: true });
    const received: Uint8Array[] = [];
    const pane = await spawnPane(80, 24, (out) => received.push(out.data));
    expect(pane).toEqual({ pane: 7, shell: 'zsh', integration: true });
    expect(commands.ptySpawn).toHaveBeenCalledWith({
      cols: 80,
      rows: 24,
      output: '__CHANNEL__:1',
      profile: null,
      cwd: null,
    });
    channels[0]?.handler(new Uint8Array([2, 0, 0, 0, 0, 0, 0, 0, 104, 105]).buffer);
    channels[0]?.handler([1, 0, 0, 0, 0, 0, 0, 0, 33]);
    expect(received.map((b) => Array.from(b))).toEqual([[104, 105], [33]]);
  });

  it('only reports exits of the requested pane', async () => {
    let listener: Listener | undefined;
    vi.mocked(events.ptyExited.listen).mockImplementation((cb) => {
      listener = cb as unknown as Listener;
      return Promise.resolve(() => undefined);
    });
    const cb = vi.fn();
    await onPaneExit(2, cb);
    listener?.({ payload: { pane: 1, code: 0 } });
    listener?.({ payload: { pane: 2, code: 3 } });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(3);
  });

  it('turns xterm binary strings into bytes', () => {
    expect(binaryStringToBytes('\x1b[M ÿ')).toEqual([27, 91, 77, 32, 255]);
  });

  it('unframes acked bytes, events and data', () => {
    const json = new TextEncoder().encode('[{"offset":1,"kind":{"kind":"promptStart"}}]');
    const msg = new Uint8Array(8 + json.byteLength + 2);
    const view = new DataView(msg.buffer);
    view.setUint32(0, 40, true);
    view.setUint32(4, json.byteLength, true);
    msg.set(json, 8);
    msg.set([36, 32], 8 + json.byteLength);
    const out = unframe(msg);
    expect(out.consumed).toBe(40);
    expect(out.events).toEqual([{ offset: 1, kind: { kind: 'promptStart' } }]);
    expect(Array.from(out.data)).toEqual([36, 32]);
  });
});
