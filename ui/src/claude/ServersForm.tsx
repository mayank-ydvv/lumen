import { Pencil, X } from 'lucide-react';
import { useState } from 'react';
import type { NamedServer, Pair, Server } from '../ipc/agent';
import { Segmented, Select } from '../settings/controls';
import { Button, Field, input } from '../workflows/ui';
import { useFiles } from './files';
import { IconButton, TextButton } from './parts';
import { Hidden, Pairs } from './Secret';

const summary = (server: Server): string =>
  server.type === 'program' ? [server.command, ...server.args].join(' ') : server.url;

/** MCP servers. Every change is saved at once. */
export function ServersForm(props: {
  pane: number;
  servers: readonly NamedServer[];
  /** Lumen writes the file itself; if not, Claude Code makes the change. */
  editable: boolean;
  /** Shows the file as text. */
  keep: () => void;
}) {
  const { pane, servers, editable, keep } = props;
  const edit = useFiles((s) => s.edit);
  const [open, setOpen] = useState<NamedServer | 'new' | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const remove = (name: string): void => {
    setLeaving(null);
    void edit(pane, [{ type: 'removeServer', name }]);
  };
  if (open !== null) {
    return (
      <ServerForm
        old={open === 'new' ? null : open}
        onCancel={() => {
          setOpen(null);
        }}
        onSave={async (name, server) => {
          const fresh = open === 'new';
          if (await edit(pane, [{ type: 'setServer', name, server, fresh }])) setOpen(null);
        }}
      />
    );
  }
  return (
    <>
      {servers.length === 0 ? (
        <p className="mb-3 text-fg-muted">No servers here yet.</p>
      ) : (
        <ul aria-label="Servers" className="mb-3 rounded-control border border-line">
          {servers.map((s) => (
            <li
              key={s.name}
              className="flex items-start gap-1 border-b border-line py-1.5 pr-1 pl-3 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.name}</p>
                {s.server ? (
                  <Hidden secret={s.secret}>
                    <code className="font-mono text-[12px] break-all text-fg-muted">
                      {summary(s.server)}
                    </code>
                  </Hidden>
                ) : (
                  <p className="text-[12px] text-fg-muted">
                    Set up in a way this form can’t show.{' '}
                    {editable && <TextButton onClick={keep}>Edit it as text</TextButton>}
                  </p>
                )}
                {!editable && s.server && s.more && (
                  <p className="text-[12px] text-fg-muted">
                    It has more settings, so change it with <code>claude mcp</code> in the terminal.
                  </p>
                )}
                {leaving === s.name && (
                  <div className="mt-1.5 flex gap-2">
                    <Button
                      danger
                      autoFocus
                      onClick={() => {
                        remove(s.name);
                      }}
                    >
                      Remove for good
                    </Button>
                    <Button
                      onClick={() => {
                        setLeaving(null);
                      }}
                    >
                      Keep
                    </Button>
                  </div>
                )}
              </div>
              {s.server && (editable || !s.more) && (
                <IconButton
                  label={`Change ${s.name}`}
                  onClick={() => {
                    setOpen(s);
                  }}
                >
                  <Pencil size={13} aria-hidden />
                </IconButton>
              )}
              <IconButton
                label={`Remove ${s.name}`}
                onClick={() => {
                  // Only a file that Lumen writes can be put back.
                  if (editable) remove(s.name);
                  else setLeaving(s.name);
                }}
              >
                <X size={13} aria-hidden />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <div className="flex">
        <Button
          onClick={() => {
            setOpen('new');
          }}
        >
          Add a server
        </Button>
      </div>
    </>
  );
}

function ServerForm(props: {
  old: NamedServer | null;
  onCancel: () => void;
  onSave: (name: string, server: Server) => Promise<void>;
}) {
  const { old, onCancel, onSave } = props;
  const busy = useFiles((s) => s.busy);
  const program = old?.server?.type === 'program' ? old.server : null;
  const address = old?.server?.type === 'address' ? old.server : null;
  const [name, setName] = useState(old?.name ?? '');
  const [type, setType] = useState<Server['type']>(old?.server?.type ?? 'program');
  const [command, setCommand] = useState(program?.command ?? '');
  const [args, setArgs] = useState(program?.args.join('\n') ?? '');
  const [env, setEnv] = useState<Pair[]>(program?.env ?? []);
  const [transport, setTransport] = useState(address?.transport ?? 'http');
  const [url, setUrl] = useState(address?.url ?? '');
  const [headers, setHeaders] = useState<Pair[]>(address?.headers ?? []);
  const [shown, setShown] = useState(old?.secret !== true);
  // Arguments that one line each can't show. They stay as they are.
  const odd = program?.args.some(
    (a, i, all) => a.includes('\n') || (a === '' && i === all.length - 1),
  )
    ? program.args
    : null;
  const lines = args.replace(/\n$/, '');
  const list = lines === '' ? [] : lines.split('\n');
  const server: Server =
    type === 'program'
      ? { type, command, args: odd ?? list, env }
      : { type, transport, url, headers };
  return (
    <form
      aria-label={old ? `Change ${old.name}` : 'New server'}
      className="space-y-3 rounded-control border border-line bg-raised p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(name.trim(), server);
      }}
    >
      {old ? (
        <h3 className="font-semibold">{old.name}</h3>
      ) : (
        <Field label="Name">
          <input
            autoFocus
            value={name}
            spellCheck={false}
            placeholder="docs"
            onChange={(e) => {
              setName(e.target.value);
            }}
            className={`${input} w-full`}
          />
        </Field>
      )}
      <div className="flex">
        <Segmented
          label="How it is reached"
          value={type}
          options={[
            { value: 'program', label: 'A program here' },
            { value: 'address', label: 'An address' },
          ]}
          onChange={setType}
        />
      </div>
      {!shown ? (
        <p className="text-fg-muted">
          Its command or address looks secret.{' '}
          <TextButton
            onClick={() => {
              setShown(true);
            }}
          >
            Show it
          </TextButton>
        </p>
      ) : type === 'program' ? (
        <>
          <Field label="Program">
            <input
              value={command}
              spellCheck={false}
              placeholder="npx"
              onChange={(e) => {
                setCommand(e.target.value);
              }}
              className={`${input} w-full font-mono text-[12px]`}
            />
          </Field>
          {odd ? (
            <p className="text-fg-muted">Its arguments can only be changed as text.</p>
          ) : (
            <Field label="Arguments" hint="One per line, without quotes">
              <textarea
                value={args}
                rows={3}
                spellCheck={false}
                placeholder={'-y\nsome-server'}
                onChange={(e) => {
                  setArgs(e.target.value);
                }}
                className={`${input} w-full resize-y font-mono text-[12px]`}
              />
            </Field>
          )}
        </>
      ) : (
        <>
          <Field label="Address">
            <input
              value={url}
              spellCheck={false}
              placeholder="https://example.com/mcp"
              onChange={(e) => {
                setUrl(e.target.value);
              }}
              className={`${input} w-full font-mono text-[12px]`}
            />
          </Field>
          <Select
            label="Connection"
            value={transport}
            options={[
              { value: 'http', label: 'HTTP' },
              { value: 'sse', label: 'SSE (older)' },
            ]}
            onChange={setTransport}
          />
        </>
      )}
      {type === 'program' ? (
        <Pairs label="Variables" add="Add a variable" pairs={env} onChange={setEnv} />
      ) : (
        <Pairs label="Headers" add="Add a header" pairs={headers} onChange={setHeaders} />
      )}
      <div className="flex gap-2">
        <Button
          submit
          primary
          disabled={
            busy || name.trim() === '' || (type === 'program' ? command : url).trim() === ''
          }
        >
          {busy ? 'Saving…' : 'Save'}
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
