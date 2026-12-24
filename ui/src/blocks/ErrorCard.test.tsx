import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ErrorHelp } from '../ipc/errorHelp';
import type { BlockView, PaneStatus } from './blockView';
import { ErrorCard } from './ErrorCard';

const errorHelp = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<ErrorHelp | null>>());
vi.mock('../ipc/errorHelp', () => ({ errorHelp }));

const HELP: ErrorHelp = {
  title: 'No such command',
  help: 'Check the spelling.',
  fixes: [{ label: null, command: 'git status' }],
};

function fakeView() {
  let status: PaneStatus = {
    cwd: '/a',
    venv: null,
    block: null,
    exit: null,
    past: false,
    running: false,
    fullScreen: false,
    prompts: 1,
  };
  const chrome = {
    hover: null,
    sticky: null,
    prompt: { top: 10, line: 10, bottom: 30, boxed: false },
  };
  const blocks: { id: number; command: string; truncated: boolean }[] = [];
  const listeners = new Set<() => void>();
  const insert = vi.fn(() => true);
  let ended = 0;
  const nextPrompt = () =>
    act(async () => {
      status = { ...status, prompts: status.prompts + 1, past: status.prompts > ended };
      for (const l of listeners) l();
      await Promise.resolve();
    });
  return {
    insert,
    view: {
      model: { blocks },
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      status: () => status,
      snapshot: () => chrome,
      outputText: () => 'out',
      height: () => 500,
      insert,
    } as unknown as BlockView,
    /** The command ends, then the new prompt arrives: real shells send them apart. */
    finish: async (exit: number, truncated = false) => {
      await act(async () => {
        blocks.push({ id: blocks.length + 1, command: 'gti status', truncated });
        status = { ...status, exit, block: blocks.length, past: false };
        ended = status.prompts;
        for (const l of listeners) l();
        await Promise.resolve();
      });
      await nextPrompt();
    },
    emptyEnter: nextPrompt,
  };
}

describe('ErrorCard', () => {
  beforeEach(() => {
    errorHelp.mockReset().mockResolvedValue(HELP);
  });

  it('explains a failure and inserts a fix without running it', async () => {
    const { view, insert, finish } = fakeView();
    render(<ErrorCard view={view} pane={3} onClose={vi.fn()} />);
    await finish(0);
    expect(errorHelp).not.toHaveBeenCalled();
    await finish(127);
    expect(errorHelp).toHaveBeenCalledExactlyOnceWith(3, {
      command: 'gti status',
      exit: 127,
      output: 'out',
    });
    act(() => {
      screen.getByRole('button', { name: /git status/ }).click();
    });
    expect(insert).toHaveBeenCalledExactlyOnceWith('git status');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('goes away at the next prompt and does not come back', async () => {
    const { view, finish, emptyEnter } = fakeView();
    render(<ErrorCard view={view} pane={3} onClose={vi.fn()} />);
    await finish(127);
    expect(screen.getByRole('status')).toHaveTextContent('No such command');
    await emptyEnter();
    expect(screen.queryByRole('status')).toBeNull();
    expect(errorHelp).toHaveBeenCalledTimes(1);
  });

  it('keeps a cut-off command out of the question, and says when it cannot insert', async () => {
    const { view, insert, finish } = fakeView();
    insert.mockReturnValue(false);
    render(<ErrorCard view={view} pane={3} onClose={vi.fn()} />);
    await finish(1, true);
    expect(errorHelp).toHaveBeenCalledWith(3, expect.objectContaining({ command: null }));
    act(() => {
      screen.getByRole('button', { name: /git status/ }).click();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Clear what you typed');
  });
});
