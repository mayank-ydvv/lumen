import { useState, type ReactNode } from 'react';
import type { CommandExplanation, ExplainedPart } from '../ipc/learn';
import { Prose } from './Prose';

/** A command and what every part of it does; pointing at a part marks it in the command.
 * `found` is `undefined` while it loads and `null` when there is no explanation. */
export function ExplainedCommand(props: {
  command: string;
  found: CommandExplanation | null | undefined;
  /** What has to be seen before the explanation. */
  children?: ReactNode;
}) {
  const { command, found } = props;
  const [marked, setMarked] = useState<ExplainedPart | null>(null);
  const [from, to] = marked ? [marked.start, marked.end] : [0, 0];
  return (
    <>
      <pre className="max-h-40 overflow-auto rounded-tab border border-line bg-chrome p-3 font-mono text-[12.5px] leading-relaxed break-all whitespace-pre-wrap">
        {command.slice(0, from)}
        {marked && (
          <mark className="rounded-[3px] bg-accent-soft text-fg shadow-[0_0_0_2px_var(--color-accent-soft)]">
            {command.slice(from, to)}
          </mark>
        )}
        {command.slice(to)}
      </pre>
      {props.children}
      {found === null || found?.parts.length === 0 ? (
        <p className="mt-3 text-fg-muted">Lumen can’t explain this command.</p>
      ) : (
        <ul className="mt-2" aria-label="Parts">
          {found?.parts.map((part, i) => (
            <li
              key={i}
              onMouseEnter={() => {
                setMarked(part);
              }}
              onMouseLeave={() => {
                setMarked(null);
              }}
              className="grid grid-cols-[minmax(90px,190px)_1fr] gap-4 rounded-control px-2 py-1.5 leading-relaxed hover:bg-hover/50"
            >
              <span className={`font-mono text-[12px] break-all ${COLOURS[part.kind]}`}>
                {part.title}
              </span>
              <span
                className={`whitespace-pre-line ${part.known ? 'text-fg-muted' : 'text-fg-faint italic'}`}
              >
                <Prose text={part.about} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const COLOURS: Record<ExplainedPart['kind'], string> = {
  program: 'text-accent font-medium',
  subcommand: 'text-accent font-medium',
  flag: 'text-fg',
  value: 'text-fg',
  argument: 'text-fg',
  shell: 'text-fg-faint',
};
