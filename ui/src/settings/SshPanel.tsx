import { Plug, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../ipc';
import { commands, type SshAuth, type SshHost } from '../ipc/bindings';
import { blankHost, hostProblem, sshProfile } from '../ssh/hosts';
import { useSshHosts } from '../store/sshHosts';
import { useTabs } from '../store/tabs';
import { useUi } from '../store/ui';
import { Row, Section, Segmented, Switch, TextField } from './controls';

const AUTH_LABELS = { agent: 'SSH agent', key: 'Key file', password: 'Password' } as const;
type AuthKind = keyof typeof AUTH_LABELS;

const linkButton =
  'rounded-control px-2 py-1 text-fg-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-accent-glow';

function authFor(kind: AuthKind, current: SshAuth): SshAuth {
  if (kind === 'key')
    return { kind: 'key', path: current.kind === 'key' ? current.path : '~/.ssh/id_ed25519' };
  return { kind };
}

function HostEditor({ host, onChange }: { host: SshHost; onChange: (h: SshHost) => void }) {
  const systemSsh = useSshHosts((s) => s.systemSsh);
  const [portText, setPortText] = useState(String(host.port));
  const [note, setNote] = useState<string | null>(null);
  const problem = hostProblem(host);

  const forget = (what: 'key' | 'secrets') => {
    const done =
      what === 'key'
        ? commands.sshForgetHostKey(host.host, host.port)
        : commands.sshForgetSecrets(host.id);
    done
      .then(() => {
        setNote(
          what === 'key'
            ? 'Host key forgotten — the next connection will ask you to check it again.'
            : 'Saved password and passphrase removed from the keychain.',
        );
      })
      .catch((err: unknown) => {
        setNote(errorMessage(err));
      });
  };

  return (
    <>
      <Section title="Server">
        <Row label="Name">
          <TextField
            label="Host display name"
            value={host.name}
            onChange={(name) => {
              onChange({ ...host, name });
            }}
          />
        </Row>
        <Row label="Host" hint="Name or IP address.">
          <TextField
            label="Host name or address"
            value={host.host}
            mono
            placeholder="server.example.com"
            onChange={(name) => {
              onChange({ ...host, host: name.trim() });
            }}
          />
        </Row>
        <Row label="Port">
          <TextField
            label="Port"
            value={portText}
            mono
            width="w-24"
            onChange={(text) => {
              setPortText(text);
              onChange({ ...host, port: /^\d{1,5}$/.test(text) ? Number(text) : 0 });
            }}
          />
        </Row>
        <Row
          label="User"
          hint={host.systemSsh === true ? 'Empty: ssh decides (~/.ssh/config).' : undefined}
        >
          <TextField
            label="User name"
            value={host.user ?? ''}
            mono
            placeholder="deploy"
            onChange={(user) => {
              onChange({ ...host, user: user.trim() });
            }}
          />
        </Row>
      </Section>
      <Section title="Log in">
        <Row label="With">
          <Segmented
            label="Login method"
            value={host.auth.kind}
            options={(Object.keys(AUTH_LABELS) as AuthKind[]).map((k) => ({
              value: k,
              label: AUTH_LABELS[k],
            }))}
            onChange={(kind) => {
              onChange({ ...host, auth: authFor(kind, host.auth) });
            }}
          />
        </Row>
        {host.auth.kind === 'key' && (
          <Row label="Key file" hint="Asked for its passphrase if it has one.">
            <TextField
              label="Key file path"
              value={host.auth.path}
              mono
              onChange={(path) => {
                onChange({ ...host, auth: { kind: 'key', path } });
              }}
            />
          </Row>
        )}
        <Row
          label="Use system ssh"
          hint={
            systemSsh
              ? 'Runs your ssh program instead, so ~/.ssh/config, jump hosts and agents apply.'
              : 'No ssh program was found on this computer.'
          }
        >
          <Switch
            label="Use system ssh"
            checked={host.systemSsh === true}
            onChange={(on) => {
              onChange({ ...host, systemSsh: on && systemSsh });
            }}
          />
        </Row>
      </Section>
      {problem && (
        <p role="alert" className="-mt-3 mb-4 text-warn">
          {problem} Changes are saved once this is fixed.
        </p>
      )}
      <Section title="Saved trust">
        <div className="flex flex-wrap gap-1.5 py-2">
          <button
            type="button"
            className={linkButton}
            disabled={problem !== undefined}
            onClick={() => {
              forget('key');
            }}
          >
            Forget host key
          </button>
          <button
            type="button"
            className={linkButton}
            onClick={() => {
              forget('secrets');
            }}
          >
            Forget saved password
          </button>
        </div>
        {note && <p className="pb-2 text-fg-muted">{note}</p>}
      </Section>
    </>
  );
}

/** Settings → SSH: saved servers, how to log in, and forgetting keys and passwords. */
export function SshPanel() {
  const hosts = useSshHosts((s) => s.hosts);
  const setHosts = useSshHosts((s) => s.setHosts);
  const saveError = useSshHosts((s) => s.saveError);
  const [selected, setSelected] = useState<string | undefined>(hosts[0]?.id);
  const current = hosts.find((h) => h.id === selected);

  useEffect(() => {
    void useSshHosts.getState().load();
  }, []);

  const add = () => {
    const host = blankHost(hosts);
    setHosts([...hosts, host]);
    setSelected(host.id);
  };

  const remove = (id: string) => {
    const rest = hosts.filter((h) => h.id !== id);
    setHosts(rest);
    setSelected(rest[0]?.id);
  };

  const connect = (host: SshHost) => {
    void useSshHosts
      .getState()
      .flush()
      .then(() => {
        useTabs.getState().add(sshProfile(host.id));
        useUi.getState().setSettingsOpen(false);
      });
  };

  return (
    <Section title="Servers">
      <div className="flex flex-wrap items-center gap-1.5 pt-2 pb-4">
        {hosts.map((h) => (
          <button
            key={h.id}
            type="button"
            aria-pressed={h.id === selected}
            onClick={() => {
              setSelected(h.id);
            }}
            className={`rounded-control border px-2.5 py-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent-glow ${
              h.id === selected
                ? 'border-accent bg-accent-soft text-fg'
                : 'border-line text-fg-muted hover:border-line-strong hover:text-fg'
            }`}
          >
            {h.name || 'Untitled'}
          </button>
        ))}
        <button
          type="button"
          onClick={add}
          className="flex items-center gap-1 rounded-control px-2 py-1 text-fg-muted hover:bg-hover hover:text-fg outline-none focus-visible:ring-2 focus-visible:ring-accent-glow"
        >
          <Plus size={14} aria-hidden /> New server
        </button>
        {current && (
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              disabled={hostProblem(current) !== undefined}
              onClick={() => {
                connect(current);
              }}
              className="flex items-center gap-1 rounded-control bg-accent px-2.5 py-1 font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-accent-glow"
            >
              <Plug size={13} aria-hidden /> Connect
            </button>
            <button
              type="button"
              aria-label={`Delete ${current.name}`}
              onClick={() => {
                remove(current.id);
              }}
              className="flex items-center gap-1 rounded-control px-2 py-1 text-fg-faint hover:bg-hover hover:text-danger outline-none focus-visible:ring-2 focus-visible:ring-accent-glow"
            >
              <Trash2 size={14} aria-hidden /> Delete
            </button>
          </div>
        )}
      </div>
      {saveError && (
        <p role="alert" className="pb-3 text-danger">
          Not saved: {saveError}
        </p>
      )}
      {current ? (
        <HostEditor
          key={current.id}
          host={current}
          onChange={(next) => {
            setHosts(hosts.map((h) => (h.id === next.id ? next : h)));
          }}
        />
      ) : (
        <p className="pb-2 text-fg-muted">
          Save the servers you log in to. Lumen checks each server’s identity the first time and
          warns you if it ever changes. Passwords are only kept if you ask, and only in your
          system’s keychain.
        </p>
      )}
    </Section>
  );
}
