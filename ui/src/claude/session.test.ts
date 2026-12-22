import { describe, expect, it } from 'vitest';
import type { AgentEvent, Ask, Block } from '../ipc/agent';
import { rows } from './diffRows';
import { apply, MAX_ITEMS, newSession, sent, short, type AgentSession } from './session';

const start = (): AgentSession =>
  newSession({ id: 1, pane: 1, folder: '/work/proj', trusted: true, mode: 'ask' });
const play = (events: AgentEvent[], from = start()): AgentSession => events.reduce(apply, from);
const text = (t: string): Block => ({
  type: 'text',
  spans: [{ text: t, bold: false, italic: false, code: false, link: null }],
});
const card = { tool: 'Edit', kind: 'edit', title: 'a.txt', detail: '' } as const;
const tool = (id: string): AgentEvent => ({ type: 'tool', id, parent: null, card, diff: null });
const ask = (id: string): Ask => ({
  id,
  toolUse: 't',
  card,
  why: null,
  always: [],
  careful: false,
  hidden: false,
  body: { type: 'other', input: '{}', cut: false },
});

describe('a session', () => {
  it('joins text that arrives in pieces, and keeps only the last unfinished piece', () => {
    const s = play([
      { type: 'text', id: 7, add: [], tail: [text('Hel')] },
      { type: 'text', id: 7, add: [text('Hello')], tail: [text('Wor')] },
      { type: 'text', id: 7, add: [text('World')], tail: [] },
    ]);
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ blocks: [text('Hello'), text('World')], tail: [] });
  });

  it('is named after the first message only', () => {
    const s = sent(sent(start(), 'Fix the test\nplease'), 'And more');
    expect(start().title).toBe('proj');
    expect(s).toMatchObject({ title: 'Fix the test', working: true });
  });

  it('puts results on the right card, and takes marks that come before it', () => {
    const s = play([
      { type: 'undo', tool: 'b', point: 3, problem: null },
      tool('a'),
      tool('b'),
      { type: 'toolDone', id: 'a', ok: false, output: 'no', cut: false },
      { type: 'accepted', id: 'b' },
      { type: 'toolDone', id: 'gone', ok: true, output: '', cut: false },
    ]);
    expect(s.items).toMatchObject([
      { key: 'a', state: 'failed', output: 'no' },
      { key: 'b', state: 'running' },
    ]);
    expect(s.marks).toEqual({ b: { point: 3, accepted: true } });
  });

  it('drops open questions when a turn or the session ends', () => {
    const asked: AgentEvent[] = [
      { type: 'ask', ask: ask('1') },
      { type: 'ask', ask: ask('2') },
      { type: 'askGone', id: '1' },
    ];
    const s = play(asked);
    expect(s.asks.map((a) => a.id)).toEqual(['2']);
    const over = { type: 'turnDone', outcome: 'stopped', message: null, tokens: 5, cost: null };
    expect(apply(s, over as AgentEvent)).toMatchObject({ asks: [], working: false, tokens: 5 });
    expect(apply(s, { type: 'ended', error: 'boom' })).toMatchObject({
      asks: [],
      ended: { error: 'boom' },
    });
  });

  it('stays bounded, marks included', () => {
    const many = Array.from({ length: MAX_ITEMS + 10 }, (_, i): AgentEvent[] => [
      tool(`t${String(i)}`),
      { type: 'undo', tool: `t${String(i)}`, point: i, problem: null },
    ]);
    const s = play(many.flat());
    expect(s.items.length).toBeLessThanOrEqual(MAX_ITEMS);
    expect(s.items.length + s.dropped).toBe(MAX_ITEMS + 10);
    expect(Object.keys(s.marks)).toHaveLength(s.items.length);
  });

  it('writes numbers short', () => {
    expect([999, 1234, 48_200, 1_250_000].map(short)).toEqual(['999', '1.2k', '48k', '1.3M']);
  });
});

describe('rows', () => {
  const part = {
    type: 'part',
    part: 0,
    old: 3,
    new: 4,
    removed: ['a'],
    added: ['b', 'c'],
  } as const;

  it('keeps two columns level', () => {
    const chunk = { ...part, removed: [...part.removed], added: [...part.added] };
    expect(rows([chunk], true)[0]).toMatchObject({
      left: { numbers: [3, null], text: ['a', ''], count: 1 },
      right: { numbers: [4, 5], text: ['b', 'c'], count: 2 },
    });
    expect(rows([chunk], false)[0]).toMatchObject({ left: { numbers: [3], text: ['a'] } });
  });

  it('shows no number when the place in the file is unknown', () => {
    const row = rows([{ type: 'part', part: 0, old: 0, new: 0, removed: ['a'], added: [] }], true);
    expect(row[0]).toMatchObject({ left: { numbers: [null], count: 1 }, right: { count: 0 } });
  });
});
