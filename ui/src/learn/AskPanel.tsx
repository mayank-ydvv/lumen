import { ArrowLeft, CornerDownLeft, LoaderCircle, ShieldAlert, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useState } from 'react';
import type { AiAnswer, AiPreview } from '../ipc/ai';
import type { CommandExplanation } from '../ipc/learn';
import { COMPANIES, warning } from '../settings/companies';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { focusedSession } from '../terminal/focused';
import { Button, input, Problem } from '../workflows/ui';
import { useAsk, type Ask } from './ask';
import { explained, NOT_INSERTED } from './explain';
import { ExplainedCommand } from './ExplainedCommand';
import { Prose } from './Prose';

/** Asks a model: write, read exactly what would be sent, send, and maybe put the command at
 * the prompt. */
export function AskPanel() {
  const { open, close } = useAsk();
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
            if (!useUi.getState().settingsOpen) focusedSession()?.focus();
          }}
          className="fixed top-[9vh] left-1/2 z-40 flex max-h-[82vh] w-[min(640px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-panel border border-line-strong bg-canvas text-ui text-fg shadow-2xl outline-none data-[state=open]:animate-[pop-in_160ms_var(--ease-snappy)]"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <Dialog.Title className="text-[14px] font-semibold">
              {open?.question.kind === 'failure' ? 'Ask why it failed' : 'Ask for a command'}
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="rounded-control p-1 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={15} aria-hidden />
            </Dialog.Close>
          </header>
          {open && (
            <div className="min-h-0 overflow-y-auto px-4 pt-3 pb-4">
              <Stages open={open} />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Stages({ open }: { open: Ask }) {
  const ai = useSettings((s) => s.settings.ai);
  const { stage } = open;
  if (!ai) return <Off />;
  switch (stage.at) {
    case 'writing':
    case 'preparing':
      return <Write open={open} />;
    case 'preview':
    case 'sending':
      return <Preview preview={stage.preview} sending={stage.at === 'sending'} />;
    case 'answer':
      return <Answer pane={open.pane} answer={stage.answer} />;
    case 'problem':
      return (
        <>
          <Problem>{stage.message}</Problem>
          <Buttons>
            {stage.setup ? (
              <SettingsButton />
            ) : (
              <Button primary autoFocus onClick={() => void useAsk.getState().prepare()}>
                Try again
              </Button>
            )}
            {open.question.kind === 'command' && <Back />}
          </Buttons>
        </>
      );
  }
}

const Buttons = ({ children }: { children: React.ReactNode }) => (
  <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>
);

const Back = () => (
  <Button onClick={useAsk.getState().back}>
    <ArrowLeft size={13} aria-hidden /> Change the question
  </Button>
);

function SettingsButton() {
  return (
    <Button
      primary
      autoFocus
      onClick={() => {
        useAsk.getState().close();
        useUi.getState().openSettingsAt('ai');
      }}
    >
      Open AI settings
    </Button>
  );
}

function Off() {
  return (
    <>
      <p className="leading-relaxed text-fg-muted">
        AI help is off. It can turn plain words into a command and explain why a command failed,
        with your own key for Gemini, ChatGPT, Claude or others, or with a model on this computer.
        You see every text before it is sent.
      </p>
      <Buttons>
        <SettingsButton />
      </Buttons>
    </>
  );
}

function Write({ open }: { open: Ask }) {
  if (open.question.kind === 'failure') return null; // there in a moment
  const { wish } = open.question;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (wish.trim() !== '') void useAsk.getState().prepare();
      }}
    >
      <label className="block">
        <span className="mb-1.5 block font-medium">What do you want to do?</span>
        <input
          autoFocus
          value={wish}
          maxLength={2000}
          placeholder="Find the ten largest files in this folder"
          onChange={(e) => {
            useAsk.getState().setWish(e.target.value);
          }}
          className={`${input} w-full`}
        />
      </label>
      <Buttons>
        <Button primary submit disabled={wish.trim() === '' || open.stage.at === 'preparing'}>
          Continue
        </Button>
        <span className="text-[12px] text-fg-muted">
          Next you see exactly what would be sent. Nothing is sent yet.
        </span>
      </Buttons>
    </form>
  );
}

function Preview({ preview, sending }: { preview: AiPreview; sending: boolean }) {
  const { model, to, removed } = preview;
  const careful = to === 'ollama' ? null : warning(to, model);
  return (
    <>
      <p className="leading-relaxed text-fg-muted">
        {to === 'ollama' ? (
          <>
            This text goes to <b className="font-medium text-fg">{model}</b> on this computer.
          </>
        ) : (
          <>
            This text goes to <b className="font-medium text-fg">{model}</b> at{' '}
            {to === 'claude' ? 'Anthropic' : COMPANIES[to].name}, over the internet.
          </>
        )}
        {careful !== null && ` ${careful}`}
      </p>
      <pre
        tabIndex={0}
        aria-label="Text to send"
        className="mt-2 max-h-[38vh] overflow-auto rounded-tab border border-line bg-chrome p-3 font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap select-text outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {preview.message}
      </pre>
      <details className="mt-2 text-[12px] text-fg-muted">
        <summary className="cursor-pointer rounded-control outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent">
          Lumen’s instructions, sent with every question
        </summary>
        <pre className="mt-1.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap select-text">
          {preview.instructions}
        </pre>
      </details>
      <p className="mt-2 text-[12px] leading-relaxed text-fg-muted">
        {removed > 0 &&
          `Lumen removed ${String(removed)} ${removed === 1 ? 'value that looks' : 'values that look'} secret. `}
        Lumen can’t recognise every secret, so read the text before you send it.
      </p>
      <Buttons>
        {sending ? (
          <>
            <Button autoFocus onClick={useAsk.getState().back}>
              Cancel
            </Button>
            <span role="status" className="flex items-center gap-1.5 text-fg-muted">
              <LoaderCircle size={13} aria-hidden className="animate-spin" /> Waiting for the answer
            </span>
          </>
        ) : (
          <>
            <Button primary autoFocus onClick={() => void useAsk.getState().send()}>
              Send
            </Button>
            {useAsk.getState().open?.question.kind === 'command' ? (
              <Back />
            ) : (
              <Button onClick={useAsk.getState().close}>Don’t send</Button>
            )}
          </>
        )}
      </Buttons>
    </>
  );
}

function Answer({ pane, answer }: { pane: number; answer: AiAnswer }) {
  const { dangers } = answer;
  const command = answer.command ?? null;
  const [found, setFound] = useState<CommandExplanation | null>();
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (command === null) return;
    let gone = false;
    void explained(pane, command).then((f) => {
      if (!gone) setFound(f);
    });
    return () => {
      gone = true;
    };
  }, [pane, command]);
  return (
    <>
      <p className="mb-2 text-[12px] text-fg-muted">
        AI answer from <b className="font-medium text-fg">{answer.model}</b>. It can be wrong, so
        check it before you use it.
      </p>
      <p className="mb-3 leading-relaxed whitespace-pre-line select-text">
        <Prose text={answer.explanation} />
      </p>
      {command !== null && (
        <>
          {dangers.map((danger) => (
            <div
              key={danger.id}
              role="alert"
              className="mb-3 flex gap-2 rounded-control bg-danger/10 px-3 py-2 leading-relaxed"
            >
              <ShieldAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-danger" />
              <span>
                <b className="font-medium">{danger.title}.</b> <Prose text={danger.why} />
              </span>
            </div>
          ))}
          <ExplainedCommand command={command} found={found} />
        </>
      )}
      {refused && <Problem>{NOT_INSERTED}</Problem>}
      <Buttons>
        {command !== null && (
          <Button
            primary
            autoFocus
            onClick={() => {
              if (focusedSession()?.insertCommand(command) === true) useAsk.getState().close();
              else setRefused(true);
            }}
          >
            <CornerDownLeft size={13} aria-hidden /> Put it at the prompt
          </Button>
        )}
        {useAsk.getState().open?.question.kind === 'command' && <Back />}
        {command !== null && <span className="text-[12px] text-fg-muted">It doesn’t run yet.</span>}
      </Buttons>
    </>
  );
}
