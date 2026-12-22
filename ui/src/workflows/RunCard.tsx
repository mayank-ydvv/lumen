import { Check, Pause, Play, RotateCw, Square, TriangleAlert, X } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { useWorkflows } from '../store/workflows';
import { openSessions } from '../terminal/registry';
import type { WorkflowRun } from './run';

/** Progress of the workflow running in a pane, over its top right corner. */
export function RunCard({ paneId }: { paneId: string }) {
  const run = useWorkflows((s) => s.runs[paneId]);
  return run ? <Card key={paneId} paneId={paneId} run={run} /> : null;
}

const ICONS = {
  running: <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden />,
  paused: <Pause size={13} className="text-warn" aria-hidden />,
  failed: <TriangleAlert size={13} className="text-danger" aria-hidden />,
  done: <Check size={13} className="text-accent" aria-hidden />,
};

function Card({ paneId, run }: { paneId: string; run: WorkflowRun }) {
  const { step, state, note } = useSyncExternalStore(run.subscribe, run.snapshot);
  const total = run.commands.length;
  const back = () => openSessions.get(paneId)?.focus();
  const close = () => {
    const session = openSessions.get(paneId);
    if (session) session.watcher = undefined;
    useWorkflows.getState().closeRun(paneId);
    back();
  };
  const resume = () => {
    run.resume();
    back();
  };
  return (
    <section
      aria-label={`Workflow ${run.name}`}
      // Clicks here keep the keyboard in the terminal.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      className="absolute top-9 right-5 z-[12] w-72 rounded-panel border border-line-strong bg-raised/95 py-2 pr-2 pl-3 font-ui text-ui shadow-xl backdrop-blur-sm animate-[pop-in_160ms_var(--ease-snappy)]"
    >
      <div className="flex items-center gap-2">
        <span className="flex w-3.5 shrink-0 justify-center">{ICONS[state]}</span>
        <span className="min-w-0 flex-1 truncate font-medium text-fg">{run.name}</span>
        <span className="shrink-0 text-[11px] text-fg-muted tabular-nums">
          {state === 'done' ? 'Done' : `Step ${String(step + 1)} of ${String(total)}`}
        </span>
        {(state === 'done' || state === 'failed') && (
          <button
            type="button"
            aria-label="Dismiss"
            onClick={close}
            className="rounded-control p-1 text-fg-faint transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none"
          >
            <X size={13} aria-hidden />
          </button>
        )}
      </div>
      <div className="mt-2 mr-1 flex gap-1" aria-hidden>
        {run.commands.map((_, i) => (
          <span
            key={i}
            className={`h-1 flex-1 rounded-full ${state === 'done' || i < step ? 'bg-accent' : i > step ? 'bg-line-strong' : state === 'failed' ? 'bg-danger' : state === 'paused' ? 'bg-warn' : 'bg-accent/50'}`}
          />
        ))}
      </div>
      {state !== 'done' && (
        <p className="mt-2 truncate font-mono text-[11.5px] text-fg-muted">{run.commands[step]}</p>
      )}
      <p role="status" className={note === null ? 'sr-only' : 'mt-1 text-[12px] text-fg'}>
        {note ?? (state === 'done' ? 'Workflow done' : `Running step ${String(step + 1)}`)}
      </p>
      {state !== 'done' && (
        <div className="mt-2 mr-1 flex justify-end gap-1.5">
          {state === 'paused' && (
            <CardButton primary onClick={resume}>
              <Play size={12} aria-hidden /> Continue
            </CardButton>
          )}
          {state === 'failed' ? (
            <CardButton primary onClick={resume}>
              <RotateCw size={12} aria-hidden /> Try again
            </CardButton>
          ) : (
            <CardButton onClick={close}>
              <Square size={11} aria-hidden /> Stop
            </CardButton>
          )}
        </div>
      )}
    </section>
  );
}

function CardButton(props: { primary?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`flex items-center gap-1.5 rounded-control px-2.5 py-1 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:outline-none ${props.primary === true ? 'bg-accent text-canvas hover:opacity-90' : 'border border-line text-fg-muted hover:bg-hover hover:text-fg'}`}
    >
      {props.children}
    </button>
  );
}
