import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useEffect, useRef } from 'react';
import type { Settings } from '../ipc';
import { lookOptions, terminalOptions } from '../terminal/config';
import type { Theme } from '../themes';

const ROWS = 6;

const SAMPLE = [
  '\x1b[38;5;214m❯\x1b[0m \x1b[36m~/app\x1b[0m \x1b[2mmain\x1b[0m git status -s',
  ' \x1b[31mM\x1b[0m src/server.ts',
  '\x1b[32mA\x1b[0m  \x1b[34mdocs/\x1b[0mguide.md',
  '\x1b[38;5;214m❯\x1b[0m \x1b[36m~/app\x1b[0m \x1b[2mmain\x1b[0m npm test',
  ' \x1b[42;30m PASS \x1b[0m \x1b[1mapi.test.ts\x1b[0m  \x1b[2m(12 tests, 0.8 s)\x1b[0m',
  ' \x1b[41;97m FAIL \x1b[0m \x1b[1mui.test.ts\x1b[0m   \x1b[33mexpected 3, got 2\x1b[0m',
].join('\r\n');

/** Width from the container, height always six rows (the terminal sets its own height),
 * then the sample redrawn from the top so no line has scrolled away. */
function draw(t: Terminal, f: FitAddon): void {
  const cols = f.proposeDimensions()?.cols;
  t.resize(cols !== undefined && cols > 20 ? cols : 60, ROWS);
  // Clear through the write queue (reset() would run before earlier queued writes).
  t.write(`\x1b[2J\x1b[3J\x1b[H${SAMPLE}`);
}

/** A small output-only terminal showing sample colours in a given look (no shell). */
export function PreviewTerminal({ theme, settings }: { theme: Theme; settings: Settings }) {
  const container = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | undefined>(undefined);
  const fit = useRef<FitAddon | undefined>(undefined);
  const initial = useRef({ theme, settings });

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const t = new Terminal({
      ...terminalOptions(initial.current.theme, initial.current.settings),
      disableStdin: true,
      cursorBlink: false,
      scrollback: 0,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(el); // DOM renderer: no WebGL context for a preview
    term.current = t;
    fit.current = f;
    // Redraw at the real width once layout settles (and when the sheet resizes).
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      if (w === width || w === 0) return;
      width = w;
      draw(t, f);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      t.dispose();
      term.current = undefined;
    };
  }, []);

  useEffect(() => {
    const t = term.current;
    if (!t) return;
    t.options = { ...lookOptions(theme, settings), cursorBlink: false, scrollback: 0 };
    if (fit.current) draw(t, fit.current);
  }, [theme, settings]);

  return (
    <div
      className="mb-6 overflow-hidden rounded-tab border border-line"
      style={{ background: theme.terminal.background }}
    >
      <div ref={container} aria-label="Preview" role="img" className="px-3 py-2" />
    </div>
  );
}
