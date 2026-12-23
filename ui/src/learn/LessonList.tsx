import { Check, Flame } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { LessonInfo } from '../ipc/lessons';
import { useLessons } from './lessons';

const COURSES = [
  {
    id: 'claude',
    title: 'Claude Code from zero',
    about: 'Make a web page with an AI. You need no knowledge at all.',
  },
  { id: null, title: 'The terminal', about: 'Commands for every day.' },
] as const;

/** The courses, and how far one is. */
export function LessonList() {
  const list = useLessons((s) => s.list);
  const first = useRef<HTMLDivElement>(null);
  const loaded = list !== null;
  // Opened by hand, so the keyboard starts here; starting a lesson moves it to the terminal.
  useEffect(() => {
    if (loaded) first.current?.querySelector('button')?.focus();
  }, [loaded]);
  if (!list) return null;
  return (
    <>
      <div className="mb-3 flex items-center gap-4 text-fg-muted">
        <span>
          <span className="font-semibold text-fg tabular-nums">{list.xp}</span> XP
        </span>
        <span className="flex items-center gap-1" title="Days in a row with practice">
          <Flame size={13} aria-hidden className={list.streak > 0 ? 'text-accent' : ''} />
          <span className="font-semibold text-fg tabular-nums">{list.streak}</span>
          {list.streak === 1 ? 'day' : 'days'} in a row
        </span>
      </div>
      <div ref={first}>
        {COURSES.map(({ id, title, about }) => {
          const lessons = list.lessons.filter((l) => l.course === id);
          return (
            lessons.length > 0 && (
              <section key={title} aria-label={title} className="mb-4">
                <h3 className="text-[13px] font-semibold">{title}</h3>
                <p className="mb-1 text-[12px] text-fg-muted">{about}</p>
                <ol className="-mx-2">
                  {lessons.map((lesson, i) => (
                    <li key={lesson.id}>
                      <Entry lesson={lesson} number={i + 1} />
                    </li>
                  ))}
                </ol>
              </section>
            )
          );
        })}
      </div>
      <p className="mt-3 text-[12px] text-fg-faint">
        Lessons with commands open a tab in a practice folder of their own. It is a real terminal,
        so commands that leave the folder work on your real files.
      </p>
    </>
  );
}

function Entry({ lesson, number }: { lesson: LessonInfo; number: number }) {
  const going = useLessons((s) => s.current?.run.lesson === lesson.id);
  const finished = lesson.done === lesson.steps;
  return (
    <button
      type="button"
      disabled={lesson.problem !== null}
      onClick={() => void useLessons.getState().take(lesson.id)}
      className="flex w-full items-start gap-3 rounded-control px-2 py-2 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span
        aria-hidden
        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-[11px] tabular-nums ${finished ? 'border-accent bg-accent text-canvas' : 'border-line-strong text-fg-muted'}`}
      >
        {finished ? <Check size={12} strokeWidth={3} /> : number}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block font-medium ${lesson.problem === null ? '' : 'text-fg-muted'}`}>
          {lesson.title}
        </span>
        <span className="block text-[12px] text-fg-muted">{lesson.problem ?? lesson.about}</span>
        {lesson.plugin != null && (
          <span className="block text-[11px] text-fg-faint">From the plugin {lesson.plugin}</span>
        )}
        <span className="mt-0.5 block text-[11px] text-fg-faint tabular-nums">
          {going
            ? 'Going on now'
            : finished
              ? 'Done'
              : lesson.done > 0
                ? `${String(lesson.done)} of ${String(lesson.steps)} steps`
                : `${String(lesson.steps)} steps, about ${String(lesson.minutes)} minutes`}
        </span>
      </span>
    </button>
  );
}
