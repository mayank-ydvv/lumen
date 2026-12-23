import { Play } from 'lucide-react';
import { useState } from 'react';
import { scriptsList, type ProjectFile, type ProjectScript } from '../ipc/tools';
import { runInPane } from '../tools/pane';
import { useLook } from '../tools/useLook';
import { Problem } from '../workflows/ui';

/** What the focused pane's project can run. A click runs the command in the terminal. */
export function ScriptsPanel() {
  const [seen] = useLook(scriptsList);
  const [error, setError] = useState<string | null>(null);
  if (seen.at === 'looking') return null;
  if (seen.at === 'problem') return <p className="p-4 text-fg-muted">{seen.message}</p>;
  if (seen.value.length === 0) {
    return (
      <p className="p-4 text-fg-muted">
        No scripts here. Lumen looks for a package.json, pyproject.toml or Cargo.toml in this folder
        and the ones above it.
      </p>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
      {error !== null && <Problem>{error}</Problem>}
      {seen.value.map((file) => (
        <FileScripts
          key={file.file}
          file={file}
          onRun={(command) => {
            setError(runInPane(command));
          }}
        />
      ))}
    </div>
  );
}

function FileScripts({ file, onRun }: { file: ProjectFile; onRun: (command: string) => void }) {
  const name = file.file.split(/[\\/]/).pop() ?? file.file;
  return (
    <section aria-label={name} className="mb-4">
      <h3 title={file.file} className="flex items-baseline gap-2 px-1 pb-1.5">
        <span className="font-medium">{name}</span>
        <span className="text-[12px] text-fg-muted">runs with {file.tool}</span>
      </h3>
      <ul>
        {file.scripts.map((script) => (
          <li key={script.command}>
            <ScriptButton script={script} onRun={onRun} />
          </li>
        ))}
      </ul>
      {file.leftOut > 0 && (
        <p className="px-1 pt-1.5 text-[12px] text-fg-muted">
          {file.leftOut === 1 ? '1 script isn’t' : `${String(file.leftOut)} scripts aren’t`} shown:
          there are too many, or a name could mean something else to the shell.
        </p>
      )}
    </section>
  );
}

function ScriptButton({
  script,
  onRun,
}: {
  script: ProjectScript;
  onRun: (command: string) => void;
}) {
  return (
    <button
      type="button"
      title={script.about === '' ? script.command : `${script.command}\n${script.about}`}
      onClick={() => {
        onRun(script.command);
      }}
      className="group flex w-full items-center gap-2.5 rounded-control px-1.5 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
    >
      <Play size={12} aria-hidden className="shrink-0 text-fg-faint group-hover:text-accent" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-[12.5px]">
          <span className="sr-only">Run </span>
          {script.command}
        </span>
        {script.about !== '' && (
          <span className="block truncate text-[12px] text-fg-muted">{script.about}</span>
        )}
      </span>
    </button>
  );
}
