import { Puzzle, X } from 'lucide-react';
import { useEffect } from 'react';
import { usePlugins } from './store';

const SHOWN_MS = 8000;

/** What a plugin has to say. Its name is always there, so it can't speak for Lumen. */
export function PluginNote() {
  const note = usePlugins((s) => s.note);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(usePlugins.getState().clearNote, SHOWN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [note]);
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-10 z-30 flex justify-center"
    >
      {note && (
        <div className="pointer-events-auto flex max-w-[min(480px,90vw)] items-start gap-2.5 rounded-panel border border-line-strong bg-raised py-2 pr-2 pl-3 text-ui text-fg shadow-2xl">
          <Puzzle size={15} aria-hidden className="mt-0.5 shrink-0 text-fg-muted" />
          <p className="min-w-0 flex-1 break-words">
            <span className="text-fg-muted">{note.from}: </span>
            {note.text}
          </p>
          <button
            type="button"
            aria-label="Close the message"
            onClick={usePlugins.getState().clearNote}
            className="grid size-6 shrink-0 place-items-center rounded-control text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}
