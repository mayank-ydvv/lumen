import { ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import type { AgentFile, RuleList } from '../ipc/agent';
import { Select } from '../settings/controls';
import { Button, input } from '../workflows/ui';
import { useFiles } from './files';
import { IconButton, TextButton } from './parts';

type Rules = NonNullable<AgentFile['form']>['rules'];

const LISTS: readonly { value: RuleList; label: string }[] = [
  { value: 'deny', label: 'Never' },
  { value: 'ask', label: 'Ask first' },
  { value: 'allow', label: 'Allow' },
];
const ENV_FILES = ['Read(./.env)', 'Read(./.env.*)'];

/** What Claude may do. Every change is saved at once and can be undone. */
export function RulesForm({ pane, rules }: { pane: number; rules: Rules }) {
  const edit = useFiles((s) => s.edit);
  const [list, setList] = useState<RuleList>('ask');
  const [rule, setRule] = useState('');
  const open = ENV_FILES.filter((r) => !rules.some((x) => x.list === 'deny' && x.rule === r));
  return (
    <>
      {LISTS.map(({ value, label }) => {
        const mine = rules.filter((r) => r.list === value);
        if (mine.length === 0) return null;
        return (
          <section key={value} aria-label={label} className="mb-3">
            <h3 className="mb-1 font-medium">{label}</h3>
            <ul className="rounded-control border border-line">
              {mine.map((r, i) => (
                <li
                  key={`${r.rule}/${String(i)}`}
                  className="flex items-center gap-2 border-b border-line py-0.5 pr-1 pl-3 last:border-b-0"
                >
                  <code className="min-w-0 flex-1 font-mono text-[12px] break-all">{r.rule}</code>
                  <IconButton
                    label={`Remove ${r.rule}`}
                    onClick={() =>
                      void edit(pane, [{ type: 'removeRule', list: value, rule: r.rule }])
                    }
                  >
                    <X size={13} aria-hidden />
                  </IconButton>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {rules.length === 0 && <p className="mb-3 text-fg-muted">No rules here yet.</p>}
      {open.length > 0 && (
        <p className="mb-3 flex items-start gap-2 text-fg-muted">
          <ShieldCheck size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden />
          <span>
            Passwords and keys are often in <code className="font-mono text-fg">.env</code> files.{' '}
            <TextButton
              onClick={() =>
                void edit(
                  pane,
                  open.map((r) => ({ type: 'addRule', list: 'deny', rule: r })),
                )
              }
            >
              Block reading them
            </TextButton>
            . A command you allow could still open one.
          </span>
        </p>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void edit(pane, [{ type: 'addRule', list, rule }]).then((done) => {
            if (done) setRule('');
          });
        }}
      >
        <Select
          label="What the rule does"
          value={list}
          width="w-28"
          options={LISTS}
          onChange={(v) => {
            const picked = LISTS.find((l) => l.value === v);
            if (picked) setList(picked.value);
          }}
        />
        <input
          aria-label="Rule"
          value={rule}
          placeholder="Bash(git push *)"
          spellCheck={false}
          onChange={(e) => {
            setRule(e.target.value);
          }}
          className={`${input} min-w-0 flex-1 font-mono text-[12px]`}
        />
        <Button submit disabled={rule.trim() === ''}>
          Add
        </Button>
      </form>
    </>
  );
}
