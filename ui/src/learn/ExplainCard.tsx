import { CornerDownLeft, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useState } from 'react';
import type { CommandExplanation, ExplainedPart } from '../ipc/learn';
import { focusedSession } from '../terminal/focused';
import { Problem } from '../workflows/ui';
import { explained, NOT_INSERTED, fillable, useExplain, type Explained } from './explain';
import { Prose } from './Prose';

/** Explains every part of one command, with common uses to put at the prompt. */
export function ExplainCard() {
  const open = useExplain((s) => s.open);
  const close = () => {
    useExplain.setState({ open: null });
  };
  return (
    <Dialog.Root
      open={open !== null}
      onOpenChange={(on) => {
        if (!on) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focusedSession()?.focus();
          }}
          className="fixed top-[9vh] left-1/2 z-40 flex max-h-[82vh] w-[min(640px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-panel border border-line-strong bg-canvas text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <Dialog.Title className="text-[14px] font-semibold">
              What this command does
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="rounded-control p-1 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent-glow"
            >
              <X size={15} aria-hidden />
            </Dialog.Close>
          </header>
          {open && <Body key={`${String(open.pane)} ${open.command}`} of={open} onDone={close} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Body({ of, onDone }: { of: Explained; onDone: () => void }) {
  const [found, setFound] = useState<CommandExplanation | null>();
  const [refused, setRefused] = useState(false);
  const [marked, setMarked] = useState<ExplainedPart | null>(null);
  useEffect(() => {
    let gone = false;
    void explained(of.pane, of.command).then((f) => {
      if (!gone) setFound(f);
    });
    return () => {
      gone = true;
    };
  }, [of]);

  const { command } = of;
  const [from, to] = marked ? [marked.start, marked.end] : [0, 0];
  return (
    <div className="min-h-0 overflow-y-auto px-4 pt-3 pb-4">
      <pre className="max-h-40 overflow-auto rounded-tab border border-line bg-chrome p-3 font-mono text-[12.5px] leading-relaxed break-all whitespace-pre-wrap">
        {command.slice(0, from)}
        {marked && (
          <mark className="rounded-[3px] bg-accent-soft text-fg shadow-[0_0_0_2px_var(--color-accent-soft)]">
            {command.slice(from, to)}
          </mark>
        )}
        {command.slice(to)}
      </pre>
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
      {found && found.examples.length > 0 && (
        <section className="mt-3 border-t border-line pt-3">
          <h3 className="px-2 text-[11px] font-semibold tracking-wider text-fg-faint uppercase">
            Common uses of {found.page}
          </h3>
          <ul className="mt-1" aria-label="Common uses">
            {found.examples.map((e) => (
              <li key={e.command}>
                <button
                  type="button"
                  title="Put it at the prompt to edit. It doesn’t run."
                  onClick={() => {
                    if (focusedSession()?.insertCommand(fillable(e.command)) === true) onDone();
                    else setRefused(true);
                  }}
                  className="group flex w-full items-center gap-3 rounded-control px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-fg-muted">
                      <Prose text={e.about} />
                    </span>
                    <span className="block font-mono text-[12px] break-all">
                      {e.command.split(/\{\{(.*?)\}\}/).map((bit, i) =>
                        i % 2 === 0 ? (
                          bit
                        ) : (
                          <span key={i} className="text-accent">
                            {bit}
                          </span>
                        ),
                      )}
                    </span>
                  </span>
                  <CornerDownLeft
                    size={13}
                    aria-hidden
                    className="shrink-0 text-fg-faint opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                  />
                </button>
              </li>
            ))}
          </ul>
          {refused && <Problem>{NOT_INSERTED}</Problem>}
          <p className="mt-2 px-2 text-[11px] text-fg-faint">
            From the tldr pages (CC BY 4.0), built into Lumen. Nothing was sent anywhere.
          </p>
        </section>
      )}
    </div>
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
