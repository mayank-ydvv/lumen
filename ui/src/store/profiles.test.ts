import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Profile } from '../ipc';
import { DEFAULT_THEME } from '../themes';
import { envToText, newProfileId, paneLook, parseEnv } from './profiles';

const base = { theme: DEFAULT_THEME, settings: DEFAULT_SETTINGS };
const profile = (over: Partial<Profile>): Profile => ({
  id: 'work',
  name: 'Work',
  program: null,
  args: [],
  cwd: null,
  env: [],
  theme: null,
  fontSize: null,
  rawInput: false,
  ...over,
});

describe('profiles', () => {
  it('applies a profile theme and font size over the app settings', () => {
    const look = paneLook('work', base, [profile({ theme: 'nord', fontSize: 16 })]);
    expect(look.theme.id).toBe('nord');
    expect(look.settings.fontSize).toBe(16);
    expect(look.settings.cursorStyle).toBe(DEFAULT_SETTINGS.cursorStyle);
  });

  it('uses the default profile when the pane names none, else the app look', () => {
    const withDefault = { ...base, settings: { ...DEFAULT_SETTINGS, defaultProfile: 'work' } };
    expect(paneLook(undefined, withDefault, [profile({ theme: 'dracula' })]).theme.id).toBe(
      'dracula',
    );
    expect(paneLook(undefined, base, [profile({ theme: 'dracula' })])).toBe(base);
    expect(paneLook('zsh', base, [])).toBe(base); // a shell id, not a profile
  });

  it('parses KEY=value lines and round-trips them', () => {
    const env = parseEnv('NODE_ENV=dev\n  PATH_EXTRA = /opt/bin=x\nhalf\n1BAD=no\n=empty');
    expect(env).toEqual([
      { name: 'NODE_ENV', value: 'dev' },
      { name: 'PATH_EXTRA', value: ' /opt/bin=x' },
    ]);
    expect(parseEnv(envToText(env))).toEqual(env);
  });

  it('makes unique ids', () => {
    expect(newProfileId([])).toBe('profile-1');
    expect(newProfileId([profile({ id: 'profile-2' })])).toBe('profile-3');
    expect(newProfileId([profile({ id: 'profile-2' }), profile({ id: 'profile-3' })])).toBe(
      'profile-4',
    );
  });
});
