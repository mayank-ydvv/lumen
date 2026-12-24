import { useEffect } from 'react';
import type { LessonInfo } from '../ipc/lessons';
import { inPanel, useLessons } from '../learn/lessons';
import { useSettings } from '../store/settings';
import { nextLesson } from './start';

/** The first lesson that isn't finished, unless the open list or lesson says it already. */
export function useNextLesson(): LessonInfo | undefined {
  const beginner = useSettings((s) => s.settings.skill === 'beginner');
  const lesson = useLessons((s) => nextLesson(s.list?.lessons ?? [], beginner));
  const open = useLessons((s) => s.open || inPanel(s.current));
  useEffect(() => {
    if (useLessons.getState().list === null) void useLessons.getState().load();
  }, []);
  return open ? undefined : lesson;
}
