import { create } from 'zustand';
import { fetchAppVersion } from '../ipc';

type VersionState =
  | { status: 'loading' }
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string };

interface AppStore {
  version: VersionState;
  loadVersion: () => Promise<void>;
}

export const useAppStore = create<AppStore>()((set) => ({
  version: { status: 'loading' },
  loadVersion: async () => {
    set({ version: { status: 'loading' } });
    try {
      const { version } = await fetchAppVersion();
      set({ version: { status: 'ready', version } });
    } catch (err) {
      set({
        version: { status: 'error', message: err instanceof Error ? err.message : String(err) },
      });
    }
  },
}));
