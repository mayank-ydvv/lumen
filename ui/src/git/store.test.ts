import { describe, expect, it } from 'vitest';
import type { GitOverview } from '../ipc/git';
import { stillThere, useGit } from './store';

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
});
