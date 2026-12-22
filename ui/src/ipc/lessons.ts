/** Lessons: the core sets up the practice folder and checks every step. */
import {
  commands,
  events,
  type LessonInfo,
  type LessonList,
  type LessonProgress,
  type LessonRun,
  type LessonStep,
} from './bindings';

export type { LessonInfo, LessonList, LessonProgress, LessonRun, LessonStep };

export const lessonsList = (): Promise<LessonList> => commands.lessonsList();
/** Makes a new practice folder; its pane is opened with the profile `lesson:<run>`. */
export const lessonStart = (id: string): Promise<LessonRun> => commands.lessonStart(id);
export const onLessonProgress = (cb: (progress: LessonProgress) => void): Promise<() => void> =>
  events.lessonProgress.listen((event) => {
    cb(event.payload);
  });
