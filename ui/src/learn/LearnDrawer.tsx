import { ArrowLeft, RotateCcw, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { focusedSession } from '../terminal/focused';
import { Problem } from '../workflows/ui';
import { LessonList } from './LessonList';
import { LessonView } from './LessonView';
import { useLessons } from './lessons';

/** Lessons, beside the terminal so both stay in view and usable. */
export function LearnDrawer() {
  const { open, listing, error, close } = useLessons();
  const lesson = useLessons((s) => s.current);
  if (!open) return null;
  // Lessons in the Agent panel show their steps there.
  const current = listing || lesson?.run.panel === true ? null : lesson;
  return (
    <aside
      data-region="panel"
      aria-label="Lessons"
      className="flex w-[330px] shrink-0 flex-col overflow-hidden rounded-panel border border-line bg-canvas text-ui text-fg animate-[fade-in_140ms_ease-out]"
    >
      <header className="flex items-center gap-1.5 border-b border-line py-2 pr-2 pl-4">
        {current && (
          <IconButton label="All lessons" onClick={useLessons.getState().leave}>
            <ArrowLeft size={15} aria-hidden />
          </IconButton>
        )}
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {current ? current.run.title : 'Lessons'}
        </h2>
        {current && (
          <IconButton
            label="Start over"
            onClick={() => void useLessons.getState().start(current.run.lesson, true)}
          >
            <RotateCcw size={14} aria-hidden />
          </IconButton>
        )}
        <IconButton
          label="Close lessons"
          onClick={() => {
            close();
            focusedSession()?.focus();
          }}
        >
          <X size={15} aria-hidden />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {error !== null && <Problem>{error}</Problem>}
        {current ? <LessonView key={current.run.run} current={current} /> : <LessonList />}
      </div>
    </aside>
  );
}

function IconButton(props: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      className="rounded-control p-1 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
    >
      {props.children}
    </button>
  );
}
