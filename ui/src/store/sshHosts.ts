import { create } from 'zustand';
import { errorMessage } from '../ipc';
import { commands, type SshHost } from '../ipc/bindings';
import { hostProblem } from '../ssh/hosts';

const SAVE_DELAY_MS = 400;

interface SshHostsStore {
  hosts: SshHost[];
  /** Whether this system has an `ssh` program (for "Use system ssh"). */
  systemSsh: boolean;
  /** Last save error from the core, shown in Settings. */
  saveError: string | null;
  load: () => Promise<void>;
  /** Replaces the list now; saves shortly after, once every host is valid. */
  setHosts: (hosts: SshHost[]) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useSshHosts = create<SshHostsStore>()((set, get) => ({
  hosts: [],
  systemSsh: false,
  saveError: null,
  load: async () => {
    try {
      const { hosts, systemSsh } = await commands.sshHostsGet();
      set({ hosts, systemSsh });
    } catch (err) {
      console.warn(`lumen: SSH hosts not loaded: ${errorMessage(err)}`);
    }
  },
  setHosts: (hosts) => {
    set({ hosts });
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const current = get().hosts;
      if (current.some((h) => hostProblem(h) !== undefined)) return;
      commands
        .sshHostsSet(current)
        .then(() => {
          set({ saveError: null });
        })
        .catch((err: unknown) => {
          set({ saveError: errorMessage(err) });
        });
    }, SAVE_DELAY_MS);
  },
}));

/** A saved host's display name, for tabs and menus. */
export function hostName(id: string): string | undefined {
  return useSshHosts.getState().hosts.find((h) => h.id === id)?.name;
}
