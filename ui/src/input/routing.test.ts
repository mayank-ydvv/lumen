import { describe, expect, it } from 'vitest';
import {
  controlByte,
  MIN_ROOM,
  PromptOwner,
  REDRAW_MS,
  SETTLE_MS,
  type PromptFacts,
} from './routing';

const READY: PromptFacts = {
  enabled: true,
  prompt: 1,
  empty: true,
  typed: false,
  busy: false,
  altScreen: false,
  broadcast: false,
  room: 80,
};

/** An owner whose box has prompt 1, at time 1000. */
function boxed(): PromptOwner {
  const o = new PromptOwner();
  o.update(READY, 900);
  o.update(READY, 1000);
  expect(o.owner).toBe('box');
  return o;
}

describe('PromptOwner', () => {
  it('gives an empty prompt to the box after it settles', () => {
    const o = new PromptOwner();
    expect(o.owner).toBe('shell');
    expect(o.update(READY, 0)).toBe(SETTLE_MS);
    expect(o.owner).toBe('undecided');
    expect(o.update(READY, SETTLE_MS)).toBeNull();
    expect(o.owner).toBe('box');
  });

  it('leaves typed-ahead text with the shell', () => {
    const o = new PromptOwner();
    o.update(READY, 0);
    o.update({ ...READY, empty: false }, SETTLE_MS);
    expect(o.owner).toBe('shell');
    o.update(READY, 500); // the cursor went back to the start (Ctrl+A)
    expect(o.owner).toBe('shell');
  });

  it.each([
    ['a command runs', { busy: true }],
    ['the shell got a key', { typed: true }],
    ['a full-screen program starts', { altScreen: true }],
    ['the box is switched off', { enabled: false }],
    ['typing is broadcast', { broadcast: true }],
    ['the line is too short', { room: MIN_ROOM - 1 }],
  ] satisfies [string, Partial<PromptFacts>][])('goes to the shell for good when %s', (_, now) => {
    const o = boxed();
    o.update({ ...READY, ...now }, 1001);
    expect(o.owner).toBe('shell');
    o.update(READY, 5000);
    expect(o.owner).toBe('shell');
    o.update({ ...READY, prompt: 2 }, 6000);
    o.update({ ...READY, prompt: 2 }, 7000);
    expect(o.owner).toBe('box');
  });

  it('waits undecided until the box is ready, unless the shell gets a key first', () => {
    const o = new PromptOwner();
    o.update({ ...READY, enabled: false }, 0);
    o.update({ ...READY, enabled: false }, 1000);
    expect(o.owner).toBe('undecided');
    o.update(READY, 1001);
    expect(o.owner).toBe('box');

    const early = new PromptOwner();
    early.update({ ...READY, enabled: false }, 0);
    early.update({ ...READY, enabled: false, typed: true, empty: false }, 10);
    early.update(READY, 1000);
    expect(early.owner).toBe('shell');
  });

  it('survives a redraw but not a cursor that stays away', () => {
    const o = boxed();
    const away = { ...READY, empty: false };
    expect(o.update(away, 1000)).toBe(REDRAW_MS);
    o.update(READY, 1050);
    o.update(away, 1200);
    o.update(away, 1200 + REDRAW_MS - 1);
    expect(o.owner).toBe('box');
    o.update(away, 1200 + REDRAW_MS);
    expect(o.owner).toBe('shell');
  });

  it('keeps a released prompt with the shell', () => {
    const o = boxed();
    o.release();
    o.update(READY, 9000);
    expect(o.owner).toBe('shell');
  });
});

it('controlByte', () => {
  expect(controlByte('c')).toBe('\x03');
  expect(controlByte('T')).toBe('\x14');
  expect(controlByte('[')).toBe('\x1b');
  expect(controlByte('Enter')).toBeNull();
  expect(controlByte('é')).toBeNull();
});
