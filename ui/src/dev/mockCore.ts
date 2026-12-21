/**
 * Dev-only stand-in for the Rust core, so the UI can be designed and checked in a plain
 * browser (`VITE_LUMEN_MOCK_CORE=1 pnpm dev`). A toy line editor plays the shell: it
 * echoes keys and answers a few commands with canned, colourful output. Never bundled
 * into release builds (imported dynamically behind the env flag).
 */
import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';

const PROMPT = '\x1b[38;2;245;196;81m❯\x1b[0m \x1b[36m~/projects/lumen\x1b[0m \x1b[2mmain\x1b[0m ';

/** A sample picture drawn on a canvas, sent with iTerm2's inline image protocol (as `imgcat` does). */
function sampleImage(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 160;
  const g = canvas.getContext('2d');
  if (!g) return '';
  const sky = g.createLinearGradient(0, 0, 0, 160);
  sky.addColorStop(0, '#2b2d5c');
  sky.addColorStop(1, '#f2a65a');
  g.fillStyle = sky;
  g.fillRect(0, 0, 320, 160);
  g.fillStyle = '#ffd27a';
  g.beginPath();
  g.arc(160, 118, 34, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1d1f33';
  g.fillRect(0, 118, 320, 42);
  const data = canvas.toDataURL('image/png').split(',')[1] ?? '';
  return `\x1b]1337;File=name=${btoa('sunrise.png')};size=${String(atob(data).length)};inline=1;width=24;preserveAspectRatio=1:${data}\x07\r\n\x1b[2msunrise.png · 320×160\x1b[0m`;
}

const RESPONSES: Record<string, string> = {
  ls: '\x1b[1;34mcrates\x1b[0m  \x1b[1;34mdocs\x1b[0m  \x1b[1;34mui\x1b[0m  Cargo.toml  README.md  \x1b[32mbuild.sh\x1b[0m',
  'git status':
    'On branch \x1b[1mmain\x1b[0m\r\nChanges not staged for commit:\r\n\t\x1b[31mmodified:   ui/src/App.tsx\x1b[0m\r\n\t\x1b[31mmodified:   ui/src/chrome/TabStrip.tsx\x1b[0m',
  'pnpm lint':
    '\x1b[4msrc/terminal/links.ts\x1b[0m\r\n  \x1b[2m42:7\x1b[0m  \x1b[31merror\x1b[0m  Unexpected any  no-explicit-any\r\n\r\nsrc/App.tsx:12:3 warning, see ./docs/manual-tests.md and ./build.sh\r\nRule docs: https://typescript-eslint.io/rules/no-explicit-any/',
  'git log':
    '\x1b[33m* 2652cd8\x1b[0m test(pty): answer ConPTY cursor query\r\n\x1b[33m* 0893810\x1b[0m docs: Phase 1A wrap-up\r\n\x1b[33m* 6b52b9e\x1b[0m fix(ui): keep output flowing',
};

/** Stands in for SQLite: kept in localStorage so a page reload acts like a relaunch. */
const store = {
  get(key: string): unknown {
    const raw = localStorage.getItem(`lumen-mock:${key}`);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  },
  set(key: string, value: unknown): null {
    localStorage.setItem(`lumen-mock:${key}`, JSON.stringify(value));
    return null;
  },
};

const MOCK_FONTS = ['Fira Code', 'JetBrains Mono', 'Menlo', 'Monaco', 'SF Mono', 'Courier New'];

interface Pane {
  channel: number;
  /** Everything sent, for the mock search (capped). */
  log: string;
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
  pane.log = (pane.log + text).slice(-200_000);
  const bytes = new TextEncoder().encode(text);
  internals().runCallback(pane.channel, { index: pane.index++, message: bytes.buffer });
}

function run(pane: Pane, id: number, line: string): void {
  const cmd = line.trim();
  if (cmd === 'exit') {
    void emit('pty-exited', { pane: id, code: 0 });
    return;
  }
  const out =
    cmd === ''
      ? undefined
      : cmd === 'imgcat sunrise.png'
        ? sampleImage()
        : (RESPONSES[cmd] ?? `zsh: command not found: ${cmd}`);
  send(pane, `\r\n${out === undefined ? '' : `${out}\r\n`}${PROMPT}`);
}

export function installMockCore(): void {
  /** A tiny line editor standing in for the shell: echoes, backspace, Enter runs. */
  const type = (id: number, raw: unknown) => {
    const pane = panes.get(id);
    const input = raw as { kind: string; data: unknown };
    if (!pane || input.kind !== 'text' || typeof input.data !== 'string') return;
    for (const ch of input.data) {
      if (ch === '\r') {
        run(pane, id, pane.line);
        pane.line = '';
      } else if (ch === '\x7f') {
        if (pane.line) send(pane, '\b \b');
        pane.line = pane.line.slice(0, -1);
      } else if (ch >= ' ') {
        pane.line += ch;
        send(pane, ch);
      }
    }
  };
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
          const pane: Pane = { channel, index: 0, line: '', log: '' };
          panes.set(id, pane);
          setTimeout(() => {
            send(pane, `\x1b[2mLumen mock core — no real shell\x1b[0m\r\n\r\n${PROMPT}`);
          }, 30);
          const profile = (a.request as { profile?: string | null }).profile;
          return { pane: id, shell: profile && !profile.startsWith('profile-') ? profile : 'zsh' };
        }
        case 'pty_write':
          type(a.pane as number, a.input);
          return null;
        case 'pty_write_many':
          for (const id of a.panes as number[]) type(id, a.input);
          return (a.panes as number[]).length;
        case 'pty_kill':
          panes.delete(a.pane as number);
          return null;
        case 'settings_get':
          return store.get('settings') ?? {};
        case 'settings_set':
          return store.set('settings', a.settings);
        case 'profiles_get':
          return store.get('profiles') ?? [];
        case 'profiles_set':
          return store.set('profiles', a.profiles);
        case 'session_load':
          return store.get('session');
        case 'session_save':
          return store.set('session', { savedAt: Date.now(), layout: a.layout, panes: a.panes });
        case 'session_clear':
          return store.set('session', null);
        case 'fonts_list':
          return MOCK_FONTS;
        case 'shells_list':
          return [
            { id: 'zsh', name: 'Zsh', program: '/bin/zsh' },
            { id: 'bash', name: 'Bash', program: '/bin/bash' },
            { id: 'fish', name: 'Fish', program: '/opt/homebrew/bin/fish' },
          ];
        case 'pty_cwd':
          return '/Users/you/projects/lumen';
        case 'search_panes': {
          const query = (a.query as string).toLowerCase();
          const esc = String.fromCharCode(27);
          const ansi = new RegExp(`${esc}\\[[0-9;?]*[A-Za-z]|${esc}\\][^\\x07]*\\x07`, 'g');
          const hits = [...panes].flatMap(([id, p]) =>
            p.log
              .replace(ansi, '')
              .split(/\r?\n/)
              .reverse()
              .map((line, linesAgo) => ({ pane: id, line: line.replace(/\r/g, ''), linesAgo }))
              .filter((h) => query !== '' && h.line.toLowerCase().includes(query))
              .slice(0, 50),
          );
          return { hits, truncated: false };
        }
        case 'paths_stat':
          // Pretend files exist under the project, so links can be designed in a browser.
          return (a.paths as string[]).map((p) => {
            if (/\.(sh|app)$/.test(p))
              return {
                path: `/Users/you/projects/lumen/${p.replace(/^\.\//, '')}`,
                kind: 'program',
              };
            if (/(^|\/)(src|docs|ui)(\/|$)|\.(md|rs|ts|tsx|json)$/.test(p)) {
              const abs = p.startsWith('/')
                ? p
                : `/Users/you/projects/lumen/${p.replace(/^\.\//, '')}`;
              return { path: abs, kind: /\.\w+$/.test(p) ? 'file' : 'dir' };
            }
            return null;
          });
        case 'link_open_url':
        case 'path_reveal':
          console.info('[mock]', cmd, a);
          return null;
        case 'path_open':
          console.info('[mock]', cmd, a);
          return 'opened';
        case 'app_quit':
          // A browser tab can't quit; reloading plays "relaunch" for checking restore.
          setTimeout(() => {
            location.reload();
          }, 50);
          return null;
        default:
          return null; // resize, ack, window commands
      }
    },
    { shouldMockEvents: true },
  );
}
