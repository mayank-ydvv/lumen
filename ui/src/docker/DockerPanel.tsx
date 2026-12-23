import { FileText, Play, RotateCw, Square, SquareTerminal } from 'lucide-react';
import { useState } from 'react';
import { IconButton, TextButton } from '../claude/parts';
import { errorMessage } from '../ipc';
import {
  dockerAct,
  dockerList,
  type Container,
  type ContainerAction,
  type Image,
} from '../ipc/tools';
import { runInPane } from '../tools/pane';
import { useLook } from '../tools/useLook';
import { Problem } from '../workflows/ui';
import { LogPage } from './LogPage';

/** The containers and images on this computer, or wherever `docker` points. */
export function DockerPanel() {
  const [seen, look] = useLook(dockerList);
  const [error, setError] = useState<string | null>(null);
  /** The container that something is being done to. */
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string | null>(null);
  if (seen.at === 'looking') return null;
  if (seen.at === 'problem') {
    return (
      <div className="p-4 whitespace-pre-wrap text-fg-muted">
        <p>{seen.message}</p>
        <p className="mt-2">
          <TextButton onClick={() => void look()}>Look again</TextButton>
        </p>
      </div>
    );
  }
  const { pane, value } = seen;
  const run = (command: string): void => {
    setError(runInPane(command));
  };
  const act = async (container: Container, action: ContainerAction): Promise<void> => {
    setBusy(container.id);
    setError(null);
    try {
      await dockerAct(pane, container.id, action);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      await look();
      setBusy(null);
    }
  };
  const problem = error !== null && (
    <div className="shrink-0 px-3 pb-1 whitespace-pre-wrap select-text">
      <Problem>{error}</Problem>
    </div>
  );
  const logged = value.containers.find((c) => c.id === log);
  if (logged) {
    return (
      <>
        {problem}
        <LogPage
          key={logged.id}
          pane={pane}
          container={logged}
          onRun={run}
          onBack={() => {
            setLog(null);
          }}
        />
      </>
    );
  }
  return (
    <>
      {problem}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <section aria-label="Containers" className="mb-4">
          <h3 className="flex items-baseline gap-2 px-1 pb-1.5">
            <span className="font-medium">Containers</span>
            <span className="flex-1 text-fg-muted">{value.containers.length}</span>
            <TextButton onClick={() => void look()}>Refresh</TextButton>
          </h3>
          {value.containers.length === 0 && <p className="px-1 text-fg-muted">None yet.</p>}
          <ul>
            {value.containers.map((container) => (
              <ContainerRow
                key={container.id}
                container={container}
                waiting={busy === container.id}
                disabled={busy !== null}
                onAct={(action) => void act(container, action)}
                onRun={run}
                onLog={() => {
                  setError(null);
                  setLog(container.id);
                }}
              />
            ))}
          </ul>
        </section>
        <Images images={value.images} />
      </div>
    </>
  );
}

const DOTS: Partial<Record<string, string>> = {
  running: 'bg-ok',
  paused: 'bg-warn',
  restarting: 'bg-warn',
  dead: 'bg-danger',
};

function ContainerRow({
  container,
  waiting,
  disabled,
  onAct,
  onRun,
  onLog,
}: {
  container: Container;
  waiting: boolean;
  disabled: boolean;
  onAct: (action: ContainerAction) => void;
  onRun: (command: string) => void;
  onLog: () => void;
}) {
  const { name, image, state, status, ports, project, shell } = container;
  const about = [image, project, ports].filter((t) => t !== '').join(' · ');
  const on = state === 'running' || state === 'restarting' || state === 'paused';
  return (
    <li
      aria-label={name}
      className="flex items-center gap-2.5 rounded-control px-1.5 py-1.5 hover:bg-hover"
    >
      <span
        aria-hidden
        className={`size-2 shrink-0 rounded-full ${DOTS[state] ?? 'bg-fg-faint'}`}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span title={name} className="truncate">
            {name}
          </span>
          <span className="shrink-0 text-[12px] text-fg-muted">
            {waiting ? 'Working…' : status}
          </span>
        </span>
        <span title={about} className="block truncate text-[12px] text-fg-muted">
          {about}
        </span>
      </span>
      <span
        // Its buttons do nothing while Docker works.
        inert={disabled}
        className={`flex shrink-0 ${disabled ? 'opacity-40' : ''}`}
      >
        {shell !== null && (
          <IconButton
            label={`Open a shell in ${name}`}
            onClick={() => {
              onRun(shell);
            }}
          >
            <SquareTerminal size={14} aria-hidden />
          </IconButton>
        )}
        <IconButton label={`Log of ${name}`} onClick={onLog}>
          <FileText size={14} aria-hidden />
        </IconButton>
        {on && (
          <IconButton
            label={`Restart ${name}`}
            onClick={() => {
              onAct('restart');
            }}
          >
            <RotateCw size={14} aria-hidden />
          </IconButton>
        )}
        <IconButton
          label={`${on ? 'Stop' : 'Start'} ${name}`}
          onClick={() => {
            onAct(on ? 'stop' : 'start');
          }}
        >
          {on ? <Square size={13} aria-hidden /> : <Play size={14} aria-hidden />}
        </IconButton>
      </span>
    </li>
  );
}

function Images({ images }: { images: readonly Image[] }) {
  return (
    <section aria-label="Images">
      <h3 className="flex items-baseline gap-2 px-1 pb-1.5">
        <span className="font-medium">Images</span>
        <span className="text-fg-muted">{images.length}</span>
      </h3>
      <ul>
        {images.map(({ id, name, tag, size, age }) => (
          <li key={`${id} ${name}:${tag}`} className="flex items-baseline gap-2 px-1.5 py-1">
            <span title={`${name}:${tag}`} className="min-w-0 truncate">
              {name}
              <span className="text-fg-muted">:{tag}</span>
            </span>
            <span className="ml-auto shrink-0 text-[12px] text-fg-muted">
              {size} · {age}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
