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
  return `Today, ${new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

/** One already begun first, else the first that isn't finished. O(n). */
export function nextLesson(
  lessons: readonly LessonInfo[],
  beginner: boolean,
): LessonInfo | undefined {
  const open = lessons.filter((l) => l.problem == null && l.done < l.steps);
  const begun = open.find((l) => l.done > 0);
  // Who knows the basics isn't sent to the course for beginners.
  return begun ?? open.find((l) => beginner || l.course == null) ?? open[0];
}

/** The same within the course for beginners. O(n). */
export const nextInCourse = (lessons: readonly LessonInfo[]): LessonInfo | undefined =>
  nextLesson(
    lessons.filter((l) => l.course != null),
    true,
  );
