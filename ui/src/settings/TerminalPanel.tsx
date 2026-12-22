import type { QuakeHotkey } from '../ipc/bindings';
import { OS } from '../platform';
import { useSettings } from '../store/settings';
import { Row, Section, Select, Switch } from './controls';

const SCROLLBACK = [1_000, 5_000, 10_000, 50_000, 100_000].map((n) => ({
  value: String(n),
  label: `${n.toLocaleString('en-US')} lines`,
}));

const HISTORY = [10, 25, 50, 100, 250, 500].map((n) => ({
  value: String(n),
  label: `${String(n)} MB`,
}));

const QUAKE: readonly { value: QuakeHotkey; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'ctrlBackquote', label: 'Ctrl+`' },
  { value: 'altSpace', label: OS === 'macos' ? '⌥ Space' : 'Alt+Space' },
  { value: 'f12', label: 'F12' },
];

export function TerminalPanel() {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  return (
    <>
      <Section title="History">
        <Row
          label="Scrollback"
          hint="Lines kept above the screen in each pane. More lines use more memory."
        >
          <Select
            label="Scrollback"
            value={String(settings.scrollback)}
            options={SCROLLBACK}
            width="w-40"
            onChange={(v) => {
              update({ scrollback: Number(v) });
            }}
          />
        </Row>
        <Row
          label="Command history"
          hint="Most command output saved on this computer. Lowering it deletes the oldest commands and frees the space."
        >
          <Select
            label="Command history size"
            value={String(settings.historyMb)}
            options={HISTORY}
            width="w-40"
            onChange={(v) => {
              update({ historyMb: Number(v) });
            }}
          />
        </Row>
      </Section>
      <Section title="Drop-down terminal">
        <Row
          label="Hotkey"
          hint="Slides a terminal down from the top of the screen from any app, and hides it again. The key stops working in other apps while this is on."
        >
          <Select
            label="Drop-down hotkey"
            value={settings.quakeHotkey}
            options={QUAKE}
            width="w-40"
            onChange={(v) => {
              update({ quakeHotkey: v as QuakeHotkey });
            }}
          />
        </Row>
      </Section>
      <Section title="Notifications">
        <Row
          label="When a long command ends"
          hint="Says that a command over 10 seconds finished or failed while you were in another app. Shows the program’s name only, never the whole command."
        >
          <Switch
            label="Notify when a long command ends"
            checked={settings.notify}
            onChange={(notify) => {
              update({ notify });
            }}
          />
        </Row>
      </Section>
      <Section title="Startup">
        <Row
          label="Restore last session"
          hint="Reopen your tabs, panes and recent output when Lumen starts."
        >
          <Switch
            label="Restore last session"
            checked={settings.restoreSession}
            onChange={(restoreSession) => {
              update({ restoreSession });
            }}
          />
        </Row>
      </Section>
      <Section title="Typing">
        <Row
          label="Input box"
          hint="Type commands in an editor with mouse support, several lines (Shift+Enter) and undo. Off, your shell’s own line editor is used. Needs “Mark commands”."
        >
          <Switch
            label="Input box"
            checked={settings.inputBox}
            onChange={(inputBox) => {
              update({ inputBox });
            }}
          />
        </Row>
      </Section>
      <Section title="Shell integration">
        <Row
          label="Context bar"
          hint="Shows the folder, git branch, changes and last exit code under each pane."
        >
          <Switch
            label="Context bar"
            checked={settings.contextBar}
            onChange={(contextBar) => {
              update({ contextBar });
            }}
          />
        </Row>
        <Row
          label="Mark commands"
          hint="Lets Lumen see where each command starts and ends in bash, zsh, fish and PowerShell, for command blocks and history. Your dotfiles are never changed. Applies to new tabs."
        >
          <Switch
            label="Mark commands"
            checked={settings.shellIntegration}
            onChange={(shellIntegration) => {
              update({ shellIntegration });
            }}
          />
        </Row>
      </Section>
    </>
  );
}
