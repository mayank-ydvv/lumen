import { CornerDownLeft, Sparkles } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { BlockView } from '../blocks/blockView';
import { useFailures } from '../blocks/failures';
import type { ErrorHelp } from '../ipc/errorHelp';
import { askWhyItFailed } from '../learn/ask';
import { explained, useCursorPart, useExplain } from '../learn/explain';
import { Prose } from '../learn/Prose';
import { useSettings } from '../store/settings';
import { NextLesson } from './StartPage';
import { useStart } from './useStart';
import { LINE, noteLines, placeNotes, type NoteLine } from './notes';

/** Width of the margin, in pixels. */
export const MARGIN = 264;

/** Beside the page: what each command does (Beginner), and why one failed. */
export function Margin(props: { view: BlockView; pane: number; paneId: string }) {
  const { view, pane, paneId } = props;
  const marks = useSyncExternalStore(view.subscribeMarks, view.marks);
  const { prompt } = useSyncExternalStore(view.subscribe, view.snapshot);
  const { block: newest } = useSyncExternalStore(view.subscribe, view.status);
  const beginner = useSettings((s) => s.settings.skill === 'beginner');
  const ai = useSettings((s) => s.settings.ai);
  const [failures] = useFailures(view, pane);
  const start = useStart(view);
  const typing = useCursorPart((s) => s.lines[paneId]);

  const shown = marks.filter((m) => failures.has(m.id) || (beginner && m.command !== null));
  const wanted = shown.flatMap((m) =>
    m.command === null || failures.has(m.id) ? [] : [m.command],
  );
  const lines = useNotes(pane, wanted);

  const root = useRef<HTMLElement>(null);
  // Each note's height is only known once it is there; before the browser paints.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const notes = [...el.querySelectorAll<HTMLElement>('[data-note]')];
    const boxes = notes.map((n) => ({
      anchor: Number(n.dataset.anchor),
      natural: n.firstElementChild?.scrollHeight ?? 0,
      least: Number(n.dataset.note) * LINE,
    }));
    placeNotes(boxes, el.clientHeight - 12).forEach(({ top, height }, i) => {
      const note = notes[i];
      if (!note) return;
      note.style.top = `${String(top)}px`;
      note.style.height = `${String(height)}px`;
      note.style.visibility = height > 0 ? '' : 'hidden';
      note.toggleAttribute('data-cut', height < (boxes[i]?.natural ?? 0));
    });
  });

  return (
    <section
      ref={root}
      aria-label="Notes"
      data-testid="margin"
      style={{ width: MARGIN }}
      className="relative shrink-0 overflow-hidden bg-chrome/45 font-ui text-[12.5px] text-fg-muted"
    >
      {shown.map((m) => {
        const help = failures.get(m.id);
        if (help) {
          return (
            <Note key={m.id} anchor={m.top} least={Infinity}>
              <Failure
                help={help}
                view={view}
                onAsk={
                  ai && m.id === newest
                    ? () => {
                        askWhyItFailed(pane, view);
                      }
                    : undefined
                }
              />
            </Note>
          );
        }
        const { command } = m;
        const about = command === null ? undefined : lines[command];
        if (command === null || !about || about.length === 0) return null;
        return (
          <Note
            key={m.id}
            anchor={m.top}
            onMore={() => {
              useExplain.setState({ open: { pane, command } });
            }}
          >
            <Lines lines={about} />
          </Note>
        );
      })}
      {beginner && prompt && (
        <Note
          anchor={prompt.line + 10}
          least={5}
          onMore={() => {
            if (typing) useExplain.setState({ open: { pane, command: typing.command } });
          }}
        >
          {typing && typing.lines.length > 0 ? (
            <div data-testid="typing-note">
              <Lines lines={typing.lines} at={typing.at} />
            </div>
          ) : (
            <span>Type a command, and what it does appears here.</span>
          )}
        </Note>
      )}
      {start && (
        <Note anchor={start.top} least={Infinity}>
          <NextLesson />
        </Note>
      )}
    </section>
  );
}

function Note(props: {
  anchor: number;
  /** Lines that are always shown. */
  least?: number;
  onMore?: () => void;
  children: ReactNode;
}) {
  return (
    <div
      data-note={props.least ?? 2}
      data-anchor={Math.max(8, props.anchor)}
      className="group absolute inset-x-5 overflow-hidden"
      style={{ lineHeight: `${String(LINE)}px` }}
    >
      <div>{props.children}</div>
      {props.onMore && (
        <button
          type="button"
          onClick={props.onMore}
          className="absolute right-0 bottom-0 hidden bg-[color-mix(in_oklab,var(--color-chrome)_45%,var(--color-canvas))] pl-2 font-medium text-accent outline-none group-data-[cut]:block hover:underline focus-visible:ring-2 focus-visible:ring-accent"
        >
          … More
        </button>
      )}
    </div>
  );
}

/** One flowing text: **git commit** what it does. **-m** what that adds. */
function Lines({ lines, at }: { lines: NoteLine[]; at?: number | undefined }) {
  return lines.map((l, i) => (
    <span key={i}>
      <span
        className={`rounded-[3px] font-semibold text-fg ${at !== undefined && l.start < at && at <= l.end ? 'bg-mark' : ''}`}
      >
        {l.name}
      </span>{' '}
      <Prose text={/[.!?:]$/.test(l.about) ? l.about : `${l.about}.`} />{' '}
    </span>
  ));
}

function Failure(props: { help: ErrorHelp; view: BlockView; onAsk?: (() => void) | undefined }) {
  const { help, view, onAsk } = props;
  const [refused, setRefused] = useState(false);
  return (
    <div role="status" aria-label="Why the command failed" className="pb-0.5">
      <p className="break-words">
        <span className="rounded-[3px] bg-mark box-decoration-clone px-0.5 font-medium text-fg">
          {/[.!?]$/.test(help.title) ? help.title : `${help.title}.`}
        </span>{' '}
        {help.help}
      </p>
      {help.fixes.map((fix) => (
        <div key={fix.command} className="mt-1.5">
          {fix.label !== null && <p>{fix.label}</p>}
          <code className="block font-mono text-[12px] break-all text-fg">{fix.command}</code>
          <button
            type="button"
            title="Puts this at the prompt. Press Enter to run it."
            onClick={() => {
              setRefused(!view.insert(fix.command));
            }}
            className="mt-1 flex items-center gap-1.5 rounded-control border border-accent px-2.5 py-1 leading-[18px] font-semibold text-accent transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            Use this fix <CornerDownLeft size={12} aria-hidden />
          </button>
        </div>
      ))}
      {onAsk && (
        <button
          type="button"
          onClick={onAsk}
          className="mt-1.5 flex items-center gap-1.5 rounded-[4px] outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Sparkles size={12} aria-hidden className="text-accent" /> Ask AI…
        </button>
      )}
      {refused && (
        <p role="alert" className="mt-1 text-warn">
          Clear what you typed first, then choose again.
        </p>
      )}
    </div>
  );
}

/** Notes on commands, by command; missing until the core answered. */
function useNotes(pane: number, wanted: string[]): Partial<Record<string, NoteLine[]>> {
  const [found, setFound] = useState<Partial<Record<string, NoteLine[]>>>({});
  const key = JSON.stringify(wanted);
  useEffect(() => {
    let gone = false;
    const commands = [...new Set(JSON.parse(key) as string[])];
    void Promise.all(
      commands.map(async (c) => [c, noteLines((await explained(pane, c))?.parts ?? [])] as const),
    ).then((all) => {
      if (!gone) setFound(Object.fromEntries(all));
    });
    return () => {
      gone = true;
    };
  }, [pane, key]);
  return found;
}
