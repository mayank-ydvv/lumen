import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconButton, TextButton } from '../claude/parts';
import { errorMessage } from '../ipc';
import { dockerLog, type Container, type ContainerLog } from '../ipc/tools';
import { Button, Problem } from '../workflows/ui';
import { FIRST_LINES, lastLines } from './lines';

/** The end of a container's log, as it was when it was opened or refreshed. */
export function LogPage({
  pane,
  container,
  onRun,
  onBack,
}: {
  pane: number;
  container: Container;
  onRun: (command: string) => void;
  onBack: () => void;
}) {
  const [log, setLog] = useState<ContainerLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(
    () =>
      dockerLog(pane, container.id).then(
        (next) => {
          setLog(next);
          setError(null);
        },
        (err: unknown) => {
          setError(errorMessage(err));
        },
      ),
    [pane, container.id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  // The newest lines are at the end.
  useLayoutEffect(() => {
    box.current?.scrollTo(0, box.current.scrollHeight);
  }, [log]);
  const { shown, before } = lastLines(log?.text ?? '', all ? Infinity : FIRST_LINES);
  const { follow } = container;
  return (
    <>
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
        <IconButton label="Back to the containers" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden />
        </IconButton>
        <h3 title={container.name} className="min-w-0 flex-1 truncate font-medium">
          {container.name}
        </h3>
        <Button onClick={() => void load()}>Refresh</Button>
        {follow !== null && (
          <Button
            onClick={() => {
              onRun(follow);
            }}
          >
            Follow in the terminal
          </Button>
        )}
      </div>
      {error !== null && (
        <div className="px-3 whitespace-pre-wrap">
          <Problem>{error}</Problem>
        </div>
      )}
      {log && (
        <div
          ref={box}
          role="log"
          aria-label={`Log of ${container.name}`}
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto px-3 py-2 outline-none select-text focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:ring-inset"
        >
          {before > 0 && (
            <p className="pb-2 text-[12px] text-fg-muted">
              {before.toLocaleString()} earlier lines.{' '}
              <TextButton
                onClick={() => {
                  setAll(true);
                }}
              >
                Show them
              </TextButton>
            </p>
          )}
          {before === 0 && log.cut && (
            <p className="pb-2 text-[12px] text-fg-muted">Only the last 2 MB are shown.</p>
          )}
          {shown === '' ? (
            <p className="text-fg-muted">Nothing in the log.</p>
          ) : (
            <pre className="font-mono text-[12px] leading-[18px] break-words whitespace-pre-wrap">
              {shown}
            </pre>
          )}
        </div>
      )}
    </>
  );
}
