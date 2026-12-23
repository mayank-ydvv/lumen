import type { GitAction, GitOverview } from '../ipc/git';
import { Button, input } from '../workflows/ui';
import { useGit } from './store';

export function CommitBox(props: {
  overview: GitOverview;
  act: (action: GitAction) => Promise<boolean>;
}) {
  const { message, amend, said, busy, setMessage, setAmend } = useGit();
  const { staged, conflicts, operation, last } = props.overview;
  const count = staged.length;
  // A merge can end without a change of its own.
  const something = count > 0 || amend || operation === 'merge';
  const ready = something && conflicts.length === 0 && message.trim() !== '' && !busy;
  const commit = (): void => {
    if (ready) void props.act({ type: 'commit', message, amend });
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        commit();
      }}
      className="shrink-0 border-t border-line p-3"
    >
      {said !== null && (
        <pre
          role="status"
          className="mb-2 max-h-28 overflow-auto rounded-control bg-chrome px-2.5 py-1.5 font-mono text-[11.5px] whitespace-pre-wrap text-fg-muted select-text"
        >
          {said}
        </pre>
      )}
      <textarea
        aria-label="Commit message"
        placeholder="What did you change, and why?"
        rows={3}
        value={message}
        onChange={(e) => {
          setMessage(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            commit();
          }
        }}
        className={`block w-full resize-none ${input}`}
      />
      <div className="mt-2 flex items-center gap-3">
        {last && operation === null ? (
          <label className="flex min-w-0 flex-1 items-center gap-1.5 text-fg-muted">
            <input
              type="checkbox"
              checked={amend}
              onChange={(e) => {
                setAmend(e.target.checked);
              }}
              className="accent-(--color-accent)"
            />
            <span className="truncate">Replace the last commit</span>
          </label>
        ) : (
          <span className="flex-1" />
        )}
        <Button primary submit disabled={!ready}>
          {busy ? 'Git is working…' : count > 0 ? `Commit ${String(count)}` : 'Commit'}
        </Button>
      </div>
      {amend && last?.pushed === true && (
        <p className="mt-2 text-warn">
          The last commit was already pushed. Replacing it can cause trouble for others who have it.
        </p>
      )}
    </form>
  );
}
