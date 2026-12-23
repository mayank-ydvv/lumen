import {
  Bot,
  Check,
  ChevronRight,
  FileText,
  Globe,
  LoaderCircle,
  Pencil,
  Search,
  SquareTerminal,
  Wrench,
  X,
} from 'lucide-react';
import { memo, useState } from 'react';
import { errorMessage } from '../ipc';
import { agentOutput, type ToolCard as Card } from '../ipc/agent';
import { DiffView } from './DiffView';
import { accepted } from './diffRows';
import { TextButton } from './parts';
import type { Item, Mark } from './session';
import { useAgent } from './store';

const ICONS: Record<Card['kind'], typeof Bot> = {
  edit: Pencil,
  command: SquareTerminal,
  read: FileText,
  search: Search,
  web: Globe,
  agent: Bot,
  other: Wrench,
};

/** Larger changes start closed. */
const OPEN_LINES = 40;

/** Something the agent did, with what came of it. */
export const ToolCard = memo(function ToolCard(props: {
  session: number;
  item: Extract<Item, { kind: 'tool' }>;
  mark: Mark | undefined;
  wide: boolean;
}) {
  const { session, item, mark, wide } = props;
  const { card, state } = item;
  // Only what was accepted is in the file.
  const refused = mark?.reviewed?.refused;
  const diff = mark?.reviewed?.diff ?? item.diff;
  const count = diff && accepted(diff, refused);
  const [open, setOpen] = useState(diff !== null && diff.added + diff.removed <= OPEN_LINES);
  const Icon = ICONS[card.kind];
  return (
    <div
      className={`my-1.5 overflow-hidden rounded-control border border-line bg-raised/50 ${item.parent === null ? '' : 'ml-4'}`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left outline-none hover:bg-hover/60 focus-visible:ring-2 focus-visible:ring-accent-glow focus-visible:ring-inset"
      >
        <Icon size={14} className="shrink-0 text-fg-muted" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{card.title}</span>
        {count && (
          <span className="shrink-0 font-mono text-[11.5px] text-fg-muted tabular-nums">
            +{count.added} −{count.removed}
          </span>
        )}
        <State state={state} />
        <ChevronRight
          size={14}
          aria-hidden
          className={`shrink-0 text-fg-faint transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
        />
      </button>
      {open && (
        <div className="border-t border-line px-2.5 py-2">
          {diff ? (
            <DiffView diff={diff} wide={wide} refused={refused} />
          ) : (
            <pre className="max-h-48 overflow-auto font-mono text-[12px] break-all whitespace-pre-wrap text-fg-muted select-text">
              {card.detail}
            </pre>
          )}
          {item.output !== '' && (!diff || state === 'failed') && (
            <Output session={session} item={item} />
          )}
        </div>
      )}
      <Footer mark={mark} />
    </div>
  );
});

function State({ state }: { state: Extract<Item, { kind: 'tool' }>['state'] }) {
  if (state === 'past') return null;
  if (state === 'running') {
    return (
      <LoaderCircle
        size={13}
        aria-label="Running"
        className="shrink-0 animate-spin text-fg-muted"
      />
    );
  }
  return state === 'ok' ? (
    <Check size={13} aria-label="Done" className="shrink-0 text-ok" />
  ) : (
    <X size={13} aria-label="Didn’t work" className="shrink-0 text-danger" />
  );
}

function Output(props: { session: number; item: Extract<Item, { kind: 'tool' }> }) {
  const { session, item } = props;
  const [all, setAll] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = (): void => {
    agentOutput(session, item.key).then(
      (text) => {
        if (text === null) setProblem('The rest isn’t kept any more.');
        else setAll(text);
      },
      (err: unknown) => {
        setProblem(errorMessage(err));
      },
    );
  };
  return (
    <div className="mt-2">
      <pre
        aria-label="Output"
        className={`max-h-64 overflow-auto rounded-[5px] bg-chrome px-2.5 py-2 font-mono text-[12px] leading-relaxed break-all whitespace-pre-wrap select-text ${item.state === 'failed' ? 'text-danger' : ''}`}
      >
        {all ?? item.output}
      </pre>
      {item.cut && all === null && (
        <p className="mt-1 text-[12px] text-fg-muted">
          {problem ?? <TextButton onClick={load}>Show all of it</TextButton>}
        </p>
      )}
    </div>
  );
}

function Footer({ mark }: { mark: Mark | undefined }) {
  const showUndo = useAgent((s) => s.showUndo);
  if (!mark) return null;
  const { accepted, point, problem } = mark;
  if (accepted !== true && point === undefined && problem === undefined) return null;
  return (
    <div className="flex flex-wrap gap-x-3 border-t border-line px-2.5 py-1 text-[12px] text-fg-muted">
      {accepted === true && <span>Accepted by “Accept edits”</span>}
      {point !== undefined && (
        <TextButton
          onClick={() => {
            showUndo(point);
          }}
        >
          Go back to before this…
        </TextButton>
      )}
      {problem !== undefined && <span className="text-warn">{problem}</span>}
    </div>
  );
}
