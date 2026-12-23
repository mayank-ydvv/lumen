import { useEffect, useState } from 'react';
import { DiffView } from '../claude/DiffView';
import { errorMessage } from '../ipc';
import { gitDiff, type GitDiff } from '../ipc/git';
import { Button } from '../workflows/ui';
import { PageHead, type PageProps } from './parts';
import { useGit } from './store';

/** What changed in one file, to stage or unstage as a whole or part by part. */
export function DiffPage(props: PageProps & { path: string; staged: boolean; wide: boolean }) {
  const { pane, overview, path, staged } = props;
  const { act, setError, busy } = useGit();
  const [shown, setShown] = useState<GitDiff | null>(null);
  // Again for each new look at the project: the file may have changed.
  useEffect(() => {
    let gone = false;
    gitDiff(pane, overview.root, path, staged).then(
      (diff) => {
        if (!gone) setShown((old) => (old && same(old, diff) ? old : diff));
      },
      (err: unknown) => {
        if (!gone) setError(errorMessage(err));
      },
    );
    return () => {
      gone = true;
    };
  }, [pane, overview, path, staged, setError]);
  const file = (staged ? overview.staged : overview.unstaged).find((f) => f.path === path);
  const paths = file?.from == null ? [path] : [path, file.from];
  const verb = staged ? 'Unstage' : 'Stage';
  return (
    <>
      <PageHead title={file?.shown ?? path}>
        <Button
          primary={!staged}
          disabled={busy}
          onClick={() => void act({ type: staged ? 'unstage' : 'stage', paths })}
        >
          {verb} file
        </Button>
      </PageHead>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {shown?.note != null && <p className="mb-2 text-fg-muted">{shown.note}</p>}
        {shown && shown.diff.chunks.length > 0 && (
          <DiffView
            diff={shown.diff}
            wide={props.wide}
            act={{
              label: `${verb} this part`,
              disabled: busy,
              onPart: (part) => {
                const { version } = shown;
                const type = staged ? 'unstageParts' : 'stageParts';
                void act({ type, path, version, parts: [part] });
              },
            }}
          />
        )}
      </div>
    </>
  );
}

const same = (a: GitDiff, b: GitDiff): boolean =>
  a.version !== '' && a.version === b.version && a.note === b.note;
