import { ArrowLeft, RotateCcw } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { IconButton } from '../claude/parts';
import { Problem } from '../workflows/ui';
import { useLessons } from './lessons';
import { LessonView } from './LessonView';

/** The top of the Agent panel in a lesson: whether it is practice, and what to do now. */
export function PracticeTop({ run, real = false }: { run: string; real?: boolean }) {
  const lesson = useLessons((s) => s.current);
  const error = useLessons((s) => s.error);
  const box = useRef<HTMLDivElement>(null);
  const step = lesson?.step;
  useEffect(() => {
    box.current?.scrollTo({ top: 0 });
  }, [step]);
  return (
    <>
      <div className="flex shrink-0 items-center gap-1 border-b border-line bg-accent-soft py-1 pr-2 pl-2">
        <IconButton label="All lessons" onClick={useLessons.getState().leave}>
          <ArrowLeft size={15} aria-hidden />
        </IconButton>
        <p className="min-w-0 flex-1 leading-snug">
          <span className="font-medium">{real ? 'For real.' : 'Practice.'}</span>{' '}
          {real
            ? 'What you write here goes to Claude.'
            : 'The answers are prepared, and nothing is sent.'}
        </p>
        {lesson?.run.run === run && (
          <IconButton
            label="Start over"
            onClick={() => void useLessons.getState().start(lesson.run.lesson, true)}
          >
            <RotateCcw size={14} aria-hidden />
          </IconButton>
        )}
      </div>
      <div
        ref={box}
        className="max-h-[42%] min-h-36 shrink-0 overflow-y-auto border-b border-line px-4 py-3"
      >
        {error !== null && <Problem>{error}</Problem>}
        {lesson?.run.run === run && <LessonView key={run} current={lesson} />}
      </div>
    </>
  );
}
