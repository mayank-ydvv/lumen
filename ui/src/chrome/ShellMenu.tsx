import { ChevronDown, Server, Settings2, SquareTerminal, UserRound } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { hostProblem, sshProfile } from '../ssh/hosts';
import { useProfiles } from '../store/profiles';
import { useSshHosts } from '../store/sshHosts';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';

const item =
  'flex cursor-default items-center gap-2.5 rounded-[5px] px-2 py-1.5 text-fg outline-none select-none data-highlighted:bg-hover';
const heading = 'px-2 pt-1.5 pb-1 text-[11px] font-semibold tracking-wider text-fg-faint uppercase';

/** The arrow beside "+": open a new tab with a chosen profile or installed shell. */
export function ShellMenu() {
  const profiles = useProfiles((s) => s.profiles);
  const shells = useProfiles((s) => s.shells);
  const allHosts = useSshHosts((s) => s.hosts);
  const hosts = allHosts.filter((h) => hostProblem(h) === undefined);
  const open = (id: string) => {
    useTabs.getState().add(id);
  };
  return (
    <DropdownMenu.Root
      onOpenChange={(isOpen) => {
        if (isOpen) void useProfiles.getState().loadShells();
      }}
    >
      <DropdownMenu.Trigger
        aria-label="New tab with…"
        title="New tab with a profile or shell"
        className="-ml-1.5 flex h-7 w-6 shrink-0 items-center justify-center rounded-control text-fg-faint transition-colors duration-100 outline-none hover:bg-raised hover:text-fg focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:bg-raised data-[state=open]:text-fg"
      >
        <ChevronDown size={12} aria-hidden />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          onCloseAutoFocus={(e) => {
            e.preventDefault(); // the new tab's terminal takes focus
          }}
          className="z-50 max-h-[70vh] min-w-56 overflow-y-auto rounded-tab border border-line-strong bg-raised p-1 text-ui shadow-xl"
        >
          {profiles.length > 0 && (
            <>
              <DropdownMenu.Label className={heading}>Profiles</DropdownMenu.Label>
              {profiles.map((p) => (
                <DropdownMenu.Item
                  key={p.id}
                  className={item}
                  onSelect={() => {
                    open(p.id);
                  }}
                >
                  <UserRound size={14} className="text-fg-muted" aria-hidden />
                  {p.name}
                </DropdownMenu.Item>
              ))}
              <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />
            </>
          )}
          <DropdownMenu.Label className={heading}>Shells</DropdownMenu.Label>
          {shells.length === 0 && (
            <div className="px-2 py-1.5 text-fg-faint">Looking for shells…</div>
          )}
          {shells.map((s) => (
            <DropdownMenu.Item
              key={s.id}
              className={item}
              onSelect={() => {
                open(s.id);
              }}
            >
              <SquareTerminal size={14} className="text-fg-muted" aria-hidden />
              <span className="flex-1">{s.name}</span>
              <span className="max-w-40 truncate pl-4 font-mono text-[11px] text-fg-faint">
                {s.program}
              </span>
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />
          <DropdownMenu.Label className={heading}>SSH</DropdownMenu.Label>
          {hosts.map((h) => (
            <DropdownMenu.Item
              key={h.id}
              className={item}
              onSelect={() => {
                open(sshProfile(h.id));
              }}
            >
              <Server size={14} className="text-fg-muted" aria-hidden />
              <span className="flex-1">{h.name}</span>
              <span className="max-w-40 truncate pl-4 font-mono text-[11px] text-fg-faint">
                {h.user ? `${h.user}@` : ''}
                {h.host}
              </span>
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Item
            className={item}
            onSelect={() => {
              useUi.getState().openSettingsAt('ssh');
            }}
          >
            <Server size={14} className="text-fg-faint" aria-hidden />
            {hosts.length === 0 ? 'Add an SSH server…' : 'Edit SSH servers…'}
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />
          <DropdownMenu.Item
            className={item}
            onSelect={() => {
              useUi.getState().openSettingsAt('profiles');
            }}
          >
            <Settings2 size={14} className="text-fg-muted" aria-hidden />
            Edit profiles…
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
