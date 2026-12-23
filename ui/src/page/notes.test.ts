import { describe, expect, it } from 'vitest';
import type { ExplainedPart } from '../ipc/learn';
import { LINE, noteLines, placeNotes, type NoteBox } from './notes';

const part = (
  kind: ExplainedPart['kind'],
  title: string,
  about: string,
  known = true,
): ExplainedPart => ({ kind, title, about, known, start: 0, end: 1 });
const text = (...parts: ExplainedPart[]) => noteLines(parts).map((l) => `${l.name}: ${l.about}`);

describe('noteLines', () => {
  it('says what the subcommand does, not the program, and leaves out plain arguments', () => {
    expect(
      text(
        part(
          'program',
          'npm',
          'Package manager. Some subcommands such as `install` have their own usage documentation.',
        ),
        part('subcommand', 'npm install', 'Install Node packages.'),
        part('argument', 'date-fns', 'The text given to `npm install`.'),
      ),
    ).toEqual(['npm install: Install Node packages.']);
    expect(
      text(
        part(
          'program',
          'git',
          'Version control. Some subcommands such as `add`, etc. have their own usage documentation.',
        ),
      ),
    ).toEqual(['git: Version control.']);
  });

  it('gives several options in one word a note each', () => {
    expect(
      text(
        part('program', 'ls', 'List directory contents.'),
        part(
          'flag',
          '-l -a',
          "`-l`: (The lowercase letter ``ell''.) List in long format\n`-a`: Also hidden files",
        ),
      ),
    ).toEqual(['ls: List directory contents.', '-l: List in long format', '-a: Also hidden files']);
  });

  it('keeps where output goes, and drops pipes and what Lumen doesn’t know', () => {
    expect(
      text(
        part('program', 'build.sh', 'Lumen has no description of it.', false),
        part('shell', '|', 'Hands the output on.'),
        part('program', 'npm', 'The same thing'),
        part('subcommand', 'npm test', 'This command is an alias of `npm run test`.'),
        part('shell', '>', 'Writes the output to `out`.'),
      ),
    ).toEqual(['npm test: The same as `npm run test`.', '>: Writes the output to `out`.']);
  });
});

describe('placeNotes', () => {
  const note = (anchor: number, lines: number, whole = false): NoteBox => ({
    anchor,
    natural: lines * LINE,
    least: whole ? Infinity : 2 * LINE,
  });

  it('puts notes beside their commands and cuts long ones to whole lines', () => {
    expect(placeNotes([note(10, 2), note(100, 9), note(200, 1)], 600)).toEqual([
      { top: 10, height: 2 * LINE },
      { top: 100, height: 4 * LINE },
      { top: 200, height: LINE },
    ]);
  });

  it('a fix is shown whole and moves the next note down', () => {
    const [fix, next] = placeNotes([note(10, 6, true), note(60, 1)], 600);
    expect(fix).toEqual({ top: 10, height: 6 * LINE });
    expect(next?.top).toBe(10 + 6 * LINE + 12);
  });

  it('stays inside the pane; without room for all, the newest are shown', () => {
    expect(placeNotes([note(190, 5, true)], 200)).toEqual([{ top: 105, height: 95 }]);
    const both = placeNotes([note(0, 5, true), note(50, 5, true)], 100);
    expect(both.map((p) => p.height)).toEqual([0, 95]);
  });

  it('never overlaps, whatever the notes', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 500; round++) {
      let y = 0;
      const notes = Array.from({ length: random(12) }, () =>
        note((y += random(120)), 1 + random(8), random(3) === 0),
      );
      const height = 100 + random(900);
      let free = 0;
      placeNotes(notes, height).forEach((p, i) => {
        if (p.height === 0) return;
        expect(p.top).toBeGreaterThanOrEqual(free);
        expect(p.top + p.height).toBeLessThanOrEqual(height);
        if (notes[i]?.least === Infinity) expect(p.height).toBe(notes[i].natural);
        free = p.top + p.height;
      });
    }
  });
});
