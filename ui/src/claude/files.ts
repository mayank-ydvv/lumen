import { create } from 'zustand';
import { errorMessage } from '../ipc';
import {
  agentFile,
  agentFileEdit,
  agentFileSave,
  type AgentFile,
  type AgentFileSeen,
  type Edit,
  type Kind,
  type Scope,
} from '../ipc/agent';

/** The pages of the editor. Two of them show the same file. */
export type Page = 'instructions' | 'permissions' | 'hooks' | 'servers';

export const kindOf = (page: Page): Kind =>
  page === 'permissions' || page === 'hooks' ? 'settings' : page;

/** Text that isn't saved yet, and the file it was made from. */
interface Draft {
  seen: AgentFileSeen;
  text: string;
}

interface FilesStore {
  page: Page;
  scope: Scope;
  /** The file on screen, once it is read. */
  file: AgentFile | null;
  /** By [`draftKey`]. They stay when something else is shown, also when the panel is hidden. */
  drafts: Partial<Record<string, Draft>>;
  /** The text before the last change made with a form, to put it back. */
  before: string | null;
  busy: boolean;
  problem: string | null;
  open: (pane: number, page: Page, scope: Scope) => Promise<void>;
  write: (text: string) => void;
  /** Drops the unsaved text and shows the file as it is now. */
  discard: (pane: number) => Promise<void>;
  save: (pane: number) => Promise<void>;
  /** Makes changes with a form, one after the other. `false` if one wasn't made. */
  edit: (pane: number, edits: readonly Edit[]) => Promise<boolean>;
  /** Puts back what was there before the last change. */
  undo: (pane: number) => Promise<void>;
}

export const draftKey = (page: Page, scope: Scope): string => `${kindOf(page)}/${scope}`;

/** Only the newest request counts. */
let turn = 0;

export const useFiles = create<FilesStore>()((set, get) => {
  const seen = (file: AgentFile): AgentFileSeen => {
    const { page, scope } = get();
    return { kind: kindOf(page), scope, path: file.path, stamp: file.stamp };
  };
  /** Runs one request at a time; its answer is the file as it is then. */
  const request = async (job: () => Promise<AgentFile>): Promise<AgentFile | null> => {
    if (get().busy) return null;
    const mine = ++turn;
    set({ busy: true, problem: null });
    try {
      const file = await job();
      if (mine === turn) set({ file });
      return file;
    } catch (err) {
      if (mine === turn) set({ problem: errorMessage(err) });
      return null;
    } finally {
      set({ busy: false });
    }
  };
  return {
    page: 'instructions',
    scope: 'project',
    file: null,
    drafts: {},
    before: null,
    busy: false,
    problem: null,
    open: async (pane, page, scope) => {
      const mine = ++turn;
      const same = draftKey(page, scope) === draftKey(get().page, get().scope);
      set({ page, scope, problem: null, before: null, ...(same ? {} : { file: null }) });
      try {
        const file = await agentFile(pane, kindOf(page), scope);
        if (mine === turn) set({ file });
      } catch (err) {
        if (mine === turn) set({ file: null, problem: errorMessage(err) });
      }
    },
    write: (text) => {
      const { page, scope, file, drafts } = get();
      if (!file) return;
      const key = draftKey(page, scope);
      const from = drafts[key]?.seen ?? seen(file);
      const same = text === (file.text ?? '') && from.stamp === file.stamp;
      set({ drafts: { ...drafts, [key]: same ? undefined : { seen: from, text } } });
    },
    discard: async (pane) => {
      const { page, scope, drafts } = get();
      set({ drafts: { ...drafts, [draftKey(page, scope)]: undefined } });
      await get().open(pane, page, scope);
    },
    save: async (pane) => {
      const { page, scope, drafts } = get();
      const key = draftKey(page, scope);
      const draft = drafts[key];
      if (!draft) return;
      const done = await request(() => agentFileSave(pane, draft.seen, draft.text));
      // Not what was typed while it was being saved.
      if (done && get().drafts[key] === draft) {
        set({ drafts: { ...get().drafts, [key]: undefined }, before: null });
      }
    },
    edit: async (pane, edits) => {
      const first = get().file;
      if (!first) return false;
      const before = first.editable ? first.text : null;
      const done = await request(async () => {
        let file = first;
        for (const one of edits) {
          file = await agentFileEdit(pane, seen(file), one);
          // What is saved is shown, also if the next one fails.
          set({ file });
        }
        return file;
      });
      if (done) set({ before: done.stamp === first.stamp ? null : before });
      return done !== null;
    },
    undo: async (pane) => {
      const { file, before } = get();
      if (!file || before === null) return;
      if (await request(() => agentFileSave(pane, seen(file), before))) set({ before: null });
    },
  };
});
