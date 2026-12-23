import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GitBranch,
  Minus,
  Plus,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { TextButton } from '../claude/parts';
import type { ChangedFile, GitAction, GitOverview } from '../ipc/git';
import { runInPane, typeInPane } from '../tools/pane';
import { Button } from '../workflows/ui';
import { CommitBox } from './CommitBox';
import { StateMark, type PageProps } from './parts';
import { useGit } from './store';

const OPERATIONS: Record<NonNullable<GitOverview['operation']>, { name: string; next: string }> = {
  merge: { name: 'A merge isn’t finished', next: 'then commit' },
  rebase: { name: 'A rebase isn’t finished', next: 'then continue' },
  cherryPick: { name: 'Copying a commit isn’t finished', next: 'then continue' },
  revert: { name: 'Taking back a commit isn’t finished', next: 'then continue' },
};

export function FileLists({ overview }: PageProps) {
  const { show, act, busy } = useGit();
  const { staged, unstaged, conflicts } = overview;
  const clean = staged.length + unstaged.length + conflicts.length === 0;
  return (
    <>
      <BranchRow overview={overview} />
      {overview.operation && <Unfinished overview={overview} />}
      <div className="min-h-0 flex-1 overflow-y-auto py-1" aria-busy={busy}>
        {clean && (
          <p className="px-4 py-3 text-fg-muted">
            Nothing changed since the last commit. Files you change will show up here.
          </p>
        )}
        {conflicts.length > 0 && (
          <Group title="Conflicts" hint="Both sides changed these files" count={conflicts.length}>
            {conflicts.map((c) => (
              <Row
                key={c.path}
                name={c.shown}
                mark={<TriangleAlert size={12} aria-hidden className="shrink-0 text-danger" />}
                onOpen={() => {
                  show({ page: 'conflict', path: c.path });
                }}
              />
            ))}
          </Group>
        )}
        {staged.length > 0 && (
          <Group
            title="Staged"
            hint="Goes into the next commit"
            count={staged.length}
            all={{ label: 'Unstage all', action: { type: 'unstageAll' } }}
          >
            {staged.map((f) => (
              <FileRow key={f.path} file={f} staged />
            ))}
          </Group>
        )}
        {unstaged.length > 0 && (
          <Group
            title="Changes"
            hint="Not in the next commit yet"
            count={unstaged.length}
            // With conflicts it would also mark those as resolved.
            {...(conflicts.length === 0
              ? { all: { label: 'Stage all', action: { type: 'stageAll' } } }
              : {})}
          >
            {unstaged.map((f) => (
              <FileRow key={f.path} file={f} staged={false} />
            ))}
          </Group>
        )}
        {overview.more > 0 && (
          <p className="px-4 py-2 text-fg-muted">
            {overview.more} more files aren’t shown. “Stage all” includes them.
          </p>
        )}
      </div>
      <CommitBox overview={overview} act={act} />
    </>
  );
}

function BranchRow({ overview }: { overview: GitOverview }) {
  const { show, setError } = useGit();
  const { ahead, behind, commands } = overview;
  const run = (command: string | null, label: string, count: number, icon: ReactNode) =>
    command !== null && (
      <button
        type="button"
        title={`Runs ${command} in the terminal`}
        onClick={() => {
          setError(runInPane(command));
        }}
        className="flex shrink-0 items-center gap-1 rounded-control border border-line px-2 py-1 text-fg-muted transition-colors outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow"
      >
        {icon}
        {label}
        {count > 0 && <span className="text-accent tabular-nums">{count}</span>}
      </button>
    );
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-3 py-2">
      <button
        type="button"
        aria-label={`${overview.detached ? 'At commit' : 'Branch'} ${overview.name}. Switch branches`}
        onClick={() => {
          show({ page: 'branches' });
        }}
        className="flex min-w-0 items-center gap-1.5 rounded-control px-1.5 py-1 font-medium transition-colors outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
      >
        <GitBranch size={13} aria-hidden className="shrink-0 text-fg-faint" />
        <span className="truncate">{overview.name}</span>
        <ChevronDown size={12} aria-hidden className="shrink-0 text-fg-faint" />
      </button>
      {overview.detached && <span className="text-fg-muted">on no branch</span>}
      <span className="flex-1" />
      {run(commands.pull, 'Pull', behind, <ArrowDown size={12} aria-hidden />)}
      {run(commands.push, 'Push', ahead, <ArrowUp size={12} aria-hidden />)}
    </div>
  );
}

function Unfinished({ overview }: { overview: GitOverview }) {
  const { setError } = useGit();
  const { operation, conflicts, commands } = overview;
  if (!operation) return null;
  const { name, next } = OPERATIONS[operation];
  const { proceed, abort } = commands;
  return (
    <div role="status" className="shrink-0 border-b border-line bg-warn-soft px-4 py-2.5">
      <p>
        <span className="font-medium">{name}.</span>{' '}
        <span className="text-fg-muted">
          {conflicts.length > 0 ? `Resolve the conflicts below, ${next}.` : `Now ${next.slice(5)}.`}
        </span>
      </p>
      {/* The usual border can't be seen on this colour. */}
      <div className="mt-2 flex flex-wrap gap-2 [&>button]:border-fg-faint">
        {proceed !== null && (
          <Button
            primary
            disabled={conflicts.length > 0}
            onClick={() => {
              setError(runInPane(proceed));
            }}
          >
            Continue
          </Button>
        )}
        {abort !== null && (
          // Typed only: it throws away what was resolved so far.
          <Button
            onClick={() => {
              setError(typeInPane(abort));
            }}
          >
            Type {abort}
          </Button>
        )}
      </div>
    </div>
  );
}

function Group(props: {
  title: string;
  hint: string;
  count: number;
  all?: { label: string; action: GitAction };
  children: ReactNode;
}) {
  const { act } = useGit();
  const { all } = props;
  return (
    <section aria-label={props.title} className="pb-2">
      <div className="flex items-baseline gap-2 px-4 pt-2 pb-1">
        <h3 className="font-semibold">{props.title}</h3>
        <span className="text-fg-muted tabular-nums">{props.count}</span>
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-fg-muted">{props.hint}</span>
        {all && (
          <TextButton onClick={() => void act(all.action)}>
            <span className="text-[11.5px]">{all.label}</span>
          </TextButton>
        )}
      </div>
      <ul>{props.children}</ul>
    </section>
  );
}

function FileRow({ file, staged }: { file: ChangedFile; staged: boolean }) {
  const { show, act, busy } = useGit();
  const label = `${staged ? 'Unstage' : 'Stage'} ${file.shown}`;
  return (
    <Row
      name={file.shown}
      mark={<StateMark state={file.state} />}
      onOpen={() => {
        show({ page: 'diff', path: file.path, staged });
      }}
    >
      <button
        type="button"
        aria-label={label}
        title={staged ? 'Unstage' : 'Stage'}
        disabled={busy}
        onClick={() => {
          const paths = file.from === null ? [file.path] : [file.path, file.from];
          void act({ type: staged ? 'unstage' : 'stage', paths });
        }}
        className="grid size-6 shrink-0 place-items-center rounded-control text-fg-muted outline-none hover:bg-line hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow disabled:opacity-40"
      >
        {staged ? <Minus size={13} aria-hidden /> : <Plus size={13} aria-hidden />}
      </button>
    </Row>
  );
}

function Row(props: { name: string; mark: ReactNode; onOpen: () => void; children?: ReactNode }) {
  const { name } = props;
  // The file's own name first; a folder keeps its slash.
  const cut = name.includes(' → ') ? 0 : name.lastIndexOf('/', name.length - 2) + 1;
  return (
    <li className="mx-1.5 flex items-center rounded-control pr-1 hover:bg-hover">
      <button
        type="button"
        title={name}
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-control px-2.5 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent-glow"
      >
        {props.mark}
        <span className="min-w-0 truncate">
          {name.slice(cut)}
          {cut > 0 && <span className="ml-2 text-fg-muted">{name.slice(0, cut - 1)}</span>}
        </span>
      </button>
      {props.children}
    </li>
  );
}
