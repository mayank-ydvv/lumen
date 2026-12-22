import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { IPC_SCHEMA } from './ipc';
import { commands } from './ipc/bindings';
import { useAppStore } from './store/appStore';

vi.mock('./ipc/bindings', () => ({
  commands: {
    appVersion: vi.fn(),
    settingsGet: vi.fn(() => Promise.reject(new Error('no db'))),
    profilesGet: vi.fn(() => Promise.resolve([])),
    sessionLoad: vi.fn(() => Promise.resolve(null)),
    sshHostsGet: vi.fn(() => Promise.resolve({ hosts: [], systemSsh: false })),
  },
  events: {
    quitRequested: { listen: () => Promise.resolve(() => undefined) },
    sshPrompt: { listen: () => Promise.resolve(() => undefined) },
    ptyExited: { listen: () => Promise.resolve(() => undefined) },
  },
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ close: vi.fn() }) }));
vi.mock('./session/saver', () => ({
  restoreSession: () => Promise.resolve(false),
  saveAndQuit: vi.fn(),
  startAutosave: () => () => undefined,
}));
vi.mock('./terminal/TerminalPane', () => ({ TerminalPane: () => <div>terminal pane</div> }));
const appVersion = vi.mocked(commands.appVersion);

describe('App', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    useAppStore.setState({ version: { status: 'loading' } });
    appVersion.mockReset();
  });

  it('opens the terminal once the core answers with a matching IPC schema', async () => {
    appVersion.mockResolvedValue({ version: '0.1.0', ipcSchema: IPC_SCHEMA });
    render(<App />);
    expect(await screen.findByText('terminal pane')).toBeInTheDocument();
    expect(screen.getByRole('main', { name: 'Lumen v0.1.0' })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'Tabs' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(1);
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
