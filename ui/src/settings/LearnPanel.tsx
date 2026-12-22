import { useEffect, useState } from 'react';
import { dangerRules, type DangerRule } from '../ipc/learn';
import { OS } from '../platform';
import { useSettings } from '../store/settings';
import { Row, Section, Switch } from './controls';

export function LearnPanel() {
  const { shield, shieldOff } = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const [rules, setRules] = useState<DangerRule[]>([]);

  useEffect(() => {
    let gone = false;
    dangerRules()
      .then((all) => {
        if (!gone) setRules(all);
      })
      .catch((err: unknown) => {
        console.warn('[lumen] danger rules unavailable:', err);
      });
    return () => {
      gone = true;
    };
  }, []);

  return (
    <>
      <Section title="Danger shield">
        <Row
          label="Warn before dangerous commands"
          hint="Explains what a risky command would do and asks before it runs. It can’t see inside scripts or aliases, and doesn’t work in SSH panes, in cmd, or without “Mark commands”."
        >
          <Switch
            label="Warn before dangerous commands"
            checked={shield}
            onChange={(on) => {
              update({ shield: on });
            }}
          />
        </Row>
      </Section>
      {shield && (
        <Section title="Warnings">
          {rules
            .filter((r) => !r.powershell || OS === 'windows')
            .map((r) => (
              <Row key={r.id} label={r.title}>
                <Switch
                  label={r.title}
                  checked={!shieldOff.includes(r.id)}
                  onChange={(on) => {
                    update({
                      shieldOff: on ? shieldOff.filter((id) => id !== r.id) : [...shieldOff, r.id],
                    });
                  }}
                />
              </Row>
            ))}
        </Section>
      )}
    </>
  );
}
