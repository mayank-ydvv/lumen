import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { commands } from './ipc/bindings';
import { useAppStore } from './store/appStore';

vi.mock('./ipc/bindings', () => ({ commands: { appVersion: vi.fn() } }));
const appVersion = vi.mocked(commands.appVersion);

describe('App', () => {
  beforeEach(() => {
    useAppStore.setState({ version: { status: 'loading' } });
    appVersion.mockReset();
  });

  it('shows the version fetched over IPC', async () => {
    appVersion.mockResolvedValue({ version: '0.1.0', ipcSchema: 1 });
    render(<App />);
    expect(await screen.findByText('Lumen v0.1.0')).toBeInTheDocument();
  });

  it('shows an error when the IPC schema does not match', async () => {
    appVersion.mockResolvedValue({ version: '0.1.0', ipcSchema: 99 });
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('IPC schema mismatch');
  });

  it('shows an error when the core cannot be reached', async () => {
    appVersion.mockRejectedValue(new Error('no core'));
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('no core');
  });
});
