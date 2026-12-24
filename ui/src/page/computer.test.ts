import { expect, it } from 'vitest';
import { diskText, folderText, memoryText, upText, whereText } from './computer';

it('says sizes as people know them', () => {
  expect(memoryText(16 * 1024 ** 3)).toBe('16');
  expect(memoryText(9.84 * 1024 ** 3)).toBe('9.8');
  expect(diskText(49.7e9)).toBe('49');
  expect(diskText(4.26e9)).toBe('4.3');
});

it('says how long the computer has been on', () => {
  expect(upText(20)).toBe('1 minute');
  expect(upText(3 * 3600 + 6 * 60)).toBe('3 hours, 6 minutes');
  expect(upText(3600)).toBe('1 hour');
  expect(upText(34 * 86400 + 3600)).toBe('34 days, 1 hour');
});

it('shortens folders, with ~ only for the own one', () => {
  expect(folderText('/Users/ada', 'ada')).toBe('~');
  expect(folderText('/Users/ada/projects/weather', 'ada')).toBe('~/projects/weather');
  expect(folderText('/Users/ada/a/b/c/d', 'ada')).toBe('~/…/c/d');
  expect(folderText('/Users/adam/a', 'ada')).toBe('/Users/adam/a');
  expect(folderText('/home/ada/a', null)).toBe('/home/ada/a');
  expect(folderText('/root/a', 'root')).toBe('~/a');
  expect(folderText('/usr/local/share/man', 'ada')).toBe('…/share/man');
  expect(folderText('C:\\Users\\Ada\\a', 'ada')).toBe('~\\a');
  expect(folderText('/', 'ada')).toBe('/');
});

it('names person and computer only when it knows both', () => {
  const facts = { user: 'ada', host: 'studio', system: null, model: null, processor: null };
  expect(whereText({ ...facts, memory: 0, upFor: null })).toBe('ada@studio');
  expect(whereText({ ...facts, host: null, memory: 0, upFor: null })).toBeNull();
  expect(whereText(null)).toBeNull();
});
