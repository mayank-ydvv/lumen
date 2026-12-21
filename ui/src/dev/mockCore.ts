/**
 * Dev-only stand-in for the Rust core, so the UI can be designed and checked in a plain
 * browser (`VITE_LUMEN_MOCK_CORE=1 pnpm dev`). A toy line editor plays the shell: it
 * echoes keys and answers a few commands with canned, colourful output. Never bundled
 * into release builds (imported dynamically behind the env flag).
 */
import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';

const PROMPT = '\x1b[38;2;245;196;81m❯\x1b[0m \x1b[36m~/projects/lumen\x1b[0m \x1b[2mmain\x1b[0m ';

const RESPONSES: Record<string, string> = {
  ls: '\x1b[1;34mcrates\x1b[0m  \x1b[1;34mdocs\x1b[0m  \x1b[1;34mui\x1b[0m  Cargo.toml  README.md  \x1b[32mbuild.sh\x1b[0m',
  'git status':
    'On branch \x1b[1mmain\x1b[0m\r\nChanges not staged for commit:\r\n\t\x1b[31mmodified:   ui/src/App.tsx\x1b[0m\r\n\t\x1b[31mmodified:   ui/src/chrome/TabStrip.tsx\x1b[0m',
  'git log':
    '\x1b[33m* 2652cd8\x1b[0m test(pty): answer ConPTY cursor query\r\n\x1b[33m* 0893810\x1b[0m docs: Phase 1A wrap-up\r\n\x1b[33m* 6b52b9e\x1b[0m fix(ui): keep output flowing',
};

interface Pane {
  channel: number;
  index: number;
  line: string;
}

interface Internals {
  runCallback: (id: number, data: unknown) => void;
}

function internals(): Internals {
  return (window as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__;
}

function send(pane: Pane, text: string): void {
  const bytes = new TextEncoder().encode(text);
  internals().runCallback(pane.channel, { index: pane.index++, message: bytes.buffer });
}

function run(pane: Pane, id: number, line: string): void {
  const cmd = line.trim();
  if (cmd === 'exit') {
    void emit('pty-exited', { pane: id, code: 0 });
    return;
  }
  const out = cmd === '' ? undefined : (RESPONSES[cmd] ?? `zsh: command not found: ${cmd}`);
  send(pane, `\r\n${out === undefined ? '' : `${out}\r\n`}${PROMPT}`);
}

export function installMockCore(): void {
  mockWindows('main');
  const panes = new Map<number, Pane>();
  let nextId = 1;

  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      switch (cmd) {
        case 'app_version':
          return { version: '0.1.0-mock', ipcSchema: 2 };
        case 'pty_spawn': {
          const request = a.request as { output: string };
          const channel = Number(request.output.split(':')[1]);
          const id = nextId++;
          const pane: Pane = { channel, index: 0, line: '' };
          panes.set(id, pane);
          setTimeout(() => {
            send(pane, `\x1b[2mLumen mock core — no real shell\x1b[0m\r\n\r\n${PROMPT}`);
          }, 30);
          return { pane: id, shell: 'zsh' };
        }
        case 'pty_write': {
          const pane = panes.get(a.pane as number);
          const input = a.input as { kind: string; data: unknown };
          if (!pane || input.kind !== 'text' || typeof input.data !== 'string') return null;
          for (const ch of input.data) {
            if (ch === '\r') {
              run(pane, a.pane as number, pane.line);
              pane.line = '';
            } else if (ch === '\x7f') {
              if (pane.line) send(pane, '\b \b');
              pane.line = pane.line.slice(0, -1);
            } else if (ch >= ' ') {
              pane.line += ch;
              send(pane, ch);
            }
          }
          return null;
        }
        case 'pty_kill':
          panes.delete(a.pane as number);
          return null;
        default:
          return null; // resize, ack, window commands
      }
    },
    { shouldMockEvents: true },
  );
}
