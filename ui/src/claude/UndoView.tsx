import { ArrowLeft, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import {
  agentCompare,
  agentPoints,
  agentRestore,
  type AgentFileChange,
  type AgentPoint,
} from '../ipc/agent';
import { Button, Problem } from '../workflows/ui';
import { takeFocus } from './focus';
import { TextButton } from './parts';
import type { AgentSession } from './session';
import { useAgent } from './store';

const CHANGES: Record<AgentFileChange['change'], string> = {
  reverted: 'gets its earlier contents back',
  returned: 'comes back',
  removed: 'is removed',
};

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });

/** The undo points of a session, newest first. Going back lists the files before it does
 * anything, and can itself be undone. */
export function UndoView({ session }: { session: AgentSession }) {
  const { point: wanted, showChat } = useAgent();
  const [points, setPoints] = useState<AgentPoint[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(wanted);
  const [files, setFiles] = useState<AgentFileChange[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [restored, setRestored] = useState(0);
  const [busy, setBusy] = useState(false);
  const { id, working } = session;

  // Also when the agent stops, and after going back: there may be more of them then.
  useEffect(() => {
    let gone = false;
    agentPoints(id).then(
      (list) => {
        if (!gone) setPoints(list.reverse());
      },
      (err: unknown) => {
        if (gone) return;
        setPoints([]);
        setProblem(errorMessage(err));
      },
    );
    return () => {
      gone = true;
    };
  }, [id, working, restored]);
  useEffect(() => {
    if (chosen === null || working) return;
    let gone = false;
    agentCompare(id, chosen).then(
      (list) => {
        if (!gone) setFiles(list);
      },
      (err: unknown) => {
        if (!gone) setProblem(errorMessage(err));
      },
    );
    return () => {
      gone = true;
    };
  }, [id, chosen, working]);

  const choose = (number: number | null): void => {
    setChosen(number);
    setFiles(null);
    setProblem(null);
    setDone(false);
  };
  const restore = async (number: number): Promise<void> => {
    setBusy(true);
    try {
      await agentRestore(id, number);
      choose(null);
      setDone(true);
      setRestored((n) => n + 1);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      <button
        type="button"
        onClick={showChat}
        className="-ml-1 flex items-center gap-1 rounded-control px-1 text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
      >
        <ArrowLeft size={14} aria-hidden /> Back to the chat
      </button>
      <h3 className="mt-3 font-semibold">Undo points</h3>
      <p className="mt-1 leading-relaxed text-fg-muted">
        Lumen saves your files before every change the agent makes.
        {session.practice === null && (
          <>
            {' '}
            In a Git project, files that Git ignores (such as{' '}
            <code className="font-mono">.env</code>) are not covered. Elsewhere, only files the
            agent edits are covered, not what a command changes.
          </>
        )}
      </p>
      {session.undoOff !== null && <Problem>{session.undoOff}</Problem>}
      {problem !== null && <Problem>{problem}</Problem>}
      {done && (
        <p
          ref={takeFocus}
          tabIndex={-1}
          role="status"
          className="mt-2 rounded-control bg-added px-3 py-2 outline-none"
        >
          Your files are back. The point at the top undoes that.
        </p>
      )}
      {working && (
        <p className="mt-2 rounded-control bg-warn-soft px-3 py-2">
          The agent is working. Stop it before you go back.
        </p>
      )}
      {points?.length === 0 && problem === null && (
        <p className="mt-3 text-fg-muted">There are none yet.</p>
      )}
      <ol className="mt-3">
        {points?.map((point) => (
          <li key={point.number} className="border-l border-line pb-3 pl-3">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate" title={point.title}>
                Before: {point.title}
              </span>
              <time className="shrink-0 text-[12px] text-fg-muted tabular-nums">
                {point.at === null ? '' : time.format(point.at)}
              </time>
            </div>
            {chosen === point.number ? (
              <div
                ref={takeFocus}
                tabIndex={-1}
                className="mt-2 rounded-control border border-line-strong bg-raised p-3 outline-none"
              >
                {working ? null : files === null ? (
                  problem === null && <p className="text-fg-muted">Comparing…</p>
                ) : files.length === 0 ? (
                  <p>Your files are already as they were then.</p>
                ) : (
                  <>
                    <p className="font-medium">Going back changes these files:</p>
                    <ul className="mt-1 max-h-48 overflow-y-auto">
                      {files.map((file) => (
                        <li key={file.path} className="py-0.5 break-words">
                          <span className="font-mono text-[12px]">{file.path}</span>{' '}
                          <span className="text-fg-muted">{CHANGES[file.change]}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-[12px] text-fg-muted">
                      This includes changes you made yourself since then.
                    </p>
                  </>
                )}
                <div className="mt-2 flex gap-2">
                  {files !== null && files.length > 0 && (
                    <Button
                      primary
                      disabled={busy || working}
                      onClick={() => void restore(point.number)}
                    >
                      <Undo2 size={13} aria-hidden /> Go back
                    </Button>
                  )}
                  <Button
                    onClick={() => {
                      choose(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <TextButton
                onClick={() => {
                  choose(point.number);
                }}
              >
                Go back to here…
              </TextButton>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
