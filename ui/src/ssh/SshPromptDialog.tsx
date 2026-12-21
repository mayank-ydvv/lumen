import { KeyRound, ShieldQuestion } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { commands, events, type SshAnswer, type SshPrompt } from '../ipc/bindings';
import { useTabs } from '../store/tabs';
import { openSessions } from '../terminal/registry';

/** Is the pane that asked still open? */
const paneOpen = (pane: number) => [...openSessions.values()].some((s) => s.ptyPane === pane);

function answer(prompt: SshPrompt, reply: SshAnswer): void {
  void commands.sshAnswer(prompt.id, reply).catch(() => undefined);
}

/** Questions waiting for the user, oldest first, with when each arrived. */
const usePrompts = create<{ queue: { prompt: SshPrompt; at: number }[] }>(() => ({ queue: [] }));
/** A question can arrive just before its pane is registered; one whose pane still isn't open
 * after this long belongs to a pane that was closed while connecting. */
const ORPHAN_MS = 2000;

/** Answers "no" to, and drops, questions whose pane has gone; re-renders the dialog. */
function prune(): void {
  const now = Date.now();
  const keep = usePrompts.getState().queue.filter(({ prompt, at }) => {
    if (paneOpen(prompt.pane) || now - at < ORPHAN_MS) return true;
    answer(prompt, { kind: 'no' });
    return false;
  });
  usePrompts.setState({ queue: keep });
}

function reply(prompt: SshPrompt, r: SshAnswer): void {
  answer(prompt, r);
  usePrompts.setState((s) => ({ queue: s.queue.filter((q) => q.prompt.id !== prompt.id) }));
}

/** Questions from connecting SSH panes, one at a time: trust a new host key, or type a
 * password or passphrase. Closing the dialog answers "no". */
export function SshPromptDialog() {
  // Only questions from panes that are open; the rest wait for their pane or are pruned.
  const current = usePrompts((s) => s.queue.find((q) => paneOpen(q.prompt.pane))?.prompt);

  useEffect(() => {
    const unlisten = events.sshPrompt.listen((event) => {
      usePrompts.setState((s) => ({
        queue: [...s.queue, { prompt: event.payload, at: Date.now() }],
      }));
      setTimeout(prune, ORPHAN_MS + 50);
    });
    // A connection that ended (timed out, dropped, killed) no longer waits for its questions.
    const unlistenExit = events.ptyExited.listen((event) => {
      usePrompts.setState((s) => ({
        queue: s.queue.filter((q) => q.prompt.pane !== event.payload.pane),
      }));
    });
    const unsubscribe = useTabs.subscribe(prune);
    return () => {
      unsubscribe();
      void unlistenExit.then((f) => {
        f();
      });
      void unlisten.then((f) => {
        f();
      });
    };
  }, []);

  return (
    <Dialog.Root
      open={current !== undefined}
      onOpenChange={(open) => {
        if (!open && current) reply(current, { kind: 'no' });
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[fade-in_120ms_ease-out]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-40 w-[min(480px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-panel border border-line-strong bg-canvas p-5 text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]"
        >
          {current && (
            <PromptBody
              key={current.id}
              prompt={current}
              onReply={(r) => {
                reply(current, r);
              }}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const button =
  'rounded-control px-3 py-1.5 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent-glow';

function PromptBody({ prompt, onReply }: { prompt: SshPrompt; onReply: (r: SshAnswer) => void }) {
  const q = prompt.question;
  const [value, setValue] = useState('');
  const [remember, setRemember] = useState(false);

  if (q.kind === 'trustHost') {
    return (
      <>
        <div className="flex items-center gap-2.5">
          <ShieldQuestion size={18} className="text-warn" aria-hidden />
          <Dialog.Title className="text-[14px] font-semibold">
            First connection to {q.host}
            {q.port === 22 ? '' : `:${String(q.port)}`}
          </Dialog.Title>
        </div>
        <p className="mt-3 text-fg-muted">
          Lumen hasn’t seen this server before. Check that this fingerprint matches the one your
          server admin gave you, or the output of <code className="font-mono">ssh-keygen -lf</code>{' '}
          on the server. Lumen will remember it and warn you if it ever changes.
        </p>
        <div className="mt-3 rounded-control border border-line bg-chrome px-3 py-2 font-mono text-[12px] break-all select-text">
          <div className="text-fg-faint">{q.algorithm}</div>
          <div className="text-fg">{q.fingerprint}</div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          {/* Cancel has focus: a stray Enter while the dialog appears must not trust a key. */}
          <button
            type="button"
            autoFocus
            className={`${button} text-fg-muted hover:bg-hover hover:text-fg`}
            onClick={() => {
              onReply({ kind: 'no' });
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`${button} bg-accent text-canvas hover:opacity-90`}
            onClick={() => {
              onReply({ kind: 'yes' });
            }}
          >
            Trust and connect
          </button>
        </div>
      </>
    );
  }

  const isPassword = q.kind === 'password';
  const title = isPassword ? `Password for ${q.account}` : 'Passphrase for your key';
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value !== '') onReply({ kind: 'secret', value, remember });
      }}
    >
      <div className="flex items-center gap-2.5">
        <KeyRound size={18} className="text-accent" aria-hidden />
        <Dialog.Title className="text-[14px] font-semibold">{title}</Dialog.Title>
      </div>
      {!isPassword && <p className="mt-2 font-mono text-[12px] text-fg-muted">{q.key}</p>}
      {q.retry && (
        <p role="alert" className="mt-2 text-danger">
          That didn’t work — try again.
        </p>
      )}
      <input
        type="password"
        autoFocus
        aria-label={title}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          setValue(e.target.value);
        }}
        className="mt-3 w-full rounded-control border border-line bg-chrome px-2.5 py-1.5 text-fg outline-none hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent-glow"
      />
      <label className="mt-3 flex items-center gap-2 text-fg-muted select-none">
        <input
          type="checkbox"
          checked={remember}
          onChange={(e) => {
            setRemember(e.target.checked);
          }}
          className="accent-(--color-accent)"
        />
        Remember in the system keychain
      </label>
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          className={`${button} text-fg-muted hover:bg-hover hover:text-fg`}
          onClick={() => {
            onReply({ kind: 'no' });
          }}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={value === ''}
          className={`${button} bg-accent text-canvas hover:opacity-90 disabled:opacity-40`}
        >
          Log in
        </button>
      </div>
    </form>
  );
}
