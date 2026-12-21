import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, events } from './bindings';
import { binaryStringToBytes, onPaneExit, spawnPane } from './pty';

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
    vi.mocked(commands.ptySpawn).mockResolvedValue({ pane: 7, shell: 'zsh' });
    const received: Uint8Array[] = [];
    const pane = await spawnPane(80, 24, (d) => received.push(d));
    expect(pane).toEqual({ pane: 7, shell: 'zsh' });
    expect(commands.ptySpawn).toHaveBeenCalledWith({
      cols: 80,
      rows: 24,
      output: '__CHANNEL__:1',
      profile: null,
      cwd: null,
    });
    channels[0]?.handler(new Uint8Array([104, 105]).buffer);
    channels[0]?.handler([33]);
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
});
