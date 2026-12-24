import { Check, ChevronRight, Flame } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { LessonInfo } from '../ipc/lessons';
import { nextLesson } from '../page/start';
import { useSettings } from '../store/settings';
import { useLessons } from './lessons';

const COURSES = [
  {
    id: 'claude',
    title: 'Claude Code from zero',
    about: 'You have never used a terminal or an AI: from what a file is to your own web page.',
  },
  {
    id: 'computer',
    title: 'How your computer works',
    about: 'You want to know what goes on inside. Take the first two lessons above before it.',
  },
  {
    id: null,
    title: 'The terminal',
    about: 'You want to work with commands: from finding your way to scripts of your own.',
  },
] as const;

/** The courses, and how far one is. */
export function LessonList() {
  const list = useLessons((s) => s.list);
  const first = useRef<HTMLDivElement>(null);
  const loaded = list !== null;
  const beginner = useSettings((s) => s.settings.skill === 'beginner');
  const going = useLessons((s) => s.current?.run.lesson);
  // Folded or unfolded by hand; else only the course to go on with is open.
  const [byHand, setByHand] = useState<Record<string, boolean>>({});
  // Opened by hand, so the keyboard starts here; starting a lesson moves it to the terminal.
  useEffect(() => {
    const find = (what: string) => first.current?.querySelector<HTMLElement>(what);
    if (loaded) (find('[data-next]') ?? find('button'))?.focus();
  }, [loaded]);
  if (!list) return null;
  const next = list.lessons.find((l) => l.id === going) ?? nextLesson(list.lessons, beginner);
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
          if (lessons.length === 0) return null;
          const open = byHand[title] ?? (next?.course ?? null) === id;
          const done = lessons.filter((l) => l.done === l.steps).length;
          return (
            <section key={title} aria-label={title} className="border-t border-line py-2">
              <h3>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => {
                    setByHand({ ...byHand, [title]: !open });
                  }}
                  className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-control px-2 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <ChevronRight
                    size={14}
                    aria-hidden
                    className={`shrink-0 text-fg-muted transition-transform ${open ? 'rotate-90' : ''}`}
                  />
                  <span className="flex-1 text-[13px] font-semibold">{title}</span>
                  <span className="text-[11px] text-fg-muted tabular-nums">
                    {`${String(done)} of ${String(lessons.length)} done`}
                  </span>
                </button>
              </h3>
              <p className="mb-1 pl-[22px] text-[12px] text-fg-muted">{about}</p>
              {open && (
                <ol className="-mx-2">
                  {lessons.map((lesson, i) => (
                    <li key={lesson.id}>
                      <Entry lesson={lesson} number={i + 1} next={lesson.id === next?.id} />
                    </li>
                  ))}
                </ol>
              )}
            </section>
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

function Entry(props: { lesson: LessonInfo; number: number; next: boolean }) {
  const { lesson, number, next } = props;
  const going = useLessons((s) => s.current?.run.lesson === lesson.id);
  const finished = lesson.done === lesson.steps;
  return (
    <button
      type="button"
      disabled={lesson.problem !== null}
      data-next={next || undefined}
      onClick={() => void useLessons.getState().take(lesson.id)}
      className="flex w-full items-start gap-3 rounded-control px-2 py-2 text-left outline-none enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent data-next:bg-accent-soft"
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
          {next && !going && !finished && (
            <span className="font-semibold text-accent">Next for you · </span>
          )}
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
