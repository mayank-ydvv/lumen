import { AlertDialog } from 'radix-ui';
import { useUi } from '../store/ui';
import { asOneLine, pasteLines } from './paste';
import { openSessions } from './registry';

const PREVIEW_LINES = 12;

const button =
  'rounded-control px-3 py-1.5 text-ui transition-colors duration-100 outline-none focus-visible:ring-2 focus-visible:ring-accent-glow';

/** Asks before a paste that would run several commands at once. */
export function PasteDialog() {
  const pending = useUi((s) => s.pendingPaste);
  const setPending = useUi((s) => s.setPendingPaste);
  if (!pending) return null;
  const lines = pasteLines(pending.text);
  const shown = lines.slice(0, PREVIEW_LINES);
  const finish = (text?: string) => {
    const session = openSessions.get(pending.paneId);
    if (text !== undefined) session?.paste(text);
    else session?.focus();
    setPending(null);
  };

  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) finish();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-40 w-[min(560px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-panel border border-line-strong bg-canvas p-5 text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]">
          <AlertDialog.Title className="text-[14px] font-semibold">
            Paste {lines.length} lines?
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 leading-relaxed text-fg-muted">
            Each line runs as a command as soon as it is pasted. Check them first, or paste them as
            one line to edit before running.
          </AlertDialog.Description>
          <pre className="mt-3 max-h-56 overflow-auto rounded-tab border border-line bg-chrome p-3 font-mono text-[12px] leading-relaxed">
            {shown.map((line, i) => (
              <div key={i} className="flex gap-3">
                <span className="w-5 shrink-0 text-right text-fg-faint select-none">{i + 1}</span>
                <span className="whitespace-pre-wrap break-all">{line || ' '}</span>
              </div>
            ))}
            {lines.length > shown.length && (
              <div className="mt-1 text-fg-faint">
                …and {lines.length - shown.length} more lines
              </div>
            )}
          </pre>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel className={`${button} text-fg-muted hover:bg-hover hover:text-fg`}>
              Cancel
            </AlertDialog.Cancel>
            <button
              type="button"
              className={`${button} border border-line-strong hover:bg-hover`}
              onClick={() => {
                finish(asOneLine(pending.text));
              }}
            >
              Paste as one line
            </button>
            <AlertDialog.Action
              className={`${button} bg-accent font-medium text-chrome hover:brightness-110`}
              onClick={() => {
                finish(pending.text);
              }}
            >
              Paste {lines.length} lines
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
