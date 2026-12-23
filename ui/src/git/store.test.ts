import { describe, expect, it, vi } from 'vitest';
import { gitOverview, type GitOverview } from '../ipc/git';
import { stillThere, useGit } from './store';

vi.mock('../ipc/git', () => ({ gitOverview: vi.fn(), gitAct: vi.fn() }));
vi.mock('../terminal/focused', () => ({
  focusedSession: () => ({ ptyPane: 1, isRemote: false }),
}));

const overview: GitOverview = {
  root: '/p',
  name: 'main',
  detached: false,
  upstream: null,
  ahead: 0,
  behind: 0,
  staged: [{ path: 'a', shown: 'a', from: null, state: 'new' }],
  unstaged: [],
  conflicts: [],
  more: 0,
  operation: null,
  message: null,
  last: { message: 'Last one', pushed: false },
  commands: { push: null, pull: null, proceed: null, abort: null },
};

describe('the Git panel’s state', () => {
  it('leaves a page whose file is gone from its list', () => {
    expect(stillThere({ page: 'diff', path: 'a', staged: true }, overview)).toBe(true);
    expect(stillThere({ page: 'diff', path: 'a', staged: false }, overview)).toBe(false);
    expect(stillThere({ page: 'conflict', path: 'a' }, overview)).toBe(false);
    expect(stillThere({ page: 'branches' }, overview)).toBe(true);
  });

  it('offers the last message for a commit that replaces it, and never drops a typed one', () => {
    useGit.setState({ place: { at: 'ready', pane: 1, overview }, message: '', amend: false });
    const { setAmend, setMessage } = useGit.getState();
    setAmend(true);
    expect(useGit.getState().message).toBe('Last one');
    setAmend(false);
    expect(useGit.getState().message).toBe('');
    setMessage('mine');
    setAmend(true);
    setAmend(false);
    expect(useGit.getState().message).toBe('mine');
  });

  it('drops the last commit’s result when a merge begins', async () => {
    const said = '[main 1a2b3c4] Mine';
    useGit.setState({ place: { at: 'ready', pane: 1, overview }, message: '', said });
    vi.mocked(gitOverview).mockResolvedValueOnce(overview);
    await useGit.getState().look();
    expect(useGit.getState().said).toBe(said);
    const merging: GitOverview = { ...overview, operation: 'merge', message: 'Merge x' };
    vi.mocked(gitOverview).mockResolvedValueOnce(merging);
    await useGit.getState().look();
    expect(useGit.getState()).toMatchObject({ said: null, message: 'Merge x' });
  });
});
