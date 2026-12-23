import { create } from 'zustand';
import { sshHostId } from '../ssh/hosts';
import { hostName } from './sshHosts';
import {
  type Direction,
  type PaneNode,
  type SplitDir,
  contains,
  leaf,
  leaves,
  neighbour,
  removePane,
  setRatio,
  splitPane,
} from '../layout/tree';

/** What the UI knows about one pane's program. */
export interface PaneInfo {
  /** Title set by the program (OSC 0/2), if any. */
  title?: string;
  /** The folder the shell is in, once its hooks reported it (local panes). */
  cwd?: string;
  /** Shell name reported by the core once the pane has started. */
  shell?: string;
  /** Set when the shell exited and the pane stays open to show why. */
  exitCode?: number | null | undefined;
  /** A restored SSH pane that hasn't reconnected yet. */
  disconnected?: boolean;
  /** Profile or shell id the pane was started with; `undefined` = the default. */
  profile?: string;
}

export interface Tab {
  id: string;
  root: PaneNode;
  focusedPaneId: string;
  /** The focused pane fills the tab while zoomed. */
  zoomed: boolean;
  /** Typing goes to every pane in the tab. Never saved: a relaunch starts with it off. */
  broadcast?: boolean;
}

export interface TabsState {
  tabs: Tab[];
  activeId: string | undefined;
  panes: Record<string, PaneInfo>;
  nextId: number;
}

function omit(panes: Record<string, PaneInfo>, ids: readonly string[]): Record<string, PaneInfo> {
  const out = { ...panes };
  for (const id of ids) Reflect.deleteProperty(out, id);
  return out;
}

function activeTab(s: TabsState): Tab | undefined {
  return s.tabs.find((t) => t.id === s.activeId);
}

function withTab(s: TabsState, tabId: string, change: (tab: Tab) => Tab): TabsState {
  return { ...s, tabs: s.tabs.map((t) => (t.id === tabId ? change(t) : t)) };
}

/** Pure workspace operations; each is O(tabs + panes). */
export const tabOps = {
  /** Opens a tab with one pane running `profile` (a profile or shell id; default if absent). */
  add(s: TabsState, profile?: string): TabsState {
    const n = String(s.nextId);
    const tab: Tab = {
      id: `tab-${n}`,
      root: leaf(`pane-${n}`),
      focusedPaneId: `pane-${n}`,
      zoomed: false,
    };
    return {
      ...s,
      tabs: [...s.tabs, tab],
      activeId: tab.id,
      panes: { ...s.panes, [tab.focusedPaneId]: profile === undefined ? {} : { profile } },
      nextId: s.nextId + 1,
    };
  },

  /** Removes a tab and its panes; if it was active, its right neighbour (else left) becomes active. */
  close(s: TabsState, id: string): TabsState {
    const index = s.tabs.findIndex((t) => t.id === id);
    const closing = s.tabs[index];
    if (!closing) return s;
    const tabs = s.tabs.filter((t) => t.id !== id);
    let { activeId } = s;
    if (activeId === id) activeId = (tabs[index] ?? tabs[index - 1])?.id;
    return { ...s, tabs, activeId, panes: omit(s.panes, leaves(closing.root)) };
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

  /** Splits the active tab's focused pane; the new pane runs the same profile and gets focus. */
  split(s: TabsState, dir: SplitDir): TabsState {
    const tab = activeTab(s);
    if (!tab) return s;
    const n = String(s.nextId);
    const paneId = `pane-${n}`;
    const next = withTab(s, tab.id, (t) => ({
      ...t,
      root: splitPane(t.root, t.focusedPaneId, dir, paneId, `split-${n}`),
      focusedPaneId: paneId,
      zoomed: false,
    }));
    const profile = s.panes[tab.focusedPaneId]?.profile;
    const info: PaneInfo = profile === undefined ? {} : { profile };
    return { ...next, panes: { ...s.panes, [paneId]: info }, nextId: s.nextId + 1 };
  },

  /** Closes one pane; closing a tab's last pane closes the tab. */
  closePane(s: TabsState, paneId: string): TabsState {
    const tab = s.tabs.find((t) => contains(t.root, paneId));
    if (!tab) return s;
    const root = removePane(tab.root, paneId);
    if (!root) return tabOps.close(s, tab.id);
    const order = leaves(tab.root);
    const focusedPaneId =
      tab.focusedPaneId === paneId
        ? (order[order.indexOf(paneId) - 1] ?? leaves(root)[0] ?? paneId)
        : tab.focusedPaneId;
    const next = withTab(s, tab.id, (t) => ({ ...t, root, focusedPaneId, zoomed: false }));
    return { ...next, panes: omit(s.panes, [paneId]) };
  },

  /** Focuses a pane and activates its tab. */
  focusPane(s: TabsState, paneId: string): TabsState {
    const tab = s.tabs.find((t) => contains(t.root, paneId));
    if (!tab) return s;
    return { ...withTab(s, tab.id, (t) => ({ ...t, focusedPaneId: paneId })), activeId: tab.id };
  },

  focusDirection(s: TabsState, dir: Direction): TabsState {
    const tab = activeTab(s);
    if (!tab || tab.zoomed) return s;
    const target = neighbour(tab.root, tab.focusedPaneId, dir);
    return target ? tabOps.focusPane(s, target) : s;
  },

  toggleZoom(s: TabsState): TabsState {
    const tab = activeTab(s);
    if (!tab || tab.root.kind === 'leaf') return s;
    return withTab(s, tab.id, (t) => ({ ...t, zoomed: !t.zoomed }));
  },

  toggleBroadcast(s: TabsState): TabsState {
    const tab = activeTab(s);
    if (!tab || (tab.root.kind === 'leaf' && !tab.broadcast)) return s;
    return withTab(s, tab.id, (t) => ({ ...t, broadcast: !t.broadcast }));
  },

  resize(s: TabsState, tabId: string, splitId: string, ratio: number): TabsState {
    return withTab(s, tabId, (t) => ({ ...t, root: setRatio(t.root, splitId, ratio) }));
  },

  updatePane(s: TabsState, paneId: string, patch: PaneInfo): TabsState {
    const current = s.panes[paneId];
    if (!current) return s;
    return { ...s, panes: { ...s.panes, [paneId]: { ...current, ...patch } } };
  },
};

/** What a tab is called on the notebook page: its folder, unless it is a server's or a lesson's. */
export function folderLabel(tab: Tab, panes: Record<string, PaneInfo>): string {
  const info = panes[tab.focusedPaneId];
  if (info?.cwd === undefined || info.profile?.startsWith('lesson:')) return tabLabel(tab, panes);
  if (/^(?:\/(?:Users|home)\/[^/]+|\/root|[A-Za-z]:[\\/]Users[\\/][^\\/]+)[\\/]?$/.test(info.cwd)) {
    return 'Home';
  }
  return (
    info.cwd
      .split(/[\\/]/)
      .filter((part) => part !== '')
      .at(-1) ?? info.cwd
  );
}

/** What a tab shows: its focused pane's program title, else shell name, else a neutral label. */
export function tabLabel(tab: Tab, panes: Record<string, PaneInfo>): string {
  const info = panes[tab.focusedPaneId];
  const title = info?.title?.trim();
  if (title) return title;
  const host = sshHostId(info?.profile);
  if (host !== undefined) return hostName(host) ?? 'SSH';
  return info?.shell ?? 'Terminal';
}

type Ops = typeof tabOps;
type Bound = {
  [K in keyof Ops]: Ops[K] extends (s: TabsState, ...args: infer A) => TabsState
    ? (...args: A) => void
    : never;
};

export const useTabs = create<TabsState & Bound>()((set) => {
  const bound = {} as Record<string, (...args: unknown[]) => void>;
  for (const [name, op] of Object.entries(tabOps) as [
    string,
    (s: TabsState, ...a: unknown[]) => TabsState,
  ][]) {
    bound[name] = (...args) => {
      set((s) => op(s, ...args));
    };
  }
  return { tabs: [], activeId: undefined, panes: {}, nextId: 1, ...(bound as Bound) };
});
