import { describe, expect, it } from 'vitest';
import type { BuilderForm } from '../ipc/learn';
import { chosenFlags, filledFrom, matching, missing } from './builder';

const value = { required: true, files: false, folders: false, choices: [] };
const form: BuilderForm = {
  prefix: '',
  whole: true,
  words: ['git', 'commit'],
  subcommands: [],
  flags: [
    { names: ['-m', '--message'], about: 'Use the given message', value },
    { names: ['-a', '--all'], about: 'Stage all paths', value: null },
    { names: ['-S'], about: 'Sign it', value: { ...value, required: false } },
  ],
  argument: null,
  chosen: [
    { name: '-m', value: 'hi' },
    { name: '-S', value: '' },
  ],
  arguments: ['a'],
};

describe('the command builder', () => {
  it('starts from what is typed', () => {
    const filled = filledFrom(form);
    expect(chosenFlags(filled)).toEqual(form.chosen);
    expect(filled.args).toEqual(['a']);
  });

  it('knows which values are missing', () => {
    expect(missing(form, filledFrom(form))).toEqual([]);
    expect(missing(form, { flags: { '-m': '', '-S': '', '-a': '' }, args: [] })).toEqual(['-m']);
  });

  it('filters by name and description', () => {
    const names = (query: string) => matching(form.flags, query).map((f) => f.names[0]);
    expect(names('')).toHaveLength(3);
    expect(names('MESS given')).toEqual(['-m']);
    expect(names('--all')).toEqual(['-a']);
    expect(names('nope')).toEqual([]);
  });
});
