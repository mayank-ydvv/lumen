import { create } from 'zustand';
import type { BlockView } from '../blocks/blockView';
import { errorMessage, hasErrorCode } from '../ipc';
import {
  aiCancel,
  aiPrepare,
  aiSend,
  type AiAnswer,
  type AiPreview,
  type AiQuestion,
} from '../ipc/ai';
import { flushSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { focusedSession } from '../terminal/focused';
import { openSessions } from '../terminal/registry';

/** The core keeps the last 8 KB, after it took the secrets out of all of this. */
const MOST_OUTPUT = 32_768;

/** Where a question is on its way to an answer. Only `send` lets anything leave. */
export type Stage =
  | { at: 'writing' }
  | { at: 'preparing' }
  | { at: 'preview'; preview: AiPreview }
  | { at: 'sending'; preview: AiPreview }
  | { at: 'answer'; answer: AiAnswer }
  | { at: 'problem'; message: string; setup: boolean };

export interface Ask {
  /** The core's id of the pane it is about. */
  pane: number;
  question: AiQuestion;
  stage: Stage;
}

interface AskStore {
  open: Ask | null;
  /** Asks the core for the text to show. */
  prepare: () => Promise<void>;
  /** Sends the text on screen. */
  send: () => Promise<void>;
  /** Back to writing the question; stops a request. */
  back: () => void;
  setWish: (wish: string) => void;
  close: () => void;
}

/** What `stage` holds in the core until it is sent or dropped. */
function drop(stage: Stage): void {
  if (stage.at !== 'preview' && stage.at !== 'sending') return;
  aiCancel(stage.preview.id).catch((err: unknown) => {
    console.warn('[lumen] could not cancel:', err);
  });
}

const problem = (err: unknown): Stage => ({
  at: 'problem',
  message: errorMessage(err),
  setup: hasErrorCode(err, 'ai_setup') || hasErrorCode(err, 'ai_off'),
});

export const useAsk = create<AskStore>()((set, get) => {
  /** Moves on, unless the person went elsewhere while waiting: then `stage` is dropped. */
  const move = (from: Stage, stage: Stage): void => {
    const { open } = get();
    if (open?.stage === from) set({ open: { ...open, stage } });
    else drop(stage);
  };
  const enter = (stage: Stage): Stage => {
    const { open } = get();
    if (open) set({ open: { ...open, stage } });
    return stage;
  };
  return {
    open: null,
    prepare: async () => {
      const { open } = get();
      if (!open) return;
      const waiting = enter({ at: 'preparing' });
      try {
        await flushSettings(); // the core goes by the saved ones
        const preview = await aiPrepare(open.pane, shellOf(open.pane), open.question);
        move(waiting, { at: 'preview', preview });
      } catch (err) {
        move(waiting, problem(err));
      }
    },
    send: async () => {
      const stage = get().open?.stage;
      if (stage?.at !== 'preview') return;
      const waiting = enter({ at: 'sending', preview: stage.preview });
      try {
        move(waiting, { at: 'answer', answer: await aiSend(stage.preview.id) });
      } catch (err) {
        move(waiting, problem(err));
      }
    },
    back: () => {
      const { open, close } = get();
      if (!open) return;
      if (open.question.kind === 'failure') {
        close(); // nothing to write
        return;
      }
      drop(open.stage);
      enter({ at: 'writing' });
    },
    setWish: (wish) => {
      const { open } = get();
      if (open) set({ open: { ...open, question: { kind: 'command', wish } } });
    },
    close: () => {
      const { open } = get();
      if (open) drop(open.stage);
      set({ open: null });
    },
  };
});

function shellOf(pane: number): string {
  for (const [id, session] of openSessions) {
    if (session.ptyPane === pane) return useTabs.getState().panes[id]?.shell ?? '';
  }
  return '';
}

/** The focused pane, if AI can help there: never in SSH panes. `failed` is its block view
 * when the last command failed. */
export function askable(): { pane: number; failed?: BlockView } | null {
  const session = focusedSession();
  if (session?.ptyPane === undefined || session.isRemote) return null;
  const view = session.blocks;
  return { pane: session.ptyPane, ...(view && failure(view) && { failed: view }) };
}

/** Opens the panel to write what a command should do. */
export function askForCommand(pane: number): void {
  useAsk.setState({
    open: { pane, question: { kind: 'command', wish: '' }, stage: { at: 'writing' } },
  });
}

/** The last command of a pane as a question, if it failed. */
export function failure(view: BlockView): AiQuestion | null {
  const { block: newest, exit } = view.status();
  const block = view.model.blocks.at(-1);
  if (exit === null || exit === 0 || block?.id !== newest) return null;
  const output = view.outputText(block);
  return {
    kind: 'failure',
    command: block.truncated ? null : block.command,
    exit,
    output: output.slice(-MOST_OUTPUT),
    cut: output.length > MOST_OUTPUT,
  };
}

/** Opens the panel with the text that would be sent about the last failure. */
export function askWhyItFailed(pane: number, view: BlockView): void {
  const question = failure(view);
  if (!question) return;
  useAsk.setState({ open: { pane, question, stage: { at: 'writing' } } });
  void useAsk.getState().prepare();
}
