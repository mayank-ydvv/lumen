import { Columns2, Maximize2, Minimize2, Plus, Rows2, Settings2, X } from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { formatChord, type ActionId } from '../keys/keymap';
import { OS } from '../platform';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';

function Item({
  icon,
  label,
  action,
  onSelect,
  danger = false,
}: {
  icon: ReactNode;
  label: string;
  action: ActionId;
  onSelect: () => void;
  danger?: boolean;
}) {
  const keymap = useSettings((s) => s.keymap);
  const chord = [...keymap].find(([, id]) => id === action)?.[0];
  return (
    <ContextMenu.Item
      onSelect={onSelect}
      className={`flex cursor-default items-center gap-2.5 rounded-[5px] px-2 py-1.5 outline-none select-none data-highlighted:bg-hover ${danger ? 'text-danger' : 'text-fg'}`}
    >
      <span className="text-fg-muted" aria-hidden>
        {icon}
      </span>
      <span className="flex-1">{label}</span>
      {chord && (
        <span className="pl-6 font-mono text-[11px] text-fg-faint">{formatChord(chord, OS)}</span>
      )}
    </ContextMenu.Item>
  );
}

/** Right-click menu for a pane; acts on the focused pane (a right-click focuses it first). */
export function PaneMenu({
  paneId,
  zoomed,
  canZoom,
  children,
}: {
  paneId: string;
  zoomed: boolean;
  canZoom: boolean;
  children: ReactNode;
}) {
  const ws = useTabs.getState;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-50 min-w-52 rounded-tab border border-line-strong bg-raised p-1 text-ui shadow-xl">
          <Item
            icon={<Columns2 size={14} />}
            label="Split right"
            action="splitRight"
            onSelect={() => {
              ws().split('row');
            }}
          />
          <Item
            icon={<Rows2 size={14} />}
            label="Split down"
            action="splitDown"
            onSelect={() => {
              ws().split('column');
            }}
          />
          {canZoom && (
            <Item
              icon={zoomed ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              label={zoomed ? 'Restore layout' : 'Zoom pane'}
              action="toggleZoom"
              onSelect={() => {
                ws().toggleZoom();
              }}
            />
          )}
          <ContextMenu.Separator className="mx-1 my-1 h-px bg-line" />
          <Item
            icon={<Plus size={14} />}
            label="New tab"
            action="newTab"
            onSelect={() => {
              ws().add();
            }}
          />
          <Item
            icon={<Settings2 size={14} />}
            label="Settings…"
            action="openSettings"
            onSelect={() => {
              useUi.getState().setSettingsOpen(true);
            }}
          />
          <ContextMenu.Separator className="mx-1 my-1 h-px bg-line" />
          <Item
            icon={<X size={14} />}
            label="Close pane"
            action="closePane"
            danger
            onSelect={() => {
              ws().closePane(paneId);
            }}
          />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
