import {
  ArrowDown,
  ArrowUp,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  Server,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useGitChanges } from './gitChanges';
import type { BlockView, PaneStatus } from '../blocks/blockView';
import { shortFolder } from '../history/rows';
import { paneContext, type PaneContext } from '../ipc/context';
import { sshHostId } from '../ssh/hosts';
import { askForCommand } from '../learn/ask';
import { useCursorPart } from '../learn/explain';
import { folderText, useComputer, whereText } from '../page/computer';
import { gitText } from '../page/start';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { hostName } from '../store/sshHosts';
import { openSessions } from '../terminal/registry';

const EMPTY: PaneContext = { git: null, node: null };
/** A prompt prints several marks at once (folder, venv, prompt): look once after them. */
const SETTLE_MS = 30;

/** One slim row under a pane: folder, git branch, Python and Node versions, last exit code.
 * Its height never changes, so nothing a command does resizes the terminal. */
export function ContextBar({ paneId, view }: { paneId: string; view: BlockView | undefined }) {
  const host = sshHostId(useTabs((s) => s.panes[paneId]?.profile));
  return (
    <div
      role="group"
      aria-label="Pane context"
      className="flex h-6 shrink-0 items-center gap-3.5 overflow-hidden border-t border-line px-3 text-[11px] whitespace-nowrap text-fg-muted select-none"
    >
      {host !== undefined && (
        <Part icon={<Server size={11} />} title="SSH server">
          {hostName(host) ?? 'SSH'}
        </Part>
      )}
      {view && <Status paneId={paneId} view={view} remote={host !== undefined} />}
    </div>
  );
}

/** The same facts below the input line of the notebook page. */
export function PageContext(props: {
  paneId: string;
  view: BlockView;
  hint: boolean;
  /** Words only, for the minimal look. */
  plain: boolean;
}) {
  const { paneId, view, hint } = props;
  const status = useSyncExternalStore(view.subscribe, view.status);
  const context = useContext(paneId, status.cwd, status.prompts, false);
  const ai = useSettings((s) => s.settings.ai);
  if (props.plain) return <PlainContext {...{ paneId, status, context, ai }} />;
  return (
    <div
      role="group"
      aria-label="Pane context"
      className="flex items-center gap-4 overflow-hidden whitespace-nowrap text-fg-muted select-none"
    >
      <Folders status={status} />
      {context.git && <Git git={context.git} words />}
      <Versions venv={status.venv} node={context.node} />
      {hint && !status.running && <Hint paneId={paneId} />}
      {ai && <AskButton paneId={paneId} />}
    </div>
  );
}

function AskButton({ paneId }: { paneId: string }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={() => {
        const pane = openSessions.get(paneId)?.ptyPane;
        if (pane !== undefined) askForCommand(pane);
      }}
      className="ml-auto flex shrink-0 items-center gap-1.5 rounded-[4px] outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
    >
      <Sparkles size={12} aria-hidden className="text-accent" /> Say what you want to do
    </button>
  );
}

/** `ada@studio › ~/projects/weather › main, 2 changes › node 24`, above the input line. */
function PlainContext(props: {
  paneId: string;
  status: PaneStatus;
  context: PaneContext;
  ai: boolean;
}) {
  const { paneId, status, context, ai } = props;
  const { git, node } = context;
  const { facts } = useComputer();
  const where = whereText(facts);
  return (
    <div
      role="group"
      aria-label="Pane context"
      className="flex items-center gap-6 overflow-hidden whitespace-nowrap text-fg-muted select-none"
    >
      <span className="lumen-trail flex min-w-0 items-center">
        {where !== null && <span className="shrink-0">{where}</span>}
        {status.cwd !== null && (
          <span title={status.cwd} className="min-w-0 truncate">
            {folderText(status.cwd, facts?.user ?? null)}
          </span>
        )}
        {git && (
          <button
            type="button"
            title="Opens the Git panel"
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => {
              useUi.getState().showTool('git');
            }}
            className="max-w-[36ch] shrink-0 truncate rounded-[4px] outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
          >
            {gitText(git)}
          </button>
        )}
        {status.venv !== null && <span className="shrink-0">py {lastPart(status.venv)}</span>}
        {node !== null && <span className="shrink-0">node {node}</span>}
      </span>
      {!status.running && <Hint paneId={paneId} />}
      {ai && <AskButton paneId={paneId} />}
    </div>
  );
}

function Folders({ status }: { status: PaneStatus }) {
  if (status.cwd === null) return null;
  return (
    <Part icon={<Folder size={12} />} title={status.cwd} shrink>
      {shortFolder(status.cwd)}
    </Part>
  );
}

function Versions({ venv, node }: { venv: string | null; node: string | null }) {
  return (
    <>
      {venv !== null && (
        <Part title={`Python environment: ${venv}`}>
          <span className="text-fg-faint">py</span> {lastPart(venv)}
        </Part>
      )}
      {node !== null && (
        <Part title={`Node.js ${node}`}>
          <span className="text-fg-faint">node</span> {node}
        </Part>
      )}
    </>
  );
}

function Status({ paneId, view, remote }: { paneId: string; view: BlockView; remote: boolean }) {
  const status = useSyncExternalStore(view.subscribe, view.status);
  const context = useContext(paneId, status.cwd, status.prompts, remote);
  const failed = status.exit !== null && status.exit !== 0;
  return (
    <>
      {!remote && <Folders status={status} />}
      {context.git && <Git git={context.git} />}
      <Versions venv={remote ? null : status.venv} node={context.node} />
      <span className="ml-auto" />
      {!remote && !status.running && <Hint paneId={paneId} />}
      {status.running ? (
        <span className="text-accent">running</span>
      ) : (
        status.exit !== null && (
          <span
            title="Exit code of the last command"
            className={`tabular-nums ${failed ? 'text-danger' : 'text-fg-faint'}`}
          >
            exit {status.exit}
          </span>
        )
      )}
    </>
  );
}

/** For beginners: what the part of the command at the cursor does. */
function Hint({ paneId }: { paneId: string }) {
  const beginner = useSettings((s) => s.settings.skill === 'beginner');
  const part = useCursorPart((s) => s.parts[paneId]);
  if (!beginner) return null;
  const about = part?.about.replaceAll('`', '').replaceAll('\n', ' · ');
  return (
    <span data-testid="part-hint" title={about} className="min-w-0 flex-[0_50_auto] truncate">
      {part ? (
        <>
          <span className="font-mono text-accent">{part.title}</span> {about}
        </>
      ) : (
        <span className="text-fg-faint">Type a command to see what each part does</span>
      )}
    </span>
  );
}

function Git({ git, words }: { git: NonNullable<PaneContext['git']>; words?: true }) {
  const { changes } = git;
  const title = [
    git.detached ? `At commit ${git.name}, on no branch` : `On branch ${git.name}`,
    ...(changes === null ? ['too many files to count changes quickly'] : []),
    ...(changes && changes.files > 0 ? [`${String(changes.files)} changed`] : []),
    ...(changes && changes.ahead > 0 ? [`${String(changes.ahead)} to push`] : []),
    ...(changes && changes.behind > 0 ? [`${String(changes.behind)} to pull`] : []),
  ].join(' · ');
  return (
    <button
      type="button"
      title={`${title}. Click for the Git panel`}
      // Keeps the keyboard in the terminal.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={() => {
        useUi.getState().showTool('git');
      }}
      className={`flex items-center gap-1.5 rounded-[4px] outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent ${words ? 'shrink-0' : 'min-w-0'}`}
    >
      <span aria-hidden className="shrink-0 text-fg-faint">
        {git.detached ? <GitCommitHorizontal size={11} /> : <GitBranch size={11} />}
      </span>
      <span className={words ? 'max-w-[24ch] truncate' : 'truncate'}>{git.name}</span>
      {changes !== null && changes.files > 0 && (
        <span className={words ? 'tabular-nums' : 'text-warn tabular-nums'}>
          {words ? changesText(changes.files) : `±${String(changes.files)}`}
        </span>
      )}
      {changes !== null && changes.ahead > 0 && (
        <span className="flex items-center tabular-nums">
          <ArrowUp size={10} aria-hidden />
          {changes.ahead}
        </span>
      )}
      {changes !== null && changes.behind > 0 && (
        <span className="flex items-center tabular-nums">
          <ArrowDown size={10} aria-hidden />
          {changes.behind}
        </span>
      )}
    </button>
  );
}

function Part(props: { icon?: ReactNode; title: string; shrink?: boolean; children: ReactNode }) {
  return (
    <span
      title={props.title}
      className={`flex items-center gap-1.5 ${props.shrink === true ? 'min-w-0' : 'shrink-0'}`}
    >
      {props.icon !== undefined && (
        <span aria-hidden className="shrink-0 text-fg-faint">
          {props.icon}
        </span>
      )}
      {props.shrink === true ? <span className="truncate">{props.children}</span> : props.children}
    </span>
  );
}

const changesText = (n: number) => (n === 1 ? '1 change' : `${String(n)} changes`);

const lastPart = (path: string) =>
  path
    .split(/[\\/]/)
    .filter((p) => p !== '')
    .at(-1) ?? path;

/** Git and Node facts, read again at each prompt and when the window comes back to front. */
function useContext(
  paneId: string,
  cwd: string | null,
  prompts: number,
  remote: boolean,
): PaneContext {
  const [found, setFound] = useState<{ cwd: string; context: PaneContext } | null>(null);
  useEffect(() => {
    if (remote || cwd === null) return;
    let stale = false;
    const read = () => {
      const pane = openSessions.get(paneId)?.ptyPane;
      if (pane === undefined) return;
      paneContext(pane)
        .then((context) => {
          if (stale) return;
          setFound({ cwd, context });
          const files = context.git?.changes?.files ?? 0;
          useGitChanges.setState(({ files: old }) => ({ files: { ...old, [paneId]: files } }));
        })
        .catch(() => undefined); // the pane just closed
    };
    const timer = setTimeout(read, SETTLE_MS);
    window.addEventListener('focus', read);
    return () => {
      stale = true;
      clearTimeout(timer);
      window.removeEventListener('focus', read);
    };
  }, [paneId, cwd, prompts, remote]);
  // Never the old folder's branch next to the new folder's name.
  return !remote && found?.cwd === cwd ? found.context : EMPTY;
}
