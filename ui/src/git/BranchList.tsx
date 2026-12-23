import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import { gitBranches, type Branch, type GitAction } from '../ipc/git';
import { Button, input } from '../workflows/ui';
import { PageHead, type PageProps } from './parts';
import { useGit } from './store';

/** Branches to go to, and a field that finds one or names a new one. */
export function BranchList({ pane, overview }: PageProps) {
  const { act, show, setError, busy } = useGit();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [name, setName] = useState('');
  const { root } = overview;
  useEffect(() => {
    let gone = false;
    gitBranches(pane, root).then(
      (list) => {
        if (!gone) setBranches(list);
      },
      (err: unknown) => {
        if (!gone) setError(errorMessage(err));
      },
    );
    return () => {
      gone = true;
    };
  }, [pane, root, setError]);
  const wanted = name.trim();
  const found = (branches ?? []).filter((b) => b.name.toLowerCase().includes(wanted.toLowerCase()));
  const isNew = wanted !== '' && branches !== null && !branches.some((b) => b.name === wanted);
  const go = async (action: GitAction): Promise<void> => {
    if (await act(action)) show({ page: 'files' });
  };
  return (
    <>
      <PageHead title="Branches" />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (isNew) void go({ type: 'createBranch', name: wanted });
        }}
        className="flex shrink-0 gap-2 p-3"
      >
        <input
          autoFocus
          aria-label="Find a branch, or name a new one"
          placeholder="Find a branch, or name a new one"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
          }}
          className={`min-w-0 flex-1 ${input}`}
        />
        <Button primary submit disabled={!isNew || busy}>
          Create
        </Button>
      </form>
      <ul aria-label="Branches" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {found.map((b) => (
          <li key={`${String(b.remote)} ${b.name}`}>
            <button
              type="button"
              aria-current={b.current}
              disabled={b.current || busy}
              onClick={() => void go({ type: 'switch', branch: b.name })}
              className="flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent-glow"
            >
              <Check
                size={13}
                aria-hidden
                className={`shrink-0 text-accent ${b.current ? '' : 'invisible'}`}
              />
              <span className="min-w-0 flex-1 truncate">{b.shown}</span>
              {b.current && <span className="text-fg-muted">you are here</span>}
              {b.remote && <span className="text-fg-muted">only on the server</span>}
            </button>
          </li>
        ))}
        {found.length === 0 && isNew && (
          <li className="px-4 py-2 text-fg-muted">
            No branch has this name. “Create” makes it from where you are now.
          </li>
        )}
      </ul>
    </>
  );
}
