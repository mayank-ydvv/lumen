import { create } from 'zustand';

export interface Tab {
  id: string;
  /** Title set by the program (OSC 0/2), if any. */
  title?: string;
  /** Shell name reported by the core once the pane has started. */
  shell?: string;
  /** Set when the shell has exited and the tab stays open to show why. */
  exitCode?: number | null;
}

export interface TabsState {
  tabs: Tab[];
  activeId: string | undefined;
  nextId: number;
}

/** Pure tab operations; each is O(n) in the number of tabs. */
export const tabOps = {
  add(s: TabsState): TabsState {
    const id = `tab-${String(s.nextId)}`;
    return { tabs: [...s.tabs, { id }], activeId: id, nextId: s.nextId + 1 };
  },

  /** Removes a tab; if it was active, its right neighbour (else left) becomes active. */
  close(s: TabsState, id: string): TabsState {
    const index = s.tabs.findIndex((t) => t.id === id);
    if (index < 0) return s;
    const tabs = s.tabs.filter((t) => t.id !== id);
    let { activeId } = s;
    if (activeId === id) activeId = (tabs[index] ?? tabs[index - 1])?.id;
    return { ...s, tabs, activeId };
  },

  activate(s: TabsState, id: string): TabsState {
    return s.tabs.some((t) => t.id === id) ? { ...s, activeId: id } : s;
  },

  /** Activates the tab at `index`; -1 means the last tab. */
  activateIndex(s: TabsState, index: number): TabsState {
    const tab = index === -1 ? s.tabs.at(-1) : s.tabs[index];
    return tab ? { ...s, activeId: tab.id } : s;
  },

  /** Moves the active tab by `delta`, wrapping around. */
  cycle(s: TabsState, delta: number): TabsState {
    const n = s.tabs.length;
    if (n === 0) return s;
    const current = Math.max(
      0,
      s.tabs.findIndex((t) => t.id === s.activeId),
    );
    return tabOps.activateIndex(s, (((current + delta) % n) + n) % n);
  },

  update(s: TabsState, id: string, patch: Partial<Omit<Tab, 'id'>>): TabsState {
    return { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
  },
};

/** What a tab shows: program title, else shell name, else a neutral label. */
export function tabLabel(tab: Tab): string {
  const title = tab.title?.trim();
  if (title) return title;
  return tab.shell ?? 'Terminal';
}

interface TabsStore extends TabsState {
  newTab: () => void;
  closeTab: (id: string) => void;
  activate: (id: string) => void;
  activateIndex: (index: number) => void;
  cycle: (delta: number) => void;
  updateTab: (id: string, patch: Partial<Omit<Tab, 'id'>>) => void;
}

export const useTabs = create<TabsStore>()((set) => ({
  tabs: [],
  activeId: undefined,
  nextId: 1,
  newTab: () => {
    set((s) => tabOps.add(s));
  },
  closeTab: (id) => {
    set((s) => tabOps.close(s, id));
  },
  activate: (id) => {
    set((s) => tabOps.activate(s, id));
  },
  activateIndex: (index) => {
    set((s) => tabOps.activateIndex(s, index));
  },
  cycle: (delta) => {
    set((s) => tabOps.cycle(s, delta));
  },
  updateTab: (id, patch) => {
    set((s) => tabOps.update(s, id, patch));
  },
}));
