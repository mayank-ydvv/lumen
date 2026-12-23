/** A Git project for the mock core, with just enough behaviour to try the panel. */
import type {
  ChangedFile,
  ConflictView,
  FileState,
  GitAction,
  GitDiff,
  GitOverview,
} from '../ipc/git';
import type { Chunk } from '../ipc/agent';

const file = (path: string, state: FileState, from: string | null = null): ChangedFile => ({
  path,
  shown: from === null ? path : `${from} → ${path}`,
  from,
  state,
});

const project = {
  branch: 'main',
  branches: ['main', 'topic/part-buttons', 'old-idea'],
  ahead: 2,
  last: 'feat: stage changes part by part',
  staged: [file('crates/git/src/diff.rs', 'new'), file('docs/git.md', 'renamed', 'docs/vcs.md')],
  unstaged: [
    file('ui/src/chrome/TabStrip.tsx', 'changed'),
    file('ui/src/chrome/very/deep/folders/that/go/on/and/on/WindowControls.tsx', 'changed'),
    file('notes/', 'new'),
    file('old.txt', 'deleted'),
  ],
  /** Parts of `TabStrip.tsx` that are staged. */
  parts: new Set<number>(),
  merging: false,
  actions: [] as GitAction[],
};

/** What the tests look at. */
(window as unknown as { lumenMockGit: typeof project }).lumenMockGit = project;

const TABSTRIP = 'ui/src/chrome/TabStrip.tsx';
const PARTS: { old: string; new: string; at: number }[] = [
  {
    at: 12,
    old: '  const [width, setWidth] = useState(0);',
    new: '  const width = useWidth(ref);',
  },
  { at: 48, old: '        onClick={close}', new: '        onClick={() => close(tab.id)}' },
  { at: 90, old: 'const MIN = 80;', new: 'const MIN = 96;' },
];

function diff(path: string, staged: boolean): GitDiff {
  const none = { path, created: false, byPart: false, cut: false, added: 0, removed: 0 };
  if (path.endsWith('/')) {
    const note = 'A new folder. Stage it to see its files one by one.';
    return { diff: { ...none, chunks: [] }, version: '', note };
  }
  if (path !== TABSTRIP) {
    const chunks: Chunk[] = [
      { type: 'part', part: 0, old: 1, new: 1, removed: [], added: ['one line', 'another line'] },
    ];
    return { diff: { ...none, added: 2, chunks }, version: 'v', note: null };
  }
  const shown = PARTS.filter((_, i) => project.parts.has(i) === staged);
  const chunks = shown.flatMap((p, part): Chunk[] => [
    { type: 'skipped', lines: 31 },
    { type: 'same', old: p.at - 1, new: p.at - 1, lines: ['  // around it'] },
    { type: 'part', part, old: p.at, new: p.at, removed: [p.old], added: [p.new] },
    { type: 'same', old: p.at + 1, new: p.at + 1, lines: ['', '  return ('] },
  ]);
  const count = shown.length;
  return {
    diff: { ...none, byPart: count > 1, added: count, removed: count, chunks },
    version: `v${String(count)}`,
    note: null,
  };
}

const CONFLICT: ConflictView = {
  version: 'c1',
  ours: 'HEAD',
  theirs: 'topic/part-buttons',
  parts: 2,
  note: null,
  chunks: [
    { type: 'same', lines: ['export function label(count: number) {'] },
    {
      type: 'part',
      ours: ["  if (count === 0) return 'Nothing staged';"],
      theirs: [
        "  if (count === 0) return 'Nothing to commit';",
        "  if (count === 1) return 'One';",
      ],
    },
    { type: 'same', lines: ['  return String(count);', '}', ''] },
    { type: 'skipped', lines: 24 },
    { type: 'same', lines: ['', '// Used by the panel', ''] },
    { type: 'part', ours: ['export const LIMIT = 100;'], theirs: [] },
  ],
};

function overview(): GitOverview {
  const { branch, ahead, merging, last } = project;
  return {
    root: '/Users/you/projects/lumen',
    name: branch,
    detached: false,
    upstream: branch === 'main' ? 'origin/main' : null,
    ahead: branch === 'main' ? ahead : 0,
    behind: branch === 'main' ? 1 : 0,
    staged: project.staged,
    unstaged: project.unstaged,
    conflicts: merging
      ? [{ path: 'ui/src/git/label.ts', shown: 'ui/src/git/label.ts', ours: true, theirs: true }]
      : [],
    more: 0,
    operation: merging ? 'merge' : null,
    message: merging ? "Merge branch 'topic/part-buttons'" : null,
    last: { message: last, pushed: false },
    commands: merging
      ? { push: null, pull: null, proceed: null, abort: 'git merge --abort' }
      : branch === 'main'
        ? { push: 'git push', pull: 'git pull', proceed: null, abort: null }
        : { push: 'git push -u origin HEAD', pull: null, proceed: null, abort: null },
  };
}

function refuse(message: string): never {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
  throw { code: 'git_refused', message };
}

function move(paths: readonly string[] | null, to: 'staged' | 'unstaged'): void {
  const from = to === 'staged' ? 'unstaged' : 'staged';
  const moves = (f: ChangedFile): boolean => paths === null || paths.includes(f.path);
  const kept = project[to].filter((f) => !project[from].some((g) => moves(g) && g.path === f.path));
  project[to] = [...kept, ...project[from].filter(moves)];
  project[from] = project[from].filter((f) => !moves(f));
  if (paths === null || paths.includes(TABSTRIP)) {
    project.parts = new Set(to === 'staged' ? PARTS.keys() : []);
  }
}

function act(action: GitAction): string {
  project.actions.push(action);
  switch (action.type) {
    case 'stage':
      move(action.paths, 'staged');
      return '';
    case 'stageAll':
      move(null, 'staged');
      return '';
    case 'unstage':
      move(action.paths, 'unstaged');
      return '';
    case 'unstageAll':
      move(null, 'unstaged');
      return '';
    case 'stageParts':
    case 'unstageParts': {
      const staged = action.type === 'unstageParts';
      const shown = [...PARTS.keys()].filter((i) => project.parts.has(i) === staged);
      for (const part of action.parts) {
        const at = shown[part] ?? -1;
        if (staged) project.parts.delete(at);
        else project.parts.add(at);
      }
      const here = (list: ChangedFile[], wanted: boolean): ChangedFile[] => [
        ...list.filter((f) => f.path !== TABSTRIP),
        ...(wanted ? [file(TABSTRIP, 'changed')] : []),
      ];
      project.staged = here(project.staged, project.parts.size > 0);
      project.unstaged = here(project.unstaged, project.parts.size < PARTS.length);
      return '';
    }
    case 'commit':
      if (action.message.includes('hook')) refuse('lint: 2 problems in crates/git/src/diff.rs\n');
      project.staged = [];
      project.merging = false;
      project.last = action.message;
      project.ahead += action.amend ? 0 : 1;
      return `[${project.branch} 4f1c2ab] ${action.message.split('\n')[0] ?? ''}\n 2 files changed`;
    case 'switch':
      if (action.branch === 'old-idea') {
        refuse(
          'error: Your local changes to the following files would be overwritten by checkout:\n\tui/src/chrome/TabStrip.tsx\nPlease commit your changes or stash them before you switch branches.\nAborting',
        );
      }
      project.branch = action.branch;
      return '';
    case 'createBranch':
      project.branches.push(action.name);
      project.branch = action.name;
      return '';
    case 'resolve':
    case 'takeSide':
      project.merging = false;
      return '';
  }
}

export function mockGit(cmd: string, args: Record<string, unknown>): unknown {
  // `localStorage` picks the project, before the page loads.
  const kind = localStorage.getItem('lumen-mock:gitProject');
  if (kind === 'none') {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
    throw { code: 'git_none', message: 'This folder isn’t in a Git project.' };
  }
  if (kind === 'merge') {
    localStorage.removeItem('lumen-mock:gitProject');
    project.merging = true;
  }
  switch (cmd) {
    case 'git_overview':
      return overview();
    case 'git_diff':
      return diff(args.path as string, args.staged as boolean);
    case 'git_conflict':
      return CONFLICT;
    case 'git_branches':
      return [
        ...project.branches.map((name) => ({
          name,
          shown: name,
          current: name === project.branch,
          remote: false,
        })),
        { name: 'release', shown: 'release', current: false, remote: true },
      ];
    default:
      return act(args.action as GitAction);
  }
}
