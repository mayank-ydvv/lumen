import { SerializeAddon } from '@xterm/addon-serialize';
import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';

/** What session restore saves: the old program's modes must not reach the new shell. */
const ESC = String.fromCharCode(27);
const MODE_SET = new RegExp(`${ESC}\\[\\?\\d+[hl]`);
const RED = new RegExp(`${ESC}\\[[0-9;]*31m`);

describe('scrollback serialization', () => {
  it('keeps text and colours but drops terminal modes', async () => {
    const term = new Terminal({ cols: 40, rows: 5, allowProposedApi: true });
    const serializer = new SerializeAddon();
    term.loadAddon(serializer);
    // Mouse reporting, focus events, application cursor keys, bracketed paste.
    await new Promise<void>((resolve) => {
      term.write('\x1b[?1000h\x1b[?1004h\x1b[?1h\x1b[?2004h\x1b[31mred\x1b[0m text', resolve);
    });
    const withModes = serializer.serialize({ scrollback: 100 });
    const saved = serializer.serialize({
      scrollback: 100,
      excludeAltBuffer: true,
      excludeModes: true,
    });
    expect(withModes).toMatch(MODE_SET); // the check below means something
    expect(saved).toContain('red');
    expect(saved).toContain('text');
    expect(saved).toMatch(RED);
    expect(saved).not.toMatch(MODE_SET);
    term.dispose();
  });
});
