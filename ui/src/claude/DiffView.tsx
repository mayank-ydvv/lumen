import { Check, X } from 'lucide-react';
import { memo, useMemo } from 'react';
import type { FileDiff } from '../ipc/agent';
import { rows, type Lines, type Row } from './diffRows';

export interface Choice {
  refused: ReadonlySet<number>;
  onChange: (part: number, accept: boolean) => void;
}

/** Something to do with one part, at once. */
export interface PartAction {
  label: string;
  disabled: boolean;
  onPart: (part: number) => void;
}

/** What changes in a file: two columns when there is room, else one. Lines are never wrapped,
 * so both columns stay level. With `choice`, each part can be accepted or refused; `refused`
 * are parts that were, once that is decided. With `act`, each part has one button instead. */
export const DiffView = memo(function DiffView(props: {
  diff: FileDiff;
  wide: boolean;
  choice?: Choice;
  refused?: ReadonlySet<number> | undefined;
  act?: PartAction;
}) {
  const { diff, wide } = props;
  const list = useMemo(() => rows(diff.chunks, wide), [diff, wide]);
  const choice = diff.byPart ? props.choice : undefined;
  const act = diff.byPart ? props.act : undefined;
  const shared = { list, choice, act, refused: choice?.refused ?? props.refused };
  return (
    <div
      role="group"
      aria-label={`Changes in ${diff.path}`}
      className="overflow-hidden rounded-control border border-line bg-chrome font-mono text-[12px] leading-[18px]"
    >
      {wide ? (
        <div className="grid grid-cols-2 divide-x divide-line">
          <Column {...shared} side="left" />
          <Column {...shared} side="right" />
        </div>
      ) : (
        <Column {...shared} side="both" />
      )}
      {diff.cut && (
        <p className="border-t border-line px-3 py-1.5 font-ui text-fg-muted">
          This change is too long to show in full.
        </p>
      )}
    </div>
  );
});

function Column(props: {
  list: Row[];
  side: 'left' | 'right' | 'both';
  choice: Choice | undefined;
  act: PartAction | undefined;
  refused: ReadonlySet<number> | undefined;
}) {
  const { list, side, choice, act } = props;
  return (
    // The keyboard can scroll it.
    <div
      tabIndex={0}
      role="region"
      aria-label={LABELS[side]}
      className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
    >
      <div className="w-max min-w-full">
        {list.map((row, i) => {
          if (row.kind === 'skipped') {
            return (
              <div
                key={i}
                className="h-6 bg-raised/60 px-3 font-ui text-[11.5px] leading-6 text-fg-muted"
              >
                {side === 'right'
                  ? ''
                  : `${String(row.lines)} unchanged ${row.lines === 1 ? 'line' : 'lines'}`}
              </div>
            );
          }
          if (row.kind === 'same') {
            return <Stretch key={i} lines={side === 'left' ? row.left : row.right} sign=" " />;
          }
          const refused = props.refused?.has(row.part) === true;
          return (
            <div key={i}>
              {choice && (
                <div className="sticky left-0 flex h-7 w-fit items-center gap-1 px-2 font-ui">
                  {side !== 'left' && <PartButtons part={row.part} choice={choice} />}
                </div>
              )}
              {act && (
                <div className="sticky left-0 flex h-7 w-fit items-center px-2 font-ui">
                  {side !== 'left' && (
                    <button
                      type="button"
                      aria-label={`${act.label} (${String(row.part + 1)})`}
                      disabled={act.disabled}
                      onClick={() => {
                        act.onPart(row.part);
                      }}
                      className="rounded-[5px] border border-line px-1.5 text-[11.5px] text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                    >
                      {act.label}
                    </button>
                  )}
                </div>
              )}
              {!choice && refused && (
                // The same height in both columns.
                <p className="h-6 px-3 font-ui text-[11.5px] leading-6 text-fg-muted">
                  {side === 'right' ? '' : 'You refused this part. It isn’t in the file.'}
                </p>
              )}
              {side !== 'right' && <Stretch lines={row.left} sign="-" refused={refused} />}
              {side !== 'left' && <Stretch lines={row.right} sign="+" refused={refused} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const LABELS = { left: 'Before', right: 'After', both: 'Changed lines' };

function PartButtons({ part, choice }: { part: number; choice: Choice }) {
  const accepted = !choice.refused.has(part);
  const name = `part ${String(part + 1)}`;
  const look = (on: boolean, tone: string) =>
    `flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11.5px] outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? tone : 'text-fg-muted hover:bg-hover hover:text-fg'}`;
  return (
    <>
      <button
        type="button"
        aria-label={`Accept ${name}`}
        aria-pressed={accepted}
        onClick={() => {
          choice.onChange(part, true);
        }}
        className={look(accepted, 'bg-added text-fg')}
      >
        <Check size={12} aria-hidden /> Accept
      </button>
      <button
        type="button"
        aria-label={`Reject ${name}`}
        aria-pressed={!accepted}
        onClick={() => {
          choice.onChange(part, false);
        }}
        className={look(!accepted, 'bg-removed text-fg')}
      >
        <X size={12} aria-hidden /> Reject
      </button>
    </>
  );
}

/** Height of a line in pixels, as in the class above. */
const LINE = 18;

/** Many lines as three blocks of text, not as three elements per line. */
function Stretch(props: { lines: Lines; sign: ' ' | '+' | '-'; refused?: boolean }) {
  const { lines, sign, refused = false } = props;
  if (lines.text.length === 0) return null;
  // Crossed out instead of faded, so that it can still be read.
  const tone = refused ? '' : sign === '+' ? 'bg-added' : sign === '-' ? 'bg-removed' : '';
  return (
    // The height is set because a text that ends with an empty line would lose it.
    <div className={`flex ${tone}`} style={{ height: lines.text.length * LINE }}>
      <pre aria-hidden className="w-11 shrink-0 pr-2 text-right text-fg-faint select-none">
        {lines.numbers.map((n) => n ?? '').join('\n')}
      </pre>
      <pre className="w-4 shrink-0 text-fg-muted select-none">
        {lines.text.map((_, i) => (i < lines.count ? sign : '')).join('\n')}
      </pre>
      <pre className={`pr-3 select-text ${refused ? 'text-fg-muted line-through' : 'text-fg'}`}>
        {lines.text.join('\n')}
      </pre>
    </div>
  );
}
