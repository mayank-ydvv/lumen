import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconButton } from '../claude/parts';
import type { FileState } from '../ipc/git';
import { useGit } from './store';

export interface PageProps {
  pane: number;
  overview: import('../ipc/git').GitOverview;
}

/** The row above a page that was opened from the file lists. */
export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1.5">
      <IconButton
        label="Back to the files"
        onClick={() => {
          useGit.getState().show({ page: 'files' });
        }}
      >
        <ArrowLeft size={15} aria-hidden />
      </IconButton>
      <h3 title={title} className="min-w-0 flex-1 truncate font-medium">
        {title}
      </h3>
      {children}
    </div>
  );
}

const STATES: Record<FileState, { letter: string; label: string; tone: string }> = {
  new: { letter: 'N', label: 'new', tone: 'text-ok' },
  changed: { letter: 'C', label: 'changed', tone: 'text-warn' },
  deleted: { letter: 'D', label: 'deleted', tone: 'text-danger' },
  renamed: { letter: 'R', label: 'renamed', tone: 'text-warn' },
  kind: { letter: 'L', label: 'became or was a link', tone: 'text-warn' },
};

export function StateMark({ state }: { state: FileState }) {
  const { letter, label, tone } = STATES[state];
  return (
    <span title={label} className={`w-3 shrink-0 text-center font-mono font-semibold ${tone}`}>
      <span aria-hidden>{letter}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
