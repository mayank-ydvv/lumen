import { describe, expect, it } from 'vitest';
import { folderName, gitText, lessonAfter, nextInCourse, nextLesson, usedText } from './start';

const changes = (files: number) => ({ files, ahead: 0, behind: 0 });

describe('start page', () => {
  it('names folders and says how their project is', () => {
    expect(folderName('/Users/ada/projects/lumen')).toBe('lumen');
    expect(folderName('C:\\work\\site\\')).toBe('site');
    expect(gitText(null)).toBe('Not a Git project');
    expect(gitText({ name: 'main', detached: false, changes: changes(0) })).toBe(
      'main, no changes',
    );
    expect(gitText({ name: 'main', detached: false, changes: changes(1) })).toBe('main, 1 change');
    expect(gitText({ name: 'main', detached: false, changes: null })).toBe('main');
  });

  it('gives the time only for today', () => {
    const now = new Date(2026, 11, 23, 18, 0).getTime();
    expect(usedText(new Date(2026, 11, 23, 14, 20).getTime(), now)).toMatch(/^Today, .*20/);
    expect(usedText(new Date(2026, 11, 22, 23, 59).getTime(), now)).toBe('Yesterday');
  });

  it('offers the lesson already begun, else the first open one that works here', () => {
    const lesson = (id: string, done: number, problem: string | null = null) => ({
      ...{
        id,
        title: id,
        about: '',
        minutes: 5,
        steps: 3,
        plugin: null,
        course: null as string | null,
        terminal: true,
        optional: false,
      },
      ...{ done, problem },
    });
    const next = (...l: ReturnType<typeof lesson>[]) => nextLesson(l, true)?.id;
    expect(next(lesson('a', 3), lesson('b', 0, 'no'), lesson('c', 0), lesson('d', 0))).toBe('c');
    expect(next(lesson('a', 0), lesson('b', 2))).toBe('b');
    expect(next(lesson('a', 3))).toBeUndefined();

    const course = { ...lesson('zero', 0), course: 'claude' };
    expect(nextLesson([course, lesson('a', 0)], true)?.id).toBe('zero');
    expect(nextLesson([course, lesson('a', 0)], false)?.id).toBe('a');
    expect(nextLesson([course, lesson('a', 3)], false)?.id).toBe('zero');

    const second = { ...lesson('one', 0), course: 'claude' };
    const inCourse = (...l: ReturnType<typeof lesson>[]) => nextInCourse(l, 'claude')?.id;
    expect(inCourse(course, second, lesson('a', 1))).toBe('zero');
    expect(inCourse({ ...course, done: 3 }, second)).toBe('one');
    expect(inCourse({ ...course, done: 3 }, lesson('a', 0))).toBeUndefined();

    // Whoever began with another course stays in it.
    expect(next(course, lesson('a', 3), lesson('b', 0))).toBe('b');

    // One that needs an account is suggested last, unless it was begun.
    const real = { ...lesson('real', 0), course: 'claude', optional: true };
    expect(nextLesson([real, lesson('a', 0)], true)?.id).toBe('a');
    expect(nextLesson([real, lesson('a', 3)], true)?.id).toBe('real');
    expect(nextLesson([{ ...real, done: 1 }, lesson('a', 0)], true)?.id).toBe('real');

    const after = (id: string, ...l: ReturnType<typeof lesson>[]) => lessonAfter(l, id)?.id;
    expect(after('zero', course, second, lesson('a', 0))).toBe('one');
    expect(after('one', course, second, lesson('a', 0))).toBe('zero');
    expect(after('one', { ...course, done: 3 }, second, lesson('a', 0))).toBe('a');
    expect(after('a', { ...course, done: 3 }, lesson('a', 0))).toBeUndefined();
  });
});
