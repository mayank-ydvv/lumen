import { useCallback } from 'react';
import { typeInPane, useFocusedPane } from '../tools/pane';
import { Button, Problem } from '../workflows/ui';
import { BranchList } from './BranchList';
import { ConflictPage } from './ConflictPage';
import { DiffPage } from './DiffPage';
import { FileLists } from './FileLists';
import { useGit } from './store';

/** What changed in the focused pane's project, and the next commit. */
export function GitPanel({ wide }: { wide: boolean }) {
  const { place, view, error, setError } = useGit();
  useFocusedPane(
    useCallback(() => {
      void useGit.getState().look();
    }, []),
  );
  if (place.at === 'looking') return null;
  if (place.at === 'problem') {
    return (
      <div className="p-4">
        <p className="text-fg-muted">{place.message}</p>
        {place.none && (
          <div className="mt-3">
            <Button
              onClick={() => {
                setError(typeInPane('git init'));
              }}
            >
              Type git init in the terminal
            </Button>
            <p className="mt-2 text-fg-muted">
              This makes the folder a Git project, so that you can save versions of it.
            </p>
          </div>
        )}
        {error !== null && <Problem>{error}</Problem>}
      </div>
    );
  }
  const { pane, overview } = place;
  const shared = { pane, overview };
  return (
    <>
      {error !== null && (
        <div className="max-h-[40%] shrink-0 overflow-y-auto px-3 pb-1 whitespace-pre-wrap select-text">
          <Problem>{error}</Problem>
        </div>
      )}
      {view.page === 'files' && <FileLists {...shared} />}
      {view.page === 'branches' && <BranchList {...shared} />}
      {view.page === 'diff' && (
        <DiffPage key={`${String(view.staged)} ${view.path}`} {...shared} {...view} wide={wide} />
      )}
      {view.page === 'conflict' && <ConflictPage key={view.path} {...shared} path={view.path} />}
    </>
  );
}
