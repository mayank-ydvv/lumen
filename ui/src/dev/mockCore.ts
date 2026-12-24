/**
 * Dev-only stand-in for the Rust core, so the UI can be designed and checked in a plain
 * browser (`VITE_LUMEN_MOCK_CORE=1 pnpm dev`). A toy line editor plays the shell: it
 * echoes keys and answers a few commands with canned, colourful output. Never bundled
 * into release builds (imported dynamically behind the env flag).
 */
import type { CommandPart, SavedWorkflow, WorkflowDoc } from '../ipc/workflows';
import type { LineCompletion, SuggestionKind } from '../ipc/complete';
import { emit } from '@tauri-apps/api/event';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { IPC_SCHEMA, type Settings } from '../ipc';
import type { BuilderChosen, BuilderForm, CommandExplanation } from '../ipc/learn';
import type { AiAnswer, AiKeySaved, AiPreview, AiProvider, AiQuestion } from '../ipc/ai';
import type { LessonList, LessonProgress, LessonStep, LessonTodo } from '../ipc/lessons';
import course from './course.json';
import { isPractice, mockPractice, practiceAt, resumeAt, startPractice } from './mockPractice';
import type { ShellEvent } from '../ipc/pty';
import { mockAgent, mockHolds } from './mockAgent';
import { mockGit } from './mockGit';
import { mockPlugins } from './mockPlugins';
import { mockTools } from './mockTools';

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
  pwd: '/Users/me/lessons/practice',
  'cd photos': '',
  'cd ..': '',
  ls: '\x1b[1;34mcrates\x1b[0m  \x1b[1;34mdocs\x1b[0m  \x1b[1;34mui\x1b[0m  Cargo.toml  README.md  \x1b[32mbuild.sh\x1b[0m',
  'git status':
    'On branch \x1b[1mmain\x1b[0m\r\nChanges not staged for commit:\r\n\t\x1b[31mmodified:   ui/src/App.tsx\x1b[0m\r\n\t\x1b[31mmodified:   ui/src/chrome/TabStrip.tsx\x1b[0m',
  'pnpm lint':
    '\x1b[4msrc/terminal/links.ts\x1b[0m\r\n  \x1b[2m42:7\x1b[0m  \x1b[31merror\x1b[0m  Unexpected any  no-explicit-any\r\n\r\nsrc/App.tsx:12:3 warning, see ./docs/manual-tests.md and ./build.sh\r\nRule docs: https://typescript-eslint.io/rules/no-explicit-any/',
  'pnpm test':
    "\x1b[2m RUN \x1b[0m v4.1.2 ~/projects/lumen/ui\r\n\r\n \x1b[32m✓\x1b[0m src/layout/tree.test.ts \x1b[2m(14 tests)\x1b[0m\r\n \x1b[31m✗\x1b[0m src/blocks/blockText.test.ts \x1b[2m(1 failed)\x1b[0m\r\n\r\n\x1b[31m FAIL \x1b[0m formatDuration > reads naturally\r\n   expected \x1b[32m'1m 05s'\x1b[0m, got \x1b[31m'65s'\x1b[0m\r\n\r\n\x1b[2m Tests \x1b[0m \x1b[31m1 failed\x1b[0m | \x1b[32m116 passed\x1b[0m",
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
  /** Prompt shown after each command (a remote one in SSH panes). */
  prompt?: string;
  /** Everything sent, for the mock search (capped). */
  log: string;
  index: number;
  line: string;
  /** The lesson run it was opened for. */
  lesson?: string;
}

interface Internals {
  runCallback: (id: number, data: unknown) => void;
}

function internals(): Internals {
  return (window as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__;
}

/** The core's framed output message (see `unframe` in `ipc/pty.ts`). */
function frame(data: Uint8Array, events: readonly ShellEvent[]): ArrayBuffer {
  const json =
    events.length === 0 ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(events));
  const out = new Uint8Array(8 + json.byteLength + data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength, true);
  view.setUint32(4, json.byteLength, true);
  out.set(json, 8);
  out.set(data, 8 + json.byteLength);
  return out.buffer;
}

type Mark = ShellEvent['kind'];

/** Command history, as the core's history writer would keep it. */
interface Recorded {
  id: number;
  command: string;
  truncated: boolean;
  cwd: string | null;
  startedAt: number;
  endedAt: number;
  exitCode: number | null;
  outputSize: number;
  output: string;
}

const HOME = '/Users/me';
// eslint-disable-next-line no-control-regex -- stripping colour escapes
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '');

/** A few days of earlier commands, so the panel has something to show. */
function seedHistory(): Recorded[] {
  const now = Date.now();
  const h = 3_600_000;
  const seed: [string, string, number, number, string][] = [
    [
      'cargo test --workspace',
      `${HOME}/projects/lumen`,
      0,
      50 * h,
      'test result: ok. 29 passed; 0 failed',
    ],
    [
      'docker compose up -d',
      `${HOME}/projects/api`,
      1,
      49 * h,
      'Error: port 5432 is already allocated',
    ],
    ['brew upgrade', HOME, 0, 30 * h, '==> Upgrading 3 outdated packages'],
    [
      'git pull --rebase',
      `${HOME}/projects/lumen`,
      0,
      26 * h,
      'Successfully rebased and updated refs/heads/main.',
    ],
    [
      'npm run build',
      `${HOME}/projects/site`,
      2,
      25 * h,
      "Type error: Property 'slug' does not exist",
    ],
    ['ssh-keygen -t ed25519', HOME, 0, 4 * h, 'Your public key has been saved'],
    ['python3 -m venv .venv', `${HOME}/projects/ml`, 0, 3 * h, ''],
    [
      'pip install -r requirements.txt',
      `${HOME}/projects/ml`,
      0,
      2.9 * h,
      'Successfully installed numpy-2.4.0 torch-2.9.1',
    ],
    ['git push origin main', `${HOME}/projects/lumen`, 0, 1 * h, 'To github.com:me/lumen.git'],
  ];
  return seed.map(([command, cwd, exitCode, ago, output], i) => ({
    id: i + 1,
    command,
    truncated: false,
    cwd,
    startedAt: now - ago,
    endedAt: now - ago + 1200 + i * 700,
    exitCode,
    outputSize: output.length,
    output,
  }));
}

const history = seedHistory();

function record(command: string, exitCode: number, output: string, startedAt = Date.now()): void {
  const text = plain(output);
  history.push({
    id: (history.at(-1)?.id ?? 0) + 1,
    command,
    truncated: false,
    cwd: `${HOME}/projects/lumen`,
    startedAt,
    endedAt: Date.now(),
    exitCode,
    outputSize: text.length,
    output: text,
  });
}

/** `palette_rank`, simplified: the query's letters in order, earliest match first. */
function mockRank(query: string, items: string[]) {
  const letters = Array.from(query.toLowerCase().replace(/\s+/g, ''));
  return items
    .flatMap((item, index) => {
      const text = item.toLowerCase();
      const word = text.indexOf(query.toLowerCase());
      let at = word < 0 ? 0 : word;
      const hits: number[] = [];
      for (const letter of letters) {
        const i = text.indexOf(letter, at);
        if (i < 0) return [];
        hits.push(i);
        at = i + 1;
      }
      return [{ index, hits, spread: (hits.at(-1) ?? 0) - (hits[0] ?? 0) }];
    })
    .sort((x, y) => x.spread - y.spread || x.index - y.index)
    .map(({ index, hits }) => ({ index, hits }));
}

const RELEASE: WorkflowDoc = {
  name: 'Release a version',
  description: 'Tags the current commit and publishes it',
  params: [
    { name: 'version', default: 'v1.0.0', description: 'The new tag', raw: false },
    { name: 'flags', default: '--follow-tags', description: 'Extra push flags.', raw: true },
  ],
  steps: [
    { command: 'echo tag {{version}}', description: 'Creates the tag' },
    { command: 'echo push {{flags}}', description: 'Publishes commits and tags' },
  ],
};
/** What any import reads as: YAML is read by the real core. */
const IMPORTED: WorkflowDoc = {
  name: 'Check the project',
  description: '',
  params: [],
  steps: [
    { command: 'echo lint', description: 'Looks for mistakes' },
    { command: 'pyhton test.py', description: 'Fails here' },
    { command: 'echo build', description: '' },
  ],
};
const mockWorkflows = () =>
  (store.get('workflows') ?? [{ id: 1, workflow: RELEASE }]) as SavedWorkflow[];

/** `workflow_fill` with plain values only. */
function mockFill(workflow: WorkflowDoc, values: Record<string, string>): CommandPart[][] {
  return workflow.steps.map(({ command }) =>
    command.split(/(\{\{\w+\}\})/).flatMap((text): CommandPart[] => {
      const param = workflow.params.find((p) => text === `{{${p.name}}}`);
      if (!param) return text === '' ? [] : [{ text, kind: 'text' }];
      const value = values[param.name] ?? '';
      if (value === '' && !param.raw) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
        throw { code: 'workflow', message: `Fill in “${param.name}”.` };
      }
      return [{ text: value, kind: param.raw ? 'raw' : 'value' }];
    }),
  );
}

type Known = [label: string, about: string, kind?: string];
const PROGRAMS: Known[] = [
  ['git', 'The stupid content tracker', 'program'],
  ['grep', 'Matches patterns in input text', 'program'],
  ['pnpm', 'Fast, disk space efficient package manager', 'program'],
  ['ls', 'List directory contents', 'program'],
];
const AFTER: Record<string, Known[]> = {
  'git ': [
    ['add', 'Add file contents to the index', 'subcommand'],
    ['branch', 'List, create, or delete branches', 'subcommand'],
    ['checkout', 'Switch branches or restore working tree files', 'subcommand'],
    ['commit', 'Record changes to the repository', 'subcommand'],
    ['push', 'Update remote refs', 'subcommand'],
    ['status', 'Show the working tree status', 'subcommand'],
  ],
  'git checkout ': [
    ['main', '', 'branch'],
    ['feature/login', '', 'branch'],
    ['fix/typo in name', '', 'branch'],
  ],
  'git commit ': [
    ['--all', 'Stage all modified and deleted paths', 'flag'],
    ['--amend', 'Replace the tip of the current branch by creating a new commit', 'flag'],
    ['--message', 'Use the given message as the commit message', 'flag'],
  ],
  'pnpm ': [
    ['dev', 'vite', 'script'],
    ['test', 'vitest run', 'script'],
  ],
  'ls ': [
    ['src', '', 'folder'],
    ['notes.txt', '', 'file'],
  ],
};

/** `complete_line` for a handful of commands. */
function mockCompletion(before: string, asked: boolean): LineCompletion {
  const word = /\S*$/.exec(before)?.[0] ?? '';
  const start = before.slice(0, before.length - word.length);
  const known = start === '' ? PROGRAMS : (AFTER[start] ?? []);
  if (word === '' && (start === '' || (start === 'ls ' && !asked)))
    return { replace: 0, items: [] };
  const items = known
    .filter(([label]) => label.startsWith(word) && (label !== word || asked))
    .map(([label, about, kind]) => ({
      label,
      about,
      kind: kind as SuggestionKind,
      insert: label.replaceAll(' ', '\\ ') + (kind === 'folder' ? '/' : ' '),
      hits: Array.from(word, (_, i) => i),
    }));
  return { replace: word.length, items };
}

/** `history_search` over the mock history: every word must appear (case ignored). */
function searchMockHistory(request: {
  query: string;
  cwd?: string | null;
  exit: string;
  before?: number | null;
  limit: number;
}) {
  const words = request.query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '');
  const hits = history
    .filter((r) => request.before === null || request.before === undefined || r.id < request.before)
    .filter((r) => !request.cwd || r.cwd === request.cwd)
    .filter((r) =>
      request.exit === 'failed'
        ? r.exitCode !== null && r.exitCode !== 0
        : request.exit === 'succeeded'
          ? r.exitCode === 0
          : true,
    )
    .filter((r) => words.every((w) => `${r.command}\n${r.output}`.toLowerCase().includes(w)))
    .sort((a, b) => b.id - a.id)
    .slice(0, request.limit);
  const items = hits.map((r) => ({
    id: r.id,
    command: r.command,
    truncated: r.truncated,
    cwd: r.cwd,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    exitCode: r.exitCode,
    outputSize: r.outputSize,
  }));
  return { items, next: hits.length === request.limit ? (hits.at(-1)?.id ?? null) : null };
}

/** Text with the marks Lumen's shell hooks would print between it; offsets are in bytes,
 * as the core reports them. SSH panes get no marks (no hooks on the server). */
function marked(pane: Pane, parts: (string | Mark)[]): void {
  const remote = pane.prompt !== undefined;
  const encoder = new TextEncoder();
  let text = '';
  let offset = 0;
  const events: ShellEvent[] = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      text += part;
      offset += encoder.encode(part).byteLength;
    } else if (!remote) {
      events.push({ offset, kind: part });
    }
  }
  send(pane, text, events);
}

/** How often the load was asked for; tests read it. */
let loads = 0;

/** A long-running command: a dev server logging for ~10 s, for the sticky header. */
function streamDev(pane: Pane): void {
  marked(pane, ['\r\n', { kind: 'commandStart', command: 'pnpm dev', truncated: false }]);
  const startedAt = Date.now();
  let n = 0;
  const timer = setInterval(() => {
    n++;
    const time = new Date().toLocaleTimeString();
    send(
      pane,
      `\x1b[2m${time}\x1b[0m \x1b[36m[vite]\x1b[0m hmr update /src/App.tsx \x1b[2m(x${String(n)})\x1b[0m\r\n`,
    );
    if (n === 80) {
      clearInterval(timer);
      record('pnpm dev', 0, '[vite] hmr update /src/App.tsx (x80)', startedAt);
      marked(pane, [{ kind: 'commandEnd', exit: 0 }, ...promptMarks(pane)]);
    }
  }, 125);
}

/** Bytes on their way to a terminal that it hasn't taken in, and who waits for them to be. */
let unacked = 0;
let onAck: (() => void) | undefined;

/** 100 MB as fast as the terminal takes them, with the core's own flow control: 64 KB at a time,
 * paused above 1 MB on the way until 256 KB are left. For `tests/perf`. */
function flood(pane: Pane): void {
  const line = (n: number) =>
    `\x1b[32m${String(n).padStart(8, '0')}\x1b[0m the quick brown fox jumps over the lazy dog 0123456789\r\n`;
  const chunk = Array.from({ length: 840 }, (_, n) => line(n)).join('');
  let left = Math.ceil(100_000_000 / chunk.length);
  marked(pane, ['\r\n', { kind: 'commandStart', command: 'cat 100mb.log', truncated: false }]);
  unacked = 0;
  let paused = false;
  const next = () => {
    if (left === 0) {
      onAck = undefined;
      ran.push('cat 100mb.log');
      marked(pane, [{ kind: 'commandEnd', exit: 0 }, ...promptMarks(pane)]);
      return;
    }
    if (unacked > 1_000_000) {
      paused = true;
      return;
    }
    left--;
    unacked += chunk.length;
    send(pane, chunk);
    setTimeout(next);
  };
  onAck = () => {
    if (!paused || unacked > 256_000) return;
    paused = false;
    next();
  };
  next();
}

/** As the hooks print it: two empty lines make room for a heading unless the look is Classic. */
const gap = (pane: Pane): string => {
  const look = (store.get('settings') as Partial<Settings> | null)?.look ?? 'minimal';
  return look !== 'classic' && pane.prompt === undefined ? '\r\n\r\n' : '';
};

const promptMarks = (pane: Pane): (string | Mark)[] => [
  { kind: 'cwd', path: '/Users/me/projects/lumen' },
  { kind: 'promptStart' },
  gap(pane),
  pane.prompt ?? PROMPT,
  { kind: 'inputStart' },
  '\x1b[?2004h',
];

function send(pane: Pane, text: string, events: readonly ShellEvent[] = []): void {
  pane.log = (pane.log + text).slice(-200_000);
  const bytes = new TextEncoder().encode(text);
  internals().runCallback(pane.channel, { index: pane.index++, message: frame(bytes, events) });
}

/** Every command run, for the end-to-end tests. */
const ran: string[] = [];
(window as unknown as { lumenMockRan: string[] }).lumenMockRan = ran;

function run(pane: Pane, id: number, line: string): void {
  const cmd = line.trim();
  if (cmd === 'exit') {
    void emit('pty-exited', { pane: id, code: 0 });
    return;
  }
  if (cmd === '') {
    marked(pane, ['\r\n', ...promptMarks(pane)]);
    return;
  }
  if (cmd === 'pnpm dev') {
    streamDev(pane);
    return;
  }
  if (cmd === 'cat 100mb.log') {
    flood(pane);
    return;
  }
  const out =
    cmd === 'imgcat sunrise.png'
      ? sampleImage()
      : (RESPONSES[cmd] ??
        (cmd.startsWith('echo ')
          ? cmd.slice(5)
          : `zsh: command not found: ${cmd.split(' ')[0] ?? cmd}`));
  const known = cmd in RESPONSES || /^(imgcat|echo) /.test(cmd);
  const exit = known ? (cmd === 'pnpm test' ? 1 : 0) : 127;
  ran.push(cmd);
  if (!line.startsWith(' ')) record(cmd, exit, cmd.startsWith('imgcat') ? '' : out);
  marked(pane, [
    '\r\n',
    { kind: 'commandStart', command: line.startsWith(' ') ? null : cmd, truncated: false },
    `${out}\r\n`,
    { kind: 'commandEnd', exit },
    ...promptMarks(pane),
  ]);
  if (pane.lesson !== undefined) checkLesson(pane.lesson, cmd);
}

const command = (task: string, hint: string, solution: string): LessonTodo => ({
  type: 'command',
  task,
  hint,
  solution,
});
const bare = { picture: null, words: [], link: null, panel: false };
const NAVIGATION: LessonStep[] = [
  {
    ...bare,
    title: 'Where am I?',
    text: 'A terminal is always in a folder, the same kind you see in your file manager. Commands work on that folder unless you say otherwise.',
    todo: command(
      'Ask the terminal which folder you are in.',
      '`pwd` is short for “print working directory”.',
      'pwd',
    ),
    after: 'That is the path to your practice folder.',
  },
  {
    ...bare,
    title: 'What is here?',
    text: 'A folder can hold files and other folders. The terminal shows them only when you ask.',
    todo: command('List what is in this folder.', '`ls` is short for “list”.', 'ls'),
    after: 'Two folders and a file. Nothing you do here touches your own files.',
  },
  {
    ...bare,
    title: 'Go into a folder',
    text: '`cd` means “change directory”. Put the name of the folder after it, with a space between.',
    todo: command('Go into the `photos` folder.', '`cd`, a space, then `photos`.', 'cd photos'),
    after: '',
  },
];
/** The course is the real one, written by the core's `export_course` test. */
const LESSONS = [
  ...course.lessons.map((l) => ({ ...l, steps: l.steps as LessonStep[] })),
  {
    id: 'navigation',
    title: 'Finding your way around',
    about: 'See where you are, and move about.',
    minutes: 5,
    course: null,
    terminal: true,
    startsOver: true,
    optional: false,
    panel: false,
    steps: NAVIGATION,
    wrong: [],
  },
];
const lessonOf = (run: string) => LESSONS.find((l) => l.id === run.replace(/-\d+$/, ''));
const lessonSteps = new Map<string, number>();
const lessonBest = new Map<string, number>();

function lessonAt(run: string, step: number, miss: string | null): LessonProgress {
  lessonSteps.set(run, step);
  const id = lessonOf(run)?.id ?? '';
  lessonBest.set(id, Math.max(lessonBest.get(id) ?? 0, step));
  return { run, step, miss };
}

function checkLesson(run: string, typed: string): void {
  const at = lessonSteps.get(run) ?? 0;
  const todo = lessonOf(run)?.steps[at]?.todo;
  if (todo?.type === 'look') {
    const { step, miss } = lookAt(run, typed);
    void emit('lesson-progress', { run, step, miss });
    return;
  }
  if (todo?.type !== 'command') return;
  const done = todo.solution === typed;
  const miss = done ? null : 'That printed something else than this step is looking for.';
  void emit('lesson-progress', lessonAt(run, done ? at + 1 : at, miss));
}

/** One step on, unless something is missing. */
function stepDone(run: string, miss: string | null): LessonProgress {
  const at = lessonSteps.get(run) ?? 0;
  return lessonAt(run, miss === null ? at + 1 : at, miss);
}

/** `lesson_look`, and what the core does by itself after the command `typed`. The lines in
 * `lumenMockThere` count as done from the start. */
function lookAt(run: string, typed: string | null = null): LessonProgress {
  const at = lessonSteps.get(run) ?? 0;
  const lesson = course.lessons.find((l) => l.id === lessonOf(run)?.id);
  const todo = lesson?.steps[at]?.todo as LessonTodo | undefined;
  if (todo?.type !== 'look') return { run, step: at, miss: null };
  const there = (window as { lumenMockThere?: string[] }).lumenMockThere ?? [];
  const line = todo.line ?? null;
  const done =
    line === null
      ? mockHolds(
          lesson?.goals[at],
          (store.get('settings') as Partial<Settings> | null)?.ai === true,
        )
      : line === typed || there.some((part) => line.includes(part));
  return done ? stepDone(run, null) : { run, step: at, miss: lesson?.otherwise[at] ?? '' };
}

/** `lesson_next` */
function nextStep(run: string, choice: number | null): LessonProgress {
  const at = lessonSteps.get(run) ?? 0;
  const miss = choice === null ? null : (lessonOf(run)?.wrong[at]?.[choice] ?? null);
  if (miss === null) practiceAt(run, at + 1);
  return stepDone(run, miss);
}

/** `lessons_list`: the last one can't run. */
function mockLessons(): LessonList {
  const info = (id: string, title: string, about: string, steps: number) => ({
    id,
    title,
    about,
    steps,
    minutes: 5,
    course: null as string | null,
    terminal: true,
    optional: false,
    done: 0,
    problem: null as string | null,
    plugin: null,
  });
  return {
    lessons: [
      ...LESSONS.map(({ id, title, about, minutes, course, startsOver, optional, steps }) => ({
        ...info(id, title, about, steps.length),
        minutes,
        course,
        terminal: startsOver,
        optional,
        done: lessonBest.get(id) ?? 0,
      })),
      info('files', 'Working with files', 'Make, copy, rename and delete files.', 8),
      info('pipes', 'Pipes and redirects', 'Join small commands into bigger ones.', 8),
      {
        ...info('permissions', 'Permissions', 'Read who may do what with a file.', 6),
        problem: 'This lesson needs bash, zsh or fish.',
      },
    ],
    xp: [...lessonBest.values()].reduce((sum, n) => sum + n * 10, 0),
    streak: lessonBest.size > 0 ? 1 : 0,
  };
}

/** AI, without a model. Sent and cancelled ids are there for the end-to-end tests. */
const aiSent: number[] = [];
const aiCancelled: number[] = [];
const aiKeys = new Set<AiProvider>();
/** Keys that were sent to a company, for the end-to-end tests. */
const aiAsked: string[] = [];
const MOCK_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-3.8-flash'];

/** A few of the core's rules, enough for the browser tests. */
function mockWhose(text: string): { key: boolean; provider: AiProvider | null } {
  const key = text.trim().split('=').at(-1) ?? '';
  const starts: [string, AiProvider][] = [
    ['sk-ant-', 'claude'],
    ['AQ.', 'google'],
    ['gsk_', 'groq'],
  ];
  const provider = starts.find(([start]) => key.startsWith(start))?.[1] ?? null;
  return { key: key.length >= 16, provider };
}

function mockSaveKey(text: string, named: AiProvider | null): AiKeySaved {
  const provider = mockWhose(text).provider ?? named;
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
  if (!provider) throw { code: 'ai_key', message: 'Choose which company this key is from.' };
  aiAsked.push(provider);
  if (text.includes('wrong')) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
    throw { code: 'ai_key', message: 'They didn’t accept this key, so it wasn’t saved.' };
  }
  aiKeys.add(provider);
  return { provider, models: provider === 'claude' ? [] : MOCK_MODELS };
}
Object.assign(window, {
  lumenMockAi: { sent: aiSent, cancelled: aiCancelled, asked: aiAsked },
});
let mockQuestion: { id: number; question: AiQuestion } | undefined;

function mockPrepare(question: AiQuestion): AiPreview {
  const settings = store.get('settings') as Partial<Settings> | undefined;
  const refuse = (code: string, message: string): never => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
    throw { code, message };
  };
  if (settings?.ai !== true) refuse('ai_off', 'AI help is switched off.');
  const to = settings?.aiProvider ?? 'claude';
  if (to !== 'ollama' && !aiKeys.has(to)) refuse('ai_setup', 'Add your API key first.');
  const id = nextPrompt++;
  mockQuestion = { id, question };
  const place = 'System: macOS\nShell: zsh\nFolder: ~/projects/lumen\n\n';
  const said =
    question.kind === 'command'
      ? `I want a command for this: ${question.wish.trim()}`
      : `This command failed with exit code ${String(question.exit)}. Why, and what should I do?\n\n<command>\n${question.command ?? ''}\n</command>\n\n<output>\n${question.output}\n</output>`;
  const message = said.replace(/(password=)\S+/g, '$1[removed]');
  return {
    id,
    model:
      to === 'claude'
        ? 'Claude Opus 5.6'
        : ((to === 'ollama' ? settings?.ollamaModel : settings?.aiModels?.[to]) ?? ''),
    to,
    instructions: 'You help someone use the terminal. They may be a beginner.',
    message: place + message,
    removed: message === said ? 0 : 1,
  };
}

function mockAnswer(question: AiQuestion): AiAnswer {
  const model = 'Claude Opus 5.6';
  if (question.kind === 'failure') {
    const explanation =
      'Your shell looked for a program called `pyhton` and found none. The letters are swapped: the program is called `python`.';
    return { command: null, explanation, model, dangers: [] };
  }
  const command = question.wish.includes('delete') ? 'rm -rf ~' : 'git commit -m "first"';
  return {
    command,
    explanation: 'This saves what you staged as a new commit called `first`.',
    model,
    dangers: mockDangers.filter((d) => d.match.test(command)).map((d) => d.rule),
  };
}

/** Mock SSH: questions waiting for `ssh_answer`. */
const answers = new Map<number, (answer: { kind: string; value?: string }) => void>();
let nextPrompt = 1;

function askUser(
  pane: number,
  question: Record<string, unknown>,
): Promise<{ kind: string; value?: string }> {
  const id = nextPrompt++;
  return new Promise((resolve) => {
    answers.set(id, resolve);
    void emit('ssh-prompt', { id, pane, question });
  });
}

interface MockHost {
  id: string;
  name: string;
  host: string;
  port: number;
  user?: string;
  auth: { kind: string };
}

/** Plays a connection: trust on first use, a password ("wrong" fails once), then a remote shell. */
async function connectMock(pane: Pane, id: number, h: MockHost): Promise<void> {
  const dim = (t: string) => `\x1b[2m${t}\x1b[0m\r\n`;
  send(pane, dim(`Connecting to ${h.user ?? ''}@${h.host}:${String(h.port)}…`));
  const known = (store.get('knownHosts') ?? {}) as Record<string, string>;
  const key = `${h.host}:${String(h.port)}`;
  const fail = (why: string) => {
    send(pane, `\x1b[31m✖ ${why}\x1b[0m\r\n`);
    void emit('pty-exited', { pane: id, code: 255 });
  };
  if (!(key in known)) {
    const a = await askUser(id, {
      kind: 'trustHost',
      host: h.host,
      port: h.port,
      algorithm: 'ssh-ed25519',
      fingerprint: 'SHA256:7xQm2+Yb9q3VfA1kXzW0p4nLrS8cDuE6tHgJ5iOaBvM',
    });
    if (a.kind !== 'yes') {
      fail('host key not trusted, so not connected');
      return;
    }
    store.set('knownHosts', { ...known, [key]: 'ssh-ed25519 AAAA' });
  }
  if (h.auth.kind === 'password') {
    let retry = false;
    for (;;) {
      const a = await askUser(id, {
        kind: 'password',
        account: `${h.user ?? ''}@${h.host}`,
        retry,
      });
      if (a.kind !== 'secret') {
        fail('cancelled');
        return;
      }
      if (a.value !== 'wrong') break;
      retry = true;
    }
  }
  pane.prompt = `\x1b[32m${h.user ?? 'me'}@${h.name}\x1b[0m:\x1b[34m~\x1b[0m$ `;
  send(
    pane,
    `Welcome to Ubuntu 26.04 LTS (GNU/Linux 6.14 x86_64)\r\n\r\n${dim('Last login: Mon Dec 21 09:12:44 2026 from 10.0.0.12')}${pane.prompt}`,
  );
}

const ABOUT: Record<string, string> = {
  git: 'Distributed version control system. Some subcommands such as `commit`, `add` and `push` have their own usage documentation.',
  commit: 'Commit files to the repository.',
  status:
    'Show the changes to files in a Git repository. List changed, added, and deleted files compared to the currently checked-out commit.',
  log: 'Show a history of commits.',
  rm: 'Remove files or directories.',
  '-a': 'Stage all modified and deleted paths.',
  '-m': 'Use the given message as the commit message.',
  ls: 'List directory contents.',
  '-la':
    '`-l`: List files in the long format\n`-a`: Include directory entries whose names begin with a dot',
};

/** `command_explain` for a few words, one part per word. */
function mockExplain(command: string): CommandExplanation {
  const words = [...command.matchAll(/"[^"]*"?|\S+/g)];
  return {
    parts: words.map((m, i) => {
      const about = ABOUT[m[0]];
      const flag = m[0].startsWith('-');
      return {
        start: m.index,
        end: m.index + m[0].length,
        kind: i === 0 ? 'program' : flag ? 'flag' : about ? 'subcommand' : 'argument',
        title: m[0] === '-m' ? '-m, --message' : m[0],
        about:
          about ?? (flag ? 'Lumen doesn’t know this option of `git`.' : 'The text given to it.'),
        known: about !== undefined || !flag,
      };
    }),
    page: 'git commit',
    examples: [
      {
        about: 'Commit staged files to the repository with a message',
        command: 'git commit -m "{{message}}"',
      },
      {
        about: 'Commit staged files with a message read from a file',
        command: 'git commit -F {{path/to/commit_message_file}}',
      },
    ],
  };
}

const text = (choices: string[] = []) => ({
  required: true,
  files: false,
  folders: false,
  choices,
});

/** `builder_form` for `git` and `git commit`. */
function mockForm(command: string): BuilderForm | null {
  const [program, sub] = command.trim().split(/\s+/);
  if (program !== 'git') return null;
  const base = { prefix: '', whole: true, chosen: [], arguments: [] };
  if (sub !== 'commit') {
    const about = ['commit', 'Commit files to the repository', 'push', 'Send commits to a remote'];
    return {
      ...base,
      words: ['git'],
      subcommands: [0, 2].map((i) => ({
        names: [about[i] ?? ''],
        about: about[i + 1] ?? '',
        value: null,
      })),
      flags: [{ names: ['--version'], about: 'Output version', value: null }],
      argument: null,
    };
  }
  return {
    ...base,
    words: ['git', 'commit'],
    subcommands: [],
    flags: [
      {
        names: ['-m', '--message'],
        about: 'Use the given message as the commit message',
        value: text(),
      },
      { names: ['-a', '--all'], about: 'Stage all modified and deleted paths', value: null },
      { names: ['--amend'], about: 'Replace the tip of the current branch', value: null },
      {
        names: ['--cleanup'],
        about: 'How the commit message is cleaned up',
        value: text(['strip', 'whitespace', 'verbatim']),
      },
      { names: ['-n', '--no-verify'], about: 'Skip the commit hooks', value: null },
    ],
    argument: { required: false, files: true, folders: false, choices: [] },
    chosen: command.includes(' -a') ? [{ name: '-a', value: '' }] : [],
  };
}

interface MockLine {
  words: string[];
  chosen: BuilderChosen[];
  arguments: string[];
}

/** `builder_line`, quoted for looks only. */
const mockLine = (l: MockLine): string => {
  const quoted = (word: string) => word.replace(/[^\w./-]/g, '\\$&');
  return [
    ...l.words,
    ...l.chosen.flatMap((c) => (c.value ? [c.name, quoted(c.value)] : [c.name])),
    ...l.arguments.filter(Boolean).map(quoted),
  ].join(' ');
};

/** Two rules of `data/danger-rules.yaml`, matched roughly. */
const mockDangers = [
  {
    match: /\bcurl\b.*\|\s*(ba)?sh\b/,
    rule: {
      id: 'run-download',
      severe: false,
      title: 'This runs a script from the internet without showing it to you',
      why: 'Whoever controls that address decides what runs on your computer, with all your rights. Many installers work this way, so ask yourself whether you trust this one.',
      instead: 'Download it to a file first, read it, then run it.',
      powershell: false,
    },
  },
  {
    match: /\brm -rf (~|\/)(\s|$)/,
    rule: {
      id: 'delete-home',
      severe: true,
      title: 'This deletes your home folder',
      why: 'Your documents, photos, settings and keys are all in there. They are removed at once, not put in the trash.',
      instead: 'Name the folder inside your home folder that you want to delete.',
      powershell: false,
    },
  },
  {
    match: /\bgit reset --hard\b/,
    rule: {
      id: 'git-reset-hard',
      severe: false,
      title: 'This throws away your uncommitted changes',
      why: 'Git keeps commits, but changes you haven’t committed can’t be brought back.',
      instead: '`git stash` puts them aside, so you can get them back.',
      powershell: false,
    },
  },
];

export function installMockCore(): void {
  /** A tiny line editor standing in for the shell: echoes, backspace, Enter runs. */
  const type = (id: number, raw: unknown) => {
    const pane = panes.get(id);
    const input = raw as { kind: string; data: unknown };
    if (!pane || input.kind !== 'text' || typeof input.data !== 'string') return;
    // Bracketed pastes keep their line breaks, as real shells do.
    // eslint-disable-next-line no-control-regex
    const text = input.data.replace(/\x1b\[200~([^]*?)\x1b\[201~/g, (_, pasted: string) =>
      pasted.replaceAll('\r', '\n'),
    );
    for (const ch of text) {
      if (ch === '\x03') {
        pane.line = '';
        marked(pane, ['^C\r\n', ...promptMarks(pane)]);
      } else if (ch === '\f') {
        marked(pane, [
          '\x1b[2J\x1b[H',
          { kind: 'promptStart' },
          gap(pane),
          pane.prompt ?? PROMPT,
          { kind: 'inputStart' },
          pane.line,
        ]);
      } else if (ch === '\n') {
        pane.line += ch;
        send(pane, '\r\n');
      } else if (ch === '\r') {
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
      if (isPractice(a.session)) return mockPractice(cmd, a);
      if (cmd.startsWith('agent_') && cmd !== 'agent_practice') {
        const settings = store.get('settings') as Partial<Settings> | null;
        return mockAgent(cmd, a, settings?.ai === true);
      }
      if (cmd.startsWith('git_')) return mockGit(cmd, a);
      if (cmd.startsWith('plugin')) return mockPlugins(cmd, a);
      if (cmd.startsWith('docker_') || cmd === 'scripts_list') return mockTools(cmd, a);
      switch (cmd) {
        case 'app_version':
          return { version: '0.1.0-mock', ipcSchema: IPC_SCHEMA };
        case 'about':
          return { version: '0.1.0-mock', system: 'mock (none)', notes: 2, updates: true };
        case 'update_check':
          return JSON.parse(localStorage.getItem('lumen-mock:update') ?? 'null') as unknown;
        case 'update_install':
          throw new Error('The update wasn’t installed: wrong signature');
        case 'error_notes_open':
        case 'window_error':
        case 'app_restart':
          return null;
        case 'pty_spawn': {
          const request = a.request as { output: string };
          const channel = Number(request.output.split(':')[1]);
          const id = nextId++;
          const pane: Pane = { channel, index: 0, line: '', log: '' };
          const lesson = (a.request as { profile?: string | null }).profile;
          if (lesson?.startsWith('lesson:')) pane.lesson = lesson.slice(7);
          panes.set(id, pane);
          setTimeout(() => {
            marked(pane, [
              // Left out in the README's pictures, which say themselves that the data is made up.
              store.get('banner') === false
                ? ''
                : '\x1b[2mLumen mock core — no real shell\x1b[0m\r\n\r\n',
              ...promptMarks(pane),
            ]);
          }, 30);
          const profile = (a.request as { profile?: string | null }).profile;
          return {
            pane: id,
            shell: profile && !/^(profile-|lesson:)/.test(profile) ? profile : 'zsh',
            integration: true,
          };
        }
        case 'history_search':
          return searchMockHistory(a.request as Parameters<typeof searchMockHistory>[0]);
        case 'computer_facts':
          return {
            user: 'me',
            host: 'studio',
            system: 'macOS 27.0',
            model: 'MacBook Air',
            processor: 'Apple M3',
            memory: 16 * 1024 ** 3,
            upFor: 11160,
          };
        case 'computer_load':
          (window as unknown as { lumenMockLoads: number }).lumenMockLoads = ++loads;
          return {
            processor: 34,
            memoryUsed: 9.8 * 1024 ** 3,
            memory: 16 * 1024 ** 3,
            diskFree: 49e9,
          };
        case 'recent_folders':
          return ['weather-app', 'portfolio-site', 'algorithms-hw'].map((name, i) => ({
            path: `/Users/ada/projects/${name}`,
            usedAt: Date.now() - i * 26 * 3600_000,
            git:
              i === 2
                ? null
                : {
                    name: ['main', 'redesign'][i],
                    detached: false,
                    changes: { files: 3 - 3 * i, ahead: 0, behind: 0 },
                  },
          }));
        case 'palette_rank':
          return mockRank(a.query as string, a.items as string[]);
        case 'command_ended':
          console.info('[mock] notification', a);
          return null;
        case 'workflows_get':
          return mockWorkflows();
        case 'workflow_save': {
          const all = mockWorkflows();
          const id = (a.id as number | null) ?? Math.max(0, ...all.map((w) => w.id)) + 1;
          const saved = { id, workflow: a.workflow as WorkflowDoc };
          store.set('workflows', [...all.filter((w) => w.id !== id), saved]);
          return id;
        }
        case 'workflow_delete':
          return store.set(
            'workflows',
            mockWorkflows().filter((w) => w.id !== a.id),
          );
        case 'workflow_import':
          return IMPORTED;
        case 'workflow_export':
          return `name: ${(a.workflow as WorkflowDoc).name}\n`;
        case 'workflow_fill':
          return mockFill(a.workflow as WorkflowDoc, a.values as Record<string, string>);
        case 'complete_line':
          return mockCompletion(a.before as string, a.asked as boolean);
        case 'ai_prepare':
          return mockPrepare(a.question as AiQuestion);
        case 'ai_send': {
          const id = a.id as number;
          if (mockQuestion?.id !== id) {
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
            throw { code: 'ai_changed', message: 'Look at the text again, then send it.' };
          }
          const { question } = mockQuestion;
          mockQuestion = undefined;
          aiSent.push(id);
          return new Promise((resolve) => {
            setTimeout(() => {
              resolve(mockAnswer(question));
            }, 600);
          });
        }
        case 'ai_cancel':
          aiCancelled.push(a.id as number);
          return null;
        case 'ai_key_status':
          return { saved: aiKeys.has(a.provider as AiProvider), keychain: true };
        case 'ai_key_recognise':
          return mockWhose(a.text as string);
        case 'ai_key_save':
          return mockSaveKey(a.text as string, a.provider as AiProvider | null);
        case 'ai_key_remove':
          aiKeys.delete(a.provider as AiProvider);
          return null;
        case 'ai_models':
          return MOCK_MODELS;
        case 'ai_ollama_models':
          return ['llama3.2:latest', 'qwen3:8b'];
        case 'lessons_list':
          return mockLessons();
        case 'lesson_start': {
          const lesson = LESSONS.find((l) => l.id === a.id) ?? LESSONS.at(-1);
          if (!lesson) return null;
          const { id, title, terminal, panel, steps } = lesson;
          const done = lessonBest.get(id) ?? 0;
          const inside = steps.findIndex((s) => s.panel);
          const over = terminal && inside < 0;
          const fresh = over || a.again === true || done >= steps.length;
          // A real lesson goes back to where the terminal is in the right folder again.
          const step = fresh ? 0 : inside < 0 ? resumeAt(id, done) : Math.min(done, inside - 1);
          const run = `${id}-${String(nextId++)}`;
          lessonSteps.set(run, step);
          return { run, lesson: id, title, terminal, panel, step, steps, words: course.words };
        }
        case 'agent_practice': {
          const run = a.run as string;
          return startPractice(run, lessonSteps.get(run) ?? 0, stepDone);
        }
        case 'lesson_look':
          return lookAt(a.run as string);
        case 'lesson_open':
          return nextStep(a.run as string, null);
        case 'lesson_next':
          return nextStep(a.run as string, a.choice as number | null);
        case 'builder_form':
          return mockForm(a.command as string);
        case 'builder_line':
          return mockLine(a as unknown as MockLine);
        case 'command_explain':
          return mockExplain(a.command as string);
        case 'danger_check':
          return mockDangers.filter((d) => d.match.test(a.command as string)).map((d) => d.rule);
        case 'danger_rules':
          return mockDangers.map((d) => d.rule);
        case 'error_help': {
          const failed = a.failed as { command: string | null; exit: number; output: string };
          const name = /command not found: (\S+)/.exec(failed.output)?.[1];
          if (name === undefined || failed.command === null) return null;
          const known = { pyhton: 'python3', gti: 'git' }[name];
          return {
            title: `“${name}” isn’t a command on this computer`,
            help: 'The name may be misspelled, or the program isn’t installed.',
            fixes:
              known === undefined
                ? []
                : [{ label: null, command: failed.command.replace(name, known) }],
          };
        }
        case 'pane_context':
          return panes.get(a.pane as number)?.prompt === undefined
            ? {
                git: { name: 'main', detached: false, changes: { files: 2, ahead: 1, behind: 0 } },
                node: '24.4.1',
              }
            : { git: null, node: null };
        case 'block_output':
          return history.find((r) => r.id === a.id)?.output ?? null;
        case 'pty_write':
          type(a.pane as number, a.input);
          return null;
        case 'pty_write_many':
          for (const id of a.panes as number[]) type(id, a.input);
          return (a.panes as number[]).length;
        case 'ssh_hosts_get':
          return { hosts: store.get('sshHosts') ?? [], systemSsh: true };
        case 'ssh_hosts_set':
          return store.set('sshHosts', a.hosts);
        case 'ssh_open': {
          const request = a.request as { output: string; hostId: string };
          const host = ((store.get('sshHosts') ?? []) as MockHost[]).find(
            (h) => h.id === request.hostId,
          );
          if (!host) throw new Error('that SSH host no longer exists');
          const id = nextId++;
          const pane: Pane = {
            channel: Number(request.output.split(':')[1]),
            index: 0,
            line: '',
            log: '',
          };
          panes.set(id, pane);
          setTimeout(() => {
            void connectMock(pane, id, host);
          }, 30);
          return { pane: id, shell: 'ssh', integration: false };
        }
        case 'ssh_answer': {
          const resolve = answers.get(a.id as number);
          answers.delete(a.id as number);
          resolve?.(a.answer as { kind: string; value?: string });
          return null;
        }
        case 'ssh_forget_host_key': {
          const key = `${String(a.host)}:${String(a.port)}`;
          const known = (store.get('knownHosts') ?? {}) as Record<string, string>;
          return store.set(
            'knownHosts',
            Object.fromEntries(Object.entries(known).filter(([k]) => k !== key)),
          );
        }
        case 'ssh_forget_secrets':
          return null;
        case 'pty_ack':
          unacked -= a.bytes as number;
          onAck?.();
          return null;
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
