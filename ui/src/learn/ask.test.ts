import { beforeEach, expect, it, vi } from 'vitest';
import type { BlockView } from '../blocks/blockView';
import type { AiAnswer, AiPreview } from '../ipc/ai';
import { askForCommand, askWhyItFailed, failure, useAsk } from './ask';

const { aiPrepare, aiSend, aiCancel } = vi.hoisted(() => ({
  aiPrepare: vi.fn(),
  aiSend: vi.fn(),
  aiCancel: vi.fn(() => Promise.resolve()),
}));
vi.mock('../ipc/ai', () => ({ aiPrepare, aiSend, aiCancel }));

const preview: AiPreview = {
  id: 7,
  model: 'M',
  to: 'claude',
  instructions: 'i',
  message: 'm',
  removed: 0,
};
const answer: AiAnswer = { command: 'ls', explanation: 'x', model: 'M', dangers: [] };
const stage = () => useAsk.getState().open?.stage;

function view(exit: number | null, output = 'out', truncated = false): BlockView {
  return {
    status: () => ({ block: 1, exit, past: false }),
    model: { blocks: [{ id: 1, command: 'gti', truncated }] },
    outputText: () => output,
  } as unknown as BlockView;
}

beforeEach(() => {
  vi.clearAllMocks();
  useAsk.setState({ open: null });
  aiPrepare.mockResolvedValue(preview);
  aiSend.mockResolvedValue(answer);
});

it('sends nothing before the text was shown and Send pressed', async () => {
  askForCommand(3);
  useAsk.getState().setWish('list files');
  await useAsk.getState().send();
  expect(aiSend).not.toHaveBeenCalled();

  await useAsk.getState().prepare();
  expect(aiPrepare).toHaveBeenCalledWith(3, '', { kind: 'command', wish: 'list files' });
  expect(stage()).toEqual({ at: 'preview', preview });
  expect(aiSend).not.toHaveBeenCalled();

  await useAsk.getState().send();
  expect(aiSend).toHaveBeenCalledExactlyOnceWith(7);
  expect(stage()).toEqual({ at: 'answer', answer });
});

it('stops the request when closed, and ignores what comes later', async () => {
  let arrive: (a: AiAnswer) => void = () => undefined;
  aiSend.mockReturnValue(new Promise<AiAnswer>((resolve) => (arrive = resolve)));
  askForCommand(3);
  await useAsk.getState().prepare();
  const sending = useAsk.getState().send();
  useAsk.getState().close();
  expect(aiCancel).toHaveBeenCalledWith(7);
  askForCommand(3);
  arrive(answer);
  await sending;
  expect(stage()).toEqual({ at: 'writing' });
});

it('forgets a text that was prepared too late', async () => {
  askForCommand(3);
  const preparing = useAsk.getState().prepare();
  useAsk.getState().close();
  await preparing;
  expect(useAsk.getState().open).toBeNull();
  expect(aiCancel).toHaveBeenCalledWith(7);
});

it('says when the settings need a visit', async () => {
  aiPrepare.mockRejectedValue({ code: 'ai_setup', message: 'Add your key.' });
  askForCommand(3);
  await useAsk.getState().prepare();
  expect(stage()).toEqual({ at: 'problem', message: 'Add your key.', setup: true });
});

it('asks about a failure only when there is one', () => {
  expect(failure(view(0))).toBeNull();
  expect(failure(view(null))).toBeNull();
  expect(failure(view(127))).toEqual({
    kind: 'failure',
    command: 'gti',
    exit: 127,
    output: 'out',
    cut: false,
  });
  expect(failure(view(1, 'x'.repeat(40_000), true))).toMatchObject({ command: null, cut: true });
  askWhyItFailed(3, view(0));
  expect(useAsk.getState().open).toBeNull();
});
