import { X } from 'lucide-react';
import { useState } from 'react';
import type { AgentFile } from '../ipc/agent';
import { Select } from '../settings/controls';
import { Button, Field, input } from '../workflows/ui';
import { useFiles } from './files';
import { IconButton } from './parts';
import { Hidden } from './Secret';

type Hooks = NonNullable<AgentFile['form']>['hooks'];

const EVENTS = [
  { value: 'PreToolUse', label: 'Before Claude does something' },
  { value: 'PostToolUse', label: 'After Claude did something' },
  { value: 'UserPromptSubmit', label: 'When you send a message' },
  { value: 'Notification', label: 'When Claude needs you' },
  { value: 'Stop', label: 'When Claude is done' },
  { value: 'SessionStart', label: 'When a session starts' },
  { value: 'SessionEnd', label: 'When a session ends' },
] as const;
const forTools = (event: string): boolean => event === 'PreToolUse' || event === 'PostToolUse';

/** Commands that Claude Code runs by itself. Every change is saved at once. */
export function HooksForm({ pane, hooks }: { pane: number; hooks: Hooks }) {
  const edit = useFiles((s) => s.edit);
  const [event, setEvent] = useState<string>('PostToolUse');
  const [matcher, setMatcher] = useState('');
  const [command, setCommand] = useState('');
  return (
    <>
      {hooks.length === 0 ? (
        <p className="mb-3 text-fg-muted">No hooks here yet.</p>
      ) : (
        <ul aria-label="Hooks" className="mb-3 rounded-control border border-line">
          {hooks.map((h) => (
            <li
              key={`${h.event}/${String(h.group)}/${String(h.index)}`}
              className="flex items-start gap-2 border-b border-line py-1.5 pr-1 pl-3 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-fg-muted">
                  {EVENTS.find((e) => e.value === h.event)?.label ?? h.event}
                  {h.matcher !== '' && (
                    <>
                      {' · '}
                      <code className="font-mono">{h.matcher}</code>
                    </>
                  )}
                </p>
                <Hidden secret={h.secret}>
                  <code className="font-mono text-[12px] break-all whitespace-pre-wrap">
                    {h.command}
                  </code>
                </Hidden>
              </div>
              <IconButton
                label={`Remove the hook for ${h.event}`}
                onClick={() =>
                  void edit(pane, [
                    { type: 'removeHook', event: h.event, group: h.group, index: h.index },
                  ])
                }
              >
                <X size={13} aria-hidden />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <form
        aria-label="New hook"
        className="space-y-3 rounded-control border border-line bg-raised p-3"
        onSubmit={(e) => {
          e.preventDefault();
          const add = { type: 'addHook', event, command } as const;
          void edit(pane, [{ ...add, matcher: forTools(event) ? matcher : '' }]).then((done) => {
            if (!done) return;
            setMatcher('');
            setCommand('');
          });
        }}
      >
        <Select
          label="When it runs"
          value={event}
          width="w-full"
          options={EVENTS}
          onChange={setEvent}
        />
        {forTools(event) && (
          <Field label="Only for" hint="Tools, such as Edit|Write. Empty means all.">
            <input
              value={matcher}
              spellCheck={false}
              onChange={(e) => {
                setMatcher(e.target.value);
              }}
              className={`${input} w-full font-mono text-[12px]`}
            />
          </Field>
        )}
        <Field label="Command">
          <textarea
            value={command}
            rows={2}
            spellCheck={false}
            placeholder="pnpm prettier --write ."
            onChange={(e) => {
              setCommand(e.target.value);
            }}
            className={`${input} w-full resize-y font-mono text-[12px]`}
          />
        </Field>
        <div className="flex">
          <Button submit disabled={command.trim() === ''}>
            Add the hook
          </Button>
        </div>
      </form>
    </>
  );
}
