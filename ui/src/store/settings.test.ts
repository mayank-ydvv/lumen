import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../ipc';
import { commands } from '../ipc/bindings';
import { flushSettings, SAVE_DELAY_MS, useSettings } from './settings';

vi.mock('../ipc/bindings', () => ({
  commands: { settingsGet: vi.fn(), settingsSet: vi.fn(() => Promise.resolve(null)) },
}));
const settingsGet = vi.mocked(commands.settingsGet);
const settingsSet = vi.mocked(commands.settingsSet);

describe('settings store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSettings.setState({ settings: DEFAULT_SETTINGS });
    settingsSet.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads saved settings and derives theme and keymap', async () => {
    settingsGet.mockResolvedValue({ ...DEFAULT_SETTINGS, theme: 'sun', keymapPreset: 'vscode' });
    await useSettings.getState().load();
    const s = useSettings.getState();
    expect(s.theme.id).toBe('sun');
    expect([...s.keymap.values()]).toContain('splitRight');
  });

  it('keeps defaults when the core cannot load them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    settingsGet.mockRejectedValue(new Error('locked'));
    await useSettings.getState().load();
    expect(useSettings.getState().settings).toEqual(DEFAULT_SETTINGS);
  });

  it('applies changes at once and saves them once after a pause', () => {
    const { update } = useSettings.getState();
    update({ fontSize: 14 });
    update({ fontSize: 15 });
    expect(useSettings.getState().settings.fontSize).toBe(15);
    expect(settingsSet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(settingsSet).toHaveBeenCalledTimes(1);
    expect(settingsSet.mock.calls[0]?.[0].fontSize).toBe(15);
  });

  it('flush writes a pending change immediately', async () => {
    useSettings.getState().update({ theme: 'eclipse' });
    await flushSettings();
    expect(settingsSet).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SAVE_DELAY_MS);
    expect(settingsSet).toHaveBeenCalledTimes(1);
  });
});

it('high contrast is the same theme, raised, until it is switched off', () => {
  const { update } = useSettings.getState();
  update({ theme: 'sun', highContrast: true });
  const { theme } = useSettings.getState();
  expect(theme).toMatchObject({ id: 'sun', highContrast: true });
  update({ fontSize: 16 });
  expect(useSettings.getState().theme).toBe(theme); // nothing is drawn again for it
  update({ highContrast: false });
  expect(useSettings.getState().theme.highContrast).toBeUndefined();
});
