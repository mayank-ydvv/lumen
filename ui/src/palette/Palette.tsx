import { CornerDownLeft, History, Search } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../ipc';
import { searchHistory } from '../ipc/history';
import { rankPalette } from '../ipc/palette';
import { OS } from '../platform';
import { useProfiles } from '../store/profiles';
import { useSettings } from '../store/settings';
import { useSshHosts } from '../store/sshHosts';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { useAsk } from '../learn/ask';
import { useBuilder } from '../learn/builder';
import { useExplain } from '../learn/explain';
import { useWorkflows } from '../store/workflows';
import { focusedSession } from '../terminal/focused';
import { allThemes } from '../themes';
import { usePlugins } from '../plugins/store';
import { highlight, paletteItems, type PaletteItem } from './items';

const PAST_COMMANDS = 5;

interface Row {
  key: string;
  title: string;
  hits: readonly number[];
  item?: PaletteItem;
  /** A past command, typed into the pane instead of run. */
  command?: string;
}

/** Every action by name, plus profiles, servers, themes and past commands (⌘K /
 * Ctrl+Shift+P). */
export function Palette() {
  const open = useUi((s) => s.paletteOpen);
  return open ? <PaletteDialog /> : null;
}

function PaletteDialog() {
  const keymap = useSettings((s) => s.keymap);
  const profiles = useProfiles((s) => s.profiles);
  const shells = useProfiles((s) => s.shells);
  const hosts = useSshHosts((s) => s.hosts);
  const workflows = useWorkflows((s) => s.saved);
  const plugins = usePlugins((s) => s.plugins);
  const ownThemes = useSettings((s) => s.settings.ownThemes);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  /** The chosen entry opened something that takes focus itself. */
  const chose = useRef(false);

  useEffect(() => {
    void useProfiles.getState().loadShells();
    void useWorkflows.getState().load();
  }, []);

  const items = useMemo(
    () =>
      paletteItems({
        keymap,
        os: OS,
        profiles,
        shells,
        hosts,
        themes: allThemes(ownThemes),
        workflows,
        plugins,
        runPlugin: usePlugins.getState().run,
        openPluginPanel: usePlugins.getState().openPanel,
        openWorkflow: ({ id, workflow }) => {
          useWorkflows.getState().show({ kind: 'run', id, workflow });
        },
        openTab: (id) => {
          useTabs.getState().add(id);
        },
        setTheme: (theme) => {
          useSettings.getState().update({ theme });
        },
      }),
    [keymap, profiles, shells, hosts, ownThemes, workflows, plugins],
  );
  const all = useMemo(
    () => items.map((item) => ({ key: item.key, title: item.title, hits: [], item })),
    [items],
  );

  const search = query.trim();
  useEffect(() => {
    if (search === '') return;
    let stale = false;
    const ranked = rankPalette(
      search,
      items.map((i) => `${i.title}  ${i.category}`),
    );
    const past = searchHistory({ query: search, cwd: null, exit: 'any', before: null, limit: 40 });
    Promise.all([ranked, past])
      .then(([matches, history]) => {
        if (stale) return;
        const commands = [
          ...new Set(history.items.filter((i) => !i.truncated).map((i) => i.command)),
        ].slice(0, PAST_COMMANDS);
        setRows([
          ...matches.flatMap(({ index, hits }) => {
            const item = items[index];
            return item ? [{ key: item.key, title: item.title, hits, item }] : [];
          }),
          ...commands.map((command) => ({
            key: `command:${command}`,
            title: command,
            hits: [],
            command,
          })),
        ]);
        setSelected(0);
      })
      .catch((err: unknown) => {
        if (!stale) setNote(errorMessage(err));
      });
    return () => {
      stale = true;
    };
  }, [search, items]);

  const shown: readonly Row[] = search === '' ? all : (rows ?? []);
  const close = () => {
    useUi.getState().setPaletteOpen(false);
  };
  const choose = (row: Row) => {
    if (row.command !== undefined) {
      if (focusedSession()?.typeCommand(row.command) === true) close();
      else setNote('Can’t type this into the pane: it has control characters or several lines.');
      return;
    }
    chose.current = true;
    close();
    row.item?.run();
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/25" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const ui = useUi.getState();
            // Panels and the find bar opened from here focus themselves.
            if (
              !chose.current ||
              !(
                ui.settingsOpen ||
                ui.searchOpen ||
                ui.historyOpen ||
                ui.findPane ||
                document.activeElement?.closest('aside, [data-region="panel"]') || // the lessons drawer, the tour
                useWorkflows.getState().view ||
                useAsk.getState().open ||
                useBuilder.getState().open ||
                useExplain.getState().open
              )
            )
              focusedSession()?.focus();
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setSelected((i) => (i + step + shown.length) % Math.max(1, shown.length));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const row = shown[selected];
              if (row) choose(row);
            }
          }}
          className="fixed top-[12vh] left-1/2 z-40 flex max-h-[min(480px,70vh)] w-[min(600px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-panel border border-line-strong bg-raised text-ui text-fg shadow-2xl outline-none"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
            <Search size={15} className="text-fg-muted" aria-hidden />
            <input
              autoFocus
              value={query}
              spellCheck={false}
              role="combobox"
              aria-expanded
              aria-controls="palette-list"
              aria-activedescendant={shown.length > 0 ? `palette-${String(selected)}` : undefined}
              aria-label="Search commands"
              placeholder="What do you want to do?"
              onChange={(e) => {
                setQuery(e.target.value);
                setSelected(0);
                setNote(null);
              }}
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-fg-faint"
            />
          </div>
          <div
            id="palette-list"
            role="listbox"
            aria-label="Commands"
            className="min-h-0 flex-1 overflow-y-auto p-1.5"
          >
            {shown.map((row, i) => (
              <PaletteRow
                key={row.key}
                id={`palette-${String(i)}`}
                row={row}
                active={i === selected}
                onHover={() => {
                  setSelected(i);
                }}
                onChoose={() => {
                  choose(row);
                }}
              />
            ))}
            {search !== '' && rows?.length === 0 && (
              <p className="px-4 py-8 text-center text-fg-muted">Nothing matches “{search}”.</p>
            )}
          </div>
          {note !== null && (
            <p role="alert" className="border-t border-line px-4 py-2 text-[12px] text-warn">
              {note}
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PaletteRow(props: {
  id: string;
  row: Row;
  active: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  const { row, active } = props;
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) el.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const past = row.command !== undefined;
  return (
    <div
      ref={el}
      id={props.id}
      role="option"
      aria-selected={active}
      onMouseMove={() => {
        if (!active) props.onHover();
      }}
      onClick={props.onChoose}
      className={`flex h-8 cursor-default items-center gap-2.5 rounded-control px-2.5 ${active ? 'bg-accent-soft' : ''}`}
    >
      {past && <History size={13} className="shrink-0 text-fg-faint" aria-hidden />}
      <span className={`min-w-0 flex-1 truncate ${past ? 'font-mono text-[12px]' : ''}`}>
        {highlight(row.title, row.hits).map((part, i) =>
          part.hit ? (
            <mark key={i} className="bg-transparent font-semibold text-accent">
              {part.text}
            </mark>
          ) : (
            part.text
          ),
        )}
      </span>
      {past ? (
        <span className="flex shrink-0 items-center gap-1 text-[11px] text-fg-faint">
          {active && <CornerDownLeft size={11} aria-hidden />} types it, doesn’t run
        </span>
      ) : row.item?.shortcut === undefined ? (
        <span className="shrink-0 text-[11px] text-fg-faint">{row.item?.category}</span>
      ) : (
        <kbd className="shrink-0 rounded-[4px] border border-line bg-canvas px-1.5 font-ui text-[11px] text-fg-muted">
          {row.item.shortcut}
        </kbd>
      )}
    </div>
  );
}
