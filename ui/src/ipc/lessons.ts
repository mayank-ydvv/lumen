/** Lessons: the core sets up the practice folder and checks every step. */
import {
  commands,
  events,
  type LessonInfo,
  type LessonLink,
  type LessonList,
  type LessonProgress,
  type LessonRun,
  type LessonStep,
  type LessonTodo,
  type LessonWord,
} from './bindings';

export type {
  LessonInfo,
  LessonLink,
  LessonList,
  LessonProgress,
  LessonRun,
  LessonStep,
  LessonTodo,
  LessonWord,
};

export const lessonsList = (): Promise<LessonList> => commands.lessonsList();
/** Makes a new practice folder; its pane is opened with the profile `lesson:<run>`. A lesson
 * without commands goes on where it was left, unless `again`. */
export const lessonStart = (id: string, again: boolean): Promise<LessonRun> =>
  commands.lessonStart(id, again);
/** On from a step that is read, or answered with the option `choice`. */
export const lessonNext = (run: string, choice: number | null): Promise<LessonProgress> =>
  commands.lessonNext(run, choice);
/** Opens the page the current step is about in the browser, and goes on. */
export const lessonOpen = (run: string): Promise<LessonProgress> => commands.lessonOpen(run);
/** Looks whether the current step, one that is for real, is done, and goes on if it is. */
export const lessonLook = (run: string): Promise<LessonProgress> => commands.lessonLook(run);
export const onLessonProgress = (cb: (progress: LessonProgress) => void): Promise<() => void> =>
  events.lessonProgress.listen((event) => {
    cb(event.payload);
  });
