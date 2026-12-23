import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { commands } from '../ipc/bindings';
import { watchWindowErrors } from '../ipc/about';
import { CrashScreen } from './CrashScreen';

vi.mock('../ipc/bindings', () => ({
  commands: {
    windowError: vi.fn(() => Promise.resolve()),
    appRestart: vi.fn(() => Promise.resolve()),
  },
}));

const noted = vi.mocked(commands.windowError);

it('offers a restart instead of an empty window, and notes the error', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const Broken = () => {
    throw new TypeError('secret');
  };
  render(
    <CrashScreen>
      <Broken />
    </CrashScreen>,
  );
  expect(screen.getByRole('alert').textContent).toContain('ran into a problem');
  expect(noted).toHaveBeenCalledWith('TypeError', expect.any(String));
  fireEvent.click(screen.getByRole('button', { name: 'Restart Lumen' }));
  expect(commands.appRestart).toHaveBeenCalled();
});

it('notes errors nothing caught, but not what isn’t an error', () => {
  noted.mockClear();
  watchWindowErrors();
  window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('x') }));
  window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop' }));
  expect(noted).toHaveBeenCalledTimes(1);
});
