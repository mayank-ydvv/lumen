import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import { gitConflict, type ConflictChunk, type ConflictView, type PartChoice } from '../ipc/git';
import { Button } from '../workflows/ui';
import { PageHead, type PageProps } from './parts';
import { useGit } from './store';

/** The parts of a file that both sides changed. Nothing is written before every part has a
 * choice and the button is pressed. */
export function ConflictPage({ pane, overview, path }: PageProps & { path: string }) {
  const { act, setError, busy } = useGit();
  const [view, setView] = useState<ConflictView | null>(null);
  const [choices, setChoices] = useState<ReadonlyMap<number, PartChoice>>(new Map());
  useEffect(() => {
    let gone = false;
    gitConflict(pane, overview.root, path).then(
      (next) => {
        if (gone) return;
        setView((old) => {
          // Choices are about the file as it was.
          if (old && old.version !== next.version) setChoices(new Map());
          return old?.version === next.version && old.note === next.note ? old : next;
        });
      },
      (err: unknown) => {
        if (!gone) setError(errorMessage(err));
      },
    );
    return () => {
      gone = true;
    };
  }, [pane, overview, path, setError]);
  const file = overview.conflicts.find((c) => c.path === path);
  if (!file || !view) return <PageHead title={file?.shown ?? path} />;
  const { operation, name } = overview;
  // “HEAD” means the branch one is on, except in a rebase.
  const here = view.ours === 'HEAD' && operation !== 'rebase' ? name : view.ours;
  const names = {
    ours: here === '' ? 'ours' : here,
    theirs: view.theirs === '' ? 'theirs' : view.theirs,
  };
  const left = view.parts - choices.size;
  // No marks left: the person resolved it by hand.
  const byHand = view.parts === 0 && view.version !== '' && view.chunks.length > 0;
  const resolvable = view.parts > 0 || (byHand && view.chunks.every((c) => c.type !== 'part'));
  const resolve = (): void => {
    const list = Array.from({ length: view.parts }, (_, i) => choices.get(i) ?? 'both');
    void act({ type: 'resolve', path, version: view.version, choices: list });
  };
  const numbers = partNumbers(view.chunks);
  return (
    <>
      <PageHead title={file.shown} />
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {operation === 'rebase' && (
          <p className="mb-2 text-fg-muted">
            In a rebase, “{names.ours}” is the branch your commits move to, and “{names.theirs}” is
            your own commit.
          </p>
        )}
        {view.note !== null && <p className="mb-2 text-fg-muted">{view.note}</p>}
        {view.chunks.length > 0 && (
          <div className="overflow-hidden rounded-control border border-line bg-chrome font-mono text-[12px] leading-[18px]">
            {view.chunks.map((chunk, i) => {
              if (chunk.type !== 'part') return <Around key={i} chunk={chunk} />;
              const number = numbers[i] ?? 0;
              return (
                <Part
                  key={i}
                  chunk={chunk}
                  number={number}
                  names={names}
                  choice={choices.get(number)}
                  // A file that isn't shown whole has no parts to choose from.
                  choosable={view.parts > 0}
                  onChoose={(choice) => {
                    setChoices(new Map(choices).set(number, choice));
                  }}
                />
              );
            })}
          </div>
        )}
      </div>
      <footer className="shrink-0 border-t border-line p-3">
        {resolvable && (
          <Button primary disabled={busy || left > 0} onClick={resolve}>
            {left > 0
              ? `${String(left)} ${left === 1 ? 'part needs' : 'parts need'} a choice`
              : byHand
                ? 'Mark as resolved'
                : 'Save and mark as resolved'}
          </Button>
        )}
        <p className="mt-2 mb-1.5 text-fg-muted">Or keep one side of the whole file:</p>
        <div className="flex flex-wrap gap-2">
          {(['ours', 'theirs'] as const).map((side) => (
            <Button
              key={side}
              disabled={busy}
              onClick={() => void act({ type: 'takeSide', path, side })}
            >
              <span className="max-w-60 truncate">
                {file[side] ? `Keep ${names[side]}` : `Delete it, as ${names[side]} did`}
              </span>
            </Button>
          ))}
        </div>
      </footer>
    </>
  );
}

/** For each chunk, how many parts come before it. O(chunks). */
function partNumbers(chunks: readonly ConflictChunk[]): number[] {
  let parts = 0;
  return chunks.map((c) => (c.type === 'part' ? parts++ : parts));
}

function Around({ chunk }: { chunk: Exclude<ConflictChunk, { type: 'part' }> }) {
  if (chunk.type === 'skipped') {
    return (
      <p className="h-6 bg-raised/60 px-3 font-ui text-[11.5px] leading-6 text-fg-muted">
        {chunk.lines} {chunk.lines === 1 ? 'line' : 'lines'} without a conflict
      </p>
    );
  }
  return <Lines lines={chunk.lines} />;
}

function Lines({ lines, tone = '' }: { lines: string[]; tone?: string }) {
  if (lines.length === 0) {
    return (
      <p className={`px-3 font-ui text-[11.5px] text-fg-muted italic ${tone}`}>nothing here</p>
    );
  }
  return (
    <pre
      style={{ minHeight: lines.length * 18 }}
      className={`overflow-x-auto px-3 text-fg select-text ${tone}`}
    >
      {lines.join('\n')}
    </pre>
  );
}

function Part(props: {
  chunk: Extract<ConflictChunk, { type: 'part' }>;
  number: number;
  names: { ours: string; theirs: string };
  choice: PartChoice | undefined;
  choosable: boolean;
  onChoose: (choice: PartChoice) => void;
}) {
  const { chunk, number, names, choice } = props;
  const options = [
    { value: 'ours', label: names.ours },
    { value: 'theirs', label: names.theirs },
    { value: 'both', label: 'Both' },
  ] as const;
  const dim = (side: 'ours' | 'theirs') =>
    choice === undefined || choice === 'both' || choice === side ? '' : 'opacity-40';
  return (
    <fieldset className="border-y border-line-strong">
      <legend className="sr-only">Part {number + 1}</legend>
      {props.choosable && (
        <div className="flex flex-wrap items-center gap-1 bg-raised/60 px-2 py-1 font-ui">
          <span className="mr-1 text-fg-muted">Keep</span>
          {options.map(({ value, label }) => (
            <label
              key={value}
              className="flex max-w-40 items-center rounded-[5px] px-2 py-0.5 text-fg-muted hover:bg-hover has-checked:bg-accent-soft has-checked:text-fg has-focus-visible:ring-2 has-focus-visible:ring-accent-glow"
            >
              <input
                type="radio"
                name={`part ${String(number)}`}
                checked={choice === value}
                onChange={() => {
                  props.onChoose(value);
                }}
                className="sr-only"
              />
              <span className="truncate">{label}</span>
            </label>
          ))}
        </div>
      )}
      <Side name={names.ours} dim={dim('ours')} lines={chunk.ours} tone="bg-added" />
      <Side name={names.theirs} dim={dim('theirs')} lines={chunk.theirs} tone="bg-accent-soft" />
    </fieldset>
  );
}

function Side(props: { name: string; dim: string; lines: string[]; tone: string }) {
  return (
    <div className={props.dim}>
      <p className="truncate px-3 pt-1 font-ui text-[11.5px] text-fg-muted">{props.name}</p>
      <Lines lines={props.lines} tone={props.tone} />
    </div>
  );
}
