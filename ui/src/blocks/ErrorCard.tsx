import { CornerDownLeft, Sparkles, X } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { askWhyItFailed } from '../learn/ask';
import { useSettings } from '../store/settings';
import type { BlockView } from './blockView';
import { useFailures } from './failures';

const GAP = 6;

/** Under the prompt after a command failed: why, in plain words, and commands that may help.
 * A button puts its command at the prompt; running it is up to the user. */
export function ErrorCard(props: {
  view: BlockView;
  pane: number;
  /** Pixels from the left edge of the pane. */
  left?: number;
  onClose: () => void;
}) {
  const { view, pane, left = 12, onClose } = props;
  const { block: newest, exit, past } = useSyncExternalStore(view.subscribe, view.status);
  const { prompt } = useSyncExternalStore(view.subscribe, view.snapshot);
  const [failures, dismiss] = useFailures(view, pane);
  const ai = useSettings((s) => s.settings.ai);
  const [note, setNote] = useState(false);
  const [height, setHeight] = useState(0);

  // Only at the prompt right after the failure.
  const found = newest === null || !exit ? undefined : failures.get(newest);
  if (newest === null || !found || past || prompt === null) return null;
  const { title, help, fixes } = found;
  const room = view.height() - prompt.bottom;
  // On a full screen it goes above, to the right, where it hides the least output.
  const below = height === 0 || room >= height + GAP;
  const close = () => {
    dismiss(newest);
    onClose();
  };
  return (
    <section
      ref={(el) => {
        if (el && el.offsetHeight !== height) setHeight(el.offsetHeight);
      }}
      role="status"
      aria-label="Why the command failed"
      style={
        below
          ? {
              top: prompt.bottom + GAP,
              left,
              width: `min(460px, calc(100% - ${String(left + 20)}px))`,
            }
          : { top: Math.max(0, prompt.top - height - GAP) }
      }
      className={`absolute z-10 rounded-panel border border-line-strong bg-raised py-2.5 pr-2 pl-3.5 text-ui shadow-xl animate-[pop-in_160ms_var(--ease-snappy)] ${below ? '' : 'right-5 w-[min(340px,calc(100%-32px))]'}`}
    >
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 font-medium break-words text-fg">{title}</h2>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={close}
          className="rounded-control p-1 text-fg-faint transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <X size={13} aria-hidden />
        </button>
      </div>
      <p className="mt-0.5 pr-6 text-[12px] leading-[1.45] text-fg-muted">{help}</p>
      {fixes.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 pr-1.5">
          {fixes.map((fix) => (
            <li key={fix.command}>
              <button
                type="button"
                title="Puts this at the prompt. Press Enter to run it."
                onClick={() => {
                  if (view.insert(fix.command)) dismiss(newest);
                  else setNote(true);
                }}
                className="group flex w-full items-center gap-2 rounded-control border border-line bg-canvas px-2.5 py-1.5 text-left transition-colors hover:border-accent/50 hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <span className="shrink-0 text-[11.5px] text-fg-muted">
                  {fix.label ?? 'Did you mean'}
                </span>
                <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg">
                  {fix.command}
                </code>
                <CornerDownLeft
                  size={12}
                  aria-hidden
                  className="shrink-0 text-fg-faint group-hover:text-accent"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {ai && (
        <button
          type="button"
          onClick={() => {
            askWhyItFailed(pane, view);
          }}
          className="mt-2 flex items-center gap-1.5 rounded-control px-1.5 py-1 -ml-1.5 text-[12px] text-fg-muted transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <Sparkles size={12} aria-hidden className="text-accent" /> Ask AI…
        </button>
      )}
      {note && (
        <p role="alert" className="mt-1.5 text-[11.5px] text-warn">
          Clear what you typed first, then choose again.
        </p>
      )}
    </section>
  );
}
