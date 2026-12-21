import { useSettings } from '../store/settings';
import { Row, Section, Select, Switch } from './controls';

const SCROLLBACK = [1_000, 5_000, 10_000, 50_000, 100_000].map((n) => ({
  value: String(n),
  label: `${n.toLocaleString('en-US')} lines`,
}));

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
    </>
  );
}
