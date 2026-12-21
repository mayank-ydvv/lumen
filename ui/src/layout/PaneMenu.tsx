import {
  Columns2,
  Copy,
  ExternalLink,
  FolderInput,
  FolderSearch,
  Maximize2,
  Minimize2,
  Plus,
  Rows2,
  Settings2,
  X,
} from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { formatChord, type ActionId } from '../keys/keymap';
import { OS } from '../platform';
import { useSettings } from '../store/settings';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import {
  cdHere,
  cdHereCommand,
  copyLink,
  openLink,
  REVEAL_LABEL,
  revealLink,
} from '../terminal/linkActions';
import type { TermLink } from '../terminal/linkProvider';
import { openSessions } from '../terminal/registry';

function Item({
  icon,
  label,
  action,
  onSelect,
  danger = false,
}: {
  icon: ReactNode;
  label: string;
  action?: ActionId;
  onSelect: () => void;
  danger?: boolean;
}) {
  const keymap = useSettings((s) => s.keymap);
  const chord = action && [...keymap].find(([, id]) => id === action)?.[0];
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

/** Actions for the link under the pointer when the menu opened. */
function LinkItems({ paneId, link }: { paneId: string; link: TermLink }) {
  const session = openSessions.get(paneId);
  if (!session) return null;
  const isProgram = link.kind === 'path' && link.info.kind === 'program';
  const cd = cdHereCommand(session, link);
  return (
    <>
      {!isProgram && (
        <Item
          icon={<ExternalLink size={14} />}
          label={
            link.kind === 'url'
              ? 'Open link'
              : link.info.kind === 'dir'
                ? 'Open folder'
                : 'Open file'
          }
          onSelect={() => {
            openLink(session, link);
          }}
        />
      )}
      {link.kind === 'path' && (
        <Item
          icon={<FolderSearch size={14} />}
          label={REVEAL_LABEL}
          onSelect={() => {
            revealLink(session, link);
          }}
        />
      )}
      {cd && (
        <Item
          icon={<FolderInput size={14} />}
          label="cd here"
          onSelect={() => {
            cdHere(session, link);
          }}
        />
      )}
      <Item
        icon={<Copy size={14} />}
        label={link.kind === 'url' ? 'Copy link' : 'Copy path'}
        onSelect={() => {
          copyLink(link);
        }}
      />
      <ContextMenu.Separator className="mx-1 my-1 h-px bg-line" />
    </>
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
  // Snapshot the hovered link as the menu opens: the pointer leaves it once the menu shows.
  const [link, setLink] = useState<TermLink | null>(null);
  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        const hovered = useUi.getState().hoveredLink;
        setLink(open && hovered?.paneId === paneId ? hovered.link : null);
      }}
    >
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-50 min-w-52 rounded-tab border border-line-strong bg-raised p-1 text-ui shadow-xl">
          {link && <LinkItems paneId={paneId} link={link} />}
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
