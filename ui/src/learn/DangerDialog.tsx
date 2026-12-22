import { ShieldAlert } from 'lucide-react';
import { AlertDialog } from 'radix-ui';
import { focusedSession } from '../terminal/focused';
import { Prose } from './Prose';
import { useDangers } from './dangers';

const button =
  'rounded-control px-3 py-1.5 text-ui transition-colors duration-100 outline-none focus-visible:ring-2 focus-visible:ring-accent-glow';

/** Explains a dangerous command and asks before it runs. Cancel has the focus. */
export function DangerDialog() {
  const pending = useDangers((s) => s.pending[0]);
  if (!pending) return null;
  const { command, dangers, panes } = pending;
  const [worst, ...others] = dangers;
  if (!worst) return null;
  const tone = worst.severe ? 'text-danger' : 'text-warn';

  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) pending.answer(false);
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <AlertDialog.Content
          data-testid="danger-dialog"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focusedSession()?.focus();
          }}
          className="fixed top-1/2 left-1/2 z-40 w-[min(540px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-panel border border-line-strong bg-canvas p-5 text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]"
        >
          <AlertDialog.Title className="flex items-center gap-2 text-[14px] font-semibold">
            <ShieldAlert aria-hidden className={`size-[18px] shrink-0 ${tone}`} />
            {worst.title}
          </AlertDialog.Title>
          <pre className="mt-3 max-h-40 overflow-auto rounded-tab border border-line bg-chrome p-3 font-mono text-[12px] leading-relaxed break-all whitespace-pre-wrap">
            {command}
          </pre>
          <AlertDialog.Description className="mt-3 leading-relaxed text-fg-muted">
            <Prose text={worst.why} />
          </AlertDialog.Description>
          <p className="mt-2 leading-relaxed text-fg-muted">
            <span className="font-medium text-fg">Safer: </span>
            <Prose text={worst.instead} />
          </p>
          {others.length > 0 && (
            <ul className="mt-3 space-y-1 border-t border-line pt-3 text-fg-muted">
              {others.map((d) => (
                <li key={d.id}>Also: {d.title}</li>
              ))}
            </ul>
          )}
          {panes > 1 && <p className="mt-3 text-warn">It goes to {panes} panes at once.</p>}
          <div className="mt-4 flex items-center justify-end gap-2">
            <AlertDialog.Cancel
              className={`${button} border border-line-strong font-medium hover:bg-hover`}
            >
              Cancel
            </AlertDialog.Cancel>
            <AlertDialog.Action
              className={`${button} ${tone} hover:bg-hover`}
              onClick={() => {
                pending.answer(true);
              }}
            >
              Run anyway
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
