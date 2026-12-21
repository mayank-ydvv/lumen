import { describe, expect, it } from 'vitest';
import type { HistoryItem } from '../ipc/history';
import { dayLabel, historyRows, shortFolder, visibleRange } from './rows';

const NOW = new Date(2026, 11, 21, 15, 0).getTime();
const at = (daysAgo: number, hour = 10) => new Date(2026, 11, 21 - daysAgo, hour).getTime();
const item = (id: number, startedAt: number): HistoryItem => ({
  id,
  command: `c${String(id)}`,
  truncated: false,
  cwd: null,
  startedAt,
  endedAt: startedAt,
  exitCode: 0,
  outputSize: 0,
});

describe('dayLabel', () => {
  it('reads as a person would say it', () => {
    expect(dayLabel(at(0, 1), NOW)).toBe('Today');
    expect(dayLabel(at(1, 23), NOW)).toBe('Yesterday');
    expect(dayLabel(at(3), NOW)).toBe(
      new Date(at(3)).toLocaleDateString(undefined, { weekday: 'long' }),
    );
    expect(dayLabel(at(400), NOW)).toContain('2025');
  });
});

describe('historyRows', () => {
  it('puts a heading wherever the day changes', () => {
    const rows = historyRows(
      [item(5, at(0)), item(4, at(0, 9)), item(3, at(1)), item(2, at(9))],
      NOW,
    );
    expect(rows.map((r) => (r.kind === 'day' ? r.label : r.item.id))).toEqual([
      'Today',
      5,
      4,
      'Yesterday',
      3,
      dayLabel(at(9), NOW),
      2,
    ]);
    expect(rows[4]).toMatchObject({ kind: 'item', index: 2 });
  });
});

describe('visibleRange', () => {
  it('covers the viewport plus overscan, clamped to the list', () => {
    expect(visibleRange(0, 300, 30, 1000, 5)).toEqual({ start: 0, end: 15 });
    expect(visibleRange(3000, 300, 30, 1000, 5)).toEqual({ start: 95, end: 115 });
    expect(visibleRange(29_000, 300, 30, 1000, 5)).toEqual({ start: 961, end: 982 });
    expect(visibleRange(29_800, 300, 30, 1000, 5)).toEqual({ start: 988, end: 1000 });
  });
});

describe('shortFolder', () => {
  it('keeps the last two parts', () => {
    expect(shortFolder('/Users/me/projects/lumen/ui')).toBe('…/lumen/ui');
    expect(shortFolder('C:\\Users\\me\\code')).toBe('…/me/code');
    expect(shortFolder('/tmp')).toBe('/tmp');
    expect(shortFolder(null)).toBe('');
  });
});
