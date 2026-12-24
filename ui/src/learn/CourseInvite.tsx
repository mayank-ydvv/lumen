import { GraduationCap } from 'lucide-react';
import { useEffect } from 'react';
import { nextInCourse } from '../page/start';
import { useSettings } from '../store/settings';
import { Button } from '../workflows/ui';
import { useLessons } from './lessons';

/** The way into the course for beginners, at the first lesson that isn't finished. Nothing once
 * all are, or for who needs no hints. */
export function CourseInvite(props: { text: string; onTake: () => void }) {
  const pro = useSettings((s) => s.settings.skill === 'pro');
  const lessons = useLessons((s) => s.list?.lessons);
  const lesson = nextInCourse(lessons ?? [], 'claude');
  const first = lessons?.find((l) => l.course === 'claude');
  useEffect(() => {
    // Also when the list is there: what is done may have changed since.
    void useLessons.getState().load();
  }, []);
  if (pro || !lesson) return null;
  return (
    <section
      aria-label="Lessons for beginners"
      className="mt-4 rounded-control border border-line-strong p-3 leading-relaxed"
    >
      <h3 className="flex items-center gap-2 font-medium">
        <GraduationCap size={15} className="shrink-0 text-accent" aria-hidden /> New to this?
      </h3>
      <p className="mt-1 text-fg-muted">{props.text}</p>
      <div className="mt-2 flex">
        <Button
          onClick={() => {
            props.onTake();
            void useLessons.getState().take(lesson.id);
          }}
        >
          {lesson.id === first?.id && lesson.done === 0
            ? 'Start the first lesson'
            : `Go on with “${lesson.title}”`}
        </Button>
      </div>
    </section>
  );
}
