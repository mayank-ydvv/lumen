import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockView, PaneStatus } from '../blocks/blockView';
import type { PaneContext } from '../ipc/context';
import { openSessions } from '../terminal/registry';
import type { TerminalSession } from '../terminal/session';
import { ContextBar } from './ContextBar';

const paneContext = vi.hoisted(() => vi.fn<(pane: number) => Promise<PaneContext>>());
vi.mock('../ipc/context', () => ({ paneContext }));

function fakeView(first: PaneStatus) {
  let status = first;
  const listeners = new Set<() => void>();
  return {
    view: {
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      status: () => status,
    } as unknown as BlockView,
    set: (next: Partial<PaneStatus>) => {
      status = { ...status, ...next };
      for (const l of listeners) l();
    },
  };
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(50));

describe('ContextBar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    paneContext.mockReset();
    openSessions.set('p', { ptyPane: 7 } as unknown as TerminalSession);
    return () => {
      vi.useRealTimers();
      openSessions.clear();
    };
  });

  it('reads the folder again at each prompt and drops the old folder at once', async () => {
    paneContext.mockResolvedValue({
      git: { name: 'main', detached: false, changes: { files: 3, ahead: 0, behind: 0 } },
      node: '22.0.0',
    });
    const { view, set } = fakeView({
      cwd: '/a/b/c',
      venv: '/a/b/c/.venv',
      block: 1,
      exit: 2,
      past: false,
      running: false,
      fullScreen: false,
      prompts: 1,
    });
    render(<ContextBar paneId="p" view={view} />);
    await settle();
    expect(paneContext).toHaveBeenCalledExactlyOnceWith(7);
    const bar = screen.getByRole('group').textContent;
    for (const part of ['…/b/c', 'main', '±3', 'py .venv', 'node 22.0.0', 'exit 2'])
      expect(bar).toContain(part);

    act(() => {
      set({ cwd: '/other', venv: null, exit: 0, prompts: 2 });
    });
    expect(screen.getByRole('group').textContent).toBe('/otherexit 0');
    await settle();
    expect(paneContext).toHaveBeenCalledTimes(2);
  });
});
