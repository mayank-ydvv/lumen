import {
  GraduationCap,
  Info,
  Keyboard,
  Palette,
  Puzzle,
  Server,
  Sparkles,
  SquareTerminal,
  UserRound,
  X,
} from 'lucide-react';
import { Dialog, Tabs } from 'radix-ui';
import { focusedSession } from '../terminal/focused';
import { useUi, type SettingsSection } from '../store/ui';
import { AboutPanel } from './AboutPanel';
import { AiPanel } from './AiPanel';
import { AppearancePanel } from './AppearancePanel';
import { KeyboardPanel } from './KeyboardPanel';
import { LearnPanel } from './LearnPanel';
import { PluginsPanel } from './PluginsPanel';
import { ProfilesPanel } from './ProfilesPanel';
import { SshPanel } from './SshPanel';
import { TerminalPanel } from './TerminalPanel';

const SECTIONS = [
  { id: 'appearance', label: 'Appearance', Icon: Palette, Panel: AppearancePanel },
  { id: 'terminal', label: 'Terminal', Icon: SquareTerminal, Panel: TerminalPanel },
  { id: 'learn', label: 'Learn', Icon: GraduationCap, Panel: LearnPanel },
  { id: 'ai', label: 'AI', Icon: Sparkles, Panel: AiPanel },
  { id: 'profiles', label: 'Profiles', Icon: UserRound, Panel: ProfilesPanel },
  { id: 'ssh', label: 'SSH', Icon: Server, Panel: SshPanel },
  { id: 'plugins', label: 'Plugins', Icon: Puzzle, Panel: PluginsPanel },
  { id: 'keyboard', label: 'Shortcuts', Icon: Keyboard, Panel: KeyboardPanel },
  { id: 'about', label: 'About', Icon: Info, Panel: AboutPanel },
] as const satisfies readonly {
  id: SettingsSection;
  label: string;
  Icon: unknown;
  Panel: unknown;
}[];

function isSection(v: string): v is SettingsSection {
  return SECTIONS.some((x) => x.id === v);
}

/** Settings, as a sheet over the workspace. Every change applies live and saves itself. */
export function SettingsDialog() {
  const open = useUi((s) => s.settingsOpen);
  const setOpen = useUi((s) => s.setSettingsOpen);
  const section = useUi((s) => s.settingsSection);
  const setSection = useUi((s) => s.setSettingsSection);
  const current = SECTIONS.find((x) => x.id === section) ?? SECTIONS[0];
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] data-[state=open]:animate-[fade-in_150ms_ease-out]" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 z-40 flex h-[min(620px,calc(100vh-80px))] w-[min(820px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-panel border border-line-strong bg-canvas text-ui shadow-2xl outline-none data-[state=open]:animate-[pop-in_180ms_var(--ease-snappy)]"
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            // What opened it (the palette) may be gone.
            e.preventDefault();
            focusedSession()?.focus();
          }}
        >
          <Tabs.Root
            value={section}
            onValueChange={(v) => {
              if (isSection(v)) setSection(v);
            }}
            orientation="vertical"
            className="flex min-w-0 flex-1"
          >
            <div className="flex w-48 shrink-0 flex-col border-r border-line bg-chrome p-2">
              <Dialog.Title className="px-2 pt-1.5 pb-3 text-[13px] font-semibold text-fg">
                Settings
              </Dialog.Title>
              <Tabs.List aria-label="Settings sections" className="flex flex-col gap-0.5">
                {SECTIONS.map(({ id, label, Icon }) => (
                  <Tabs.Trigger
                    key={id}
                    value={id}
                    className="flex items-center gap-2 rounded-control px-2 py-1.5 text-left text-fg-muted outline-none transition-colors hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-raised data-[state=active]:text-fg"
                  >
                    <Icon size={15} aria-hidden />
                    {label}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-6">
                <h2 className="text-[13px] font-semibold text-fg">{current.label}</h2>
                <Dialog.Close
                  aria-label="Close settings"
                  className="-mr-2 rounded-control p-1 text-fg-faint outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <X size={16} aria-hidden />
                </Dialog.Close>
              </div>
              {SECTIONS.map(({ id, Panel }) => (
                <Tabs.Content
                  key={id}
                  value={id}
                  className="min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6 outline-none"
                >
                  <Panel />
                </Tabs.Content>
              ))}
            </div>
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
