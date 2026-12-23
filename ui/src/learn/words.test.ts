import { expect, it } from 'vitest';
import { findWords } from './words';

const word = (name: string, ...also: string[]) => ({ word: name, also, means: `${name}!` });
const words = [word('file', 'files'), word('Claude'), word('Claude Code')];
const found = (text: string, except: string[] = []) =>
  findWords(text, words, except).map((p) => (p.word ? [p.word.word, p.text] : p.text));

it('marks the first use of a word, in any form', () => {
  expect(found('Files hold text. A file is small.')).toEqual([
    ['file', 'Files'],
    ' hold text. A file is small.',
  ]);
  expect(found('A profile')).toEqual(['A profile']);
  expect(found('')).toEqual(['']);
});

it('prefers the longer name and leaves out what the step explains itself', () => {
  expect(found('Claude Code is Claude with files', ['file'])).toEqual([
    ['Claude Code', 'Claude Code'],
    ' is ',
    ['Claude', 'Claude'],
    ' with files',
  ]);
});
