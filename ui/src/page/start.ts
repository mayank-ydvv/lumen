/** Words on the start page. */
import { dayLabel } from '../history/rows';
import type { RecentFolder } from '../ipc/history';
import type { LessonInfo } from '../ipc/lessons';

export const folderName = (path: string): string =>
  path
    .split(/[\\/]/)
    .filter((part) => part !== '')
    .at(-1) ?? path;

/** `main, 3 changes` */
export function gitText(git: RecentFolder['git']): string {
  if (!git) return 'Not a Git project';
  const files = git.changes?.files;
  if (files === undefined) return git.name;
  if (files === 0) return `${git.name}, no changes`;
  return `${git.name}, ${files === 1 ? '1 change' : `${String(files)} changes`}`;
}

/** `Today, 14:20`, `Yesterday`, `Monday`, `3 Dec` */
export function usedText(at: number, now: number): string {
  const day = dayLabel(at, now);
  if (day !== 'Today') return day;
  return `Today, ${new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/** One already begun first, then the first unfinished one of a course already begun, then the
 * first unfinished one. One that needs an account comes after all others. O(n). */
export function nextLesson(
  lessons: readonly LessonInfo[],
  beginner: boolean,
): LessonInfo | undefined {
  const unfinished = lessons.filter((l) => l.problem == null && l.done < l.steps);
  const begun = unfinished.find((l) => l.done > 0);
  const open = unfinished.filter((l) => !l.optional);
  const courses = new Set(lessons.filter((l) => l.done > 0).map((l) => l.course));
  const goingOn = open.find((l) => courses.has(l.course));
  // Who knows the basics isn't sent to the courses for beginners.
  return (
    begun ?? goingOn ?? open.find((l) => beginner || l.course == null) ?? open[0] ?? unfinished[0]
  );
}

/** The same within one course. O(n). */
export const nextInCourse = (
  lessons: readonly LessonInfo[],
  course: string | null,
): LessonInfo | undefined =>
  nextLesson(
    lessons.filter((l) => l.course === course),
    true,
  );

/** What to take after `id`: the next one that isn't finished in its course, looking on from there
 * first, else whatever is next anywhere. O(n). */
export function lessonAfter(lessons: readonly LessonInfo[], id: string): LessonInfo | undefined {
  const at = lessons.findIndex((l) => l.id === id);
  const course = lessons[at]?.course ?? null;
  const open = (l: LessonInfo): boolean =>
    l.id !== id && l.problem == null && l.done < l.steps && l.course === course;
  return (
    lessons.slice(at + 1).find(open) ??
    lessons.find(open) ??
    nextLesson(
      lessons.filter((l) => l.id !== id),
      true,
    )
  );
}
