import { Check, CircleHelp, ClipboardList, Copy, ListPlus, Play, Share2 } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { BlockChrome as Chrome, BlockView } from './blockView';
import { formatDuration } from './blockText';
import { newWorkflow, useWorkflows } from '../store/workflows';

/** The hover toolbar and the running command's sticky header, over one terminal pane. */
export function BlockChrome({
  view,
  onExplain,
}: {
  view: BlockView;
  /** Explains a command; missing where Lumen doesn't know the commands (SSH). */
  onExplain?: ((command: string) => void) | undefined;
}) {
  const chrome = useSyncExternalStore(view.subscribe, view.snapshot);
  return (
    <>
      {chrome.sticky && <StickyHeader view={view} sticky={chrome.sticky} onExplain={onExplain} />}
      {chrome.hover && (
        <Toolbar
          key={chrome.hover.id}
          view={view}
          hover={chrome.hover}
          onExplain={onExplain}
          // Below the sticky header when both are showing.
          minTop={chrome.sticky ? STICKY_HEIGHT : 0}
        />
      )}
    </>
  );
}

const copy = (text: string) => navigator.clipboard.writeText(text);

/** Height of the sticky header (`py-1` around a 12px line). */
const STICKY_HEIGHT = 28;

function Toolbar({
  view,
  hover,
  minTop,
  onExplain,
}: {
  view: BlockView;
  onExplain?: ((command: string) => void) | undefined;
  hover: NonNullable<Chrome['hover']>;
  minTop: number;
}) {
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (done === null) return;
    const timer = setTimeout(() => {
      setDone(null);
    }, 1200);
    return () => {
      clearTimeout(timer);
    };
  }, [done]);

  const act = (name: string, text: (v: BlockView) => string | null | undefined) => () => {
    const value = text(view);
    if (value === null || value === undefined) return;
    void copy(value).then(() => {
      setDone(name);
    });
  };
  const block = () => view.block(hover.id);
  const rerunWhy = hover.truncated
    ? 'The command was too long to keep whole'
    : !hover.hasCommand
      ? 'The shell did not say what ran'
      : 'Available at an empty prompt';

  return (
    <div
      role="toolbar"
      aria-label="Command block"
      // Clicks here keep the keyboard in the terminal.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      style={{ top: Math.max(minTop, hover.top) + 2 }}
      className="absolute right-5 z-10 flex items-center gap-0.5 rounded-control border border-line-strong bg-raised/95 p-0.5 font-ui text-[11px] shadow-lg backdrop-blur-sm animate-[pop-in_120ms_var(--ease-snappy)]"
    >
      <Status hover={hover} />
      {onExplain && (
        <IconButton
          label="Explain"
          disabled={!hover.hasCommand || hover.truncated}
          onClick={() => {
            const command = block()?.command;
            if (command) onExplain(command);
          }}
        >
          <CircleHelp size={13} aria-hidden />
        </IconButton>
      )}
      <IconButton
        label="Copy command"
        disabled={!hover.hasCommand}
        done={done === 'command'}
        onClick={act('command', () => block()?.command)}
      >
        <Copy size={13} aria-hidden />
      </IconButton>
      <IconButton
        label="Copy output"
        done={done === 'output'}
        onClick={act('output', (v) => {
          const b = block();
          return b && v.outputText(b);
        })}
      >
        <ClipboardList size={13} aria-hidden />
      </IconButton>
      <IconButton
        label="Re-run"
        disabled={!hover.canRerun}
        title={hover.canRerun ? 'Re-run' : `Re-run — ${rerunWhy}`}
        onClick={() => {
          view.rerun(hover.id);
        }}
      >
        <Play size={13} aria-hidden />
      </IconButton>
      <IconButton
        label="Copy as Markdown"
        done={done === 'share'}
        onClick={act('share', (v) => {
          const b = block();
          return b && v.shareText(b);
        })}
      >
        <Share2 size={13} aria-hidden />
      </IconButton>
      <IconButton
        label="Save as workflow"
        disabled={!hover.hasCommand || hover.truncated}
        onClick={() => {
          const command = block()?.command;
          if (command) useWorkflows.getState().show(newWorkflow(command));
        }}
      >
        <ListPlus size={13} aria-hidden />
      </IconButton>
    </div>
  );
}

function Status({ hover }: { hover: NonNullable<Chrome['hover']> }) {
  if (hover.state === 'running') return <span className="px-1.5 text-accent">running</span>;
  const time = hover.duration === null ? '' : formatDuration(hover.duration);
  if (hover.state === 'failed') {
    return (
      <span className="flex items-center gap-1.5 px-1.5">
        <span className="rounded-full bg-danger/15 px-1.5 font-medium text-danger">
          exit {String(hover.exit)}
        </span>
        <span className="text-fg-faint">{time}</span>
      </span>
    );
  }
  return <span className="px-1.5 text-fg-faint">{time}</span>;
}

function IconButton(props: {
  label: string;
  title?: string;
  disabled?: boolean;
  done?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.done === true ? 'Copied' : (props.title ?? props.label)}
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex size-6 items-center justify-center rounded-[5px] text-fg-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-auto disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none"
    >
      {props.done === true ? (
        <Check size={13} className="text-accent" aria-hidden />
      ) : (
        props.children
      )}
    </button>
  );
}

function StickyHeader({
  view,
  sticky,
  onExplain,
}: {
  view: BlockView;
  onExplain?: ((command: string) => void) | undefined;
  sticky: NonNullable<Chrome['sticky']>;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const { command } = sticky;
  return (
    <div
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      style={{ height: STICKY_HEIGHT }}
      className="absolute inset-x-0 top-0 z-10 flex items-center gap-2 border-b border-line bg-raised/90 pr-3 font-ui text-ui shadow-md backdrop-blur-sm"
    >
      <button
        type="button"
        onClick={() => {
          view.scrollTo(sticky.id);
        }}
        title="Scroll to where this command started"
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3 text-left focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none"
      >
        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg">
          {command ?? 'Running command'}
        </span>
      </button>
      {onExplain && command !== null && (
        <IconButton
          label="Explain"
          onClick={() => {
            onExplain(command);
          }}
        >
          <CircleHelp size={13} aria-hidden />
        </IconButton>
      )}
      <span className="shrink-0 text-[11px] text-fg-faint tabular-nums">
        {formatDuration(Math.max(0, now - sticky.startedAt))}
      </span>
    </div>
  );
}
