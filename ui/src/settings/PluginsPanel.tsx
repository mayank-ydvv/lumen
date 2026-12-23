import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '../ipc';
import {
  pluginEnable,
  pluginInstall,
  pluginLook,
  pluginRemove,
  type PluginInfo,
  type PluginPreview,
} from '../ipc/plugins';
import { brings, rights, sendsAway } from '../plugins/rights';
import { usePlugins } from '../plugins/store';
import { Button, Field, input, Problem } from '../workflows/ui';
import { Section, Switch } from './controls';

/** Installed plugins, and installing one from a folder. */
export function PluginsPanel() {
  const plugins = usePlugins((s) => s.plugins);
  const [folder, setFolder] = useState('');
  const [preview, setPreview] = useState<PluginPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const change = (list: Promise<PluginInfo[]>) =>
    attempt(async () => {
      usePlugins.getState().apply(await list);
    });

  return (
    <>
      <Section title="Add a plugin">
        <p className="mb-3 text-fg-muted">
          Plugins add commands, panels, themes and lessons. Their code runs shut off from your
          files, your shell and Lumen itself. You see what a plugin may do before you install it.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(async () => {
              setPreview(null);
              setPreview(await pluginLook(folder));
            });
          }}
        >
          <Field label="Folder of the plugin" hint="the one with lumen-plugin.json in it">
            <span className="flex gap-2">
              <input
                value={folder}
                onChange={(e) => {
                  setFolder(e.target.value);
                }}
                placeholder="~/Downloads/some-plugin"
                spellCheck={false}
                className={`${input} min-w-0 flex-1 font-mono text-[12px]`}
              />
              <Button submit disabled={busy || folder.trim() === ''}>
                Look
              </Button>
            </span>
          </Field>
        </form>
        {problem !== null && <Problem>{problem}</Problem>}
        {preview && (
          <Preview
            preview={preview}
            busy={busy}
            onCancel={() => {
              setPreview(null);
            }}
            onInstall={() => {
              void change(pluginInstall(preview.look)).then(() => {
                setPreview(null);
                setFolder('');
              });
            }}
          />
        )}
      </Section>
      <Section title="Installed">
        {plugins.length === 0 && <p className="text-fg-muted">No plugins yet.</p>}
        <ul className="space-y-2">
          {plugins.map((plugin) => (
            <Installed
              key={plugin.id}
              plugin={plugin}
              onSwitch={(on) => void change(pluginEnable(plugin.id, on))}
              onRemove={() => void change(pluginRemove(plugin.id))}
            />
          ))}
        </ul>
      </Section>
    </>
  );
}

function Rights({ plugin }: { plugin: PluginInfo }) {
  const all = rights(plugin);
  if (all.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-fg-muted">
        <ShieldCheck size={14} aria-hidden /> It asks for no access to your terminal or the
        internet.
      </p>
    );
  }
  return (
    <>
      <p className="text-fg-muted">It may:</p>
      <ul className="ml-4 list-disc">
        {all.map((right) => (
          <li key={right}>{right}</li>
        ))}
      </ul>
      {sendsAway(plugin) && (
        <p className="mt-1.5 flex gap-1.5 text-warn">
          <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
          Together that means it could send your commands and their output there.
        </p>
      )}
    </>
  );
}

function Preview(props: {
  preview: PluginPreview;
  busy: boolean;
  onInstall: () => void;
  onCancel: () => void;
}) {
  const { plugin, replaces, gains } = props.preview;
  return (
    <div
      role="group"
      aria-label={`Install ${plugin.name}`}
      className="mt-3 rounded-panel border border-line-strong bg-raised p-3.5"
    >
      <p className="font-semibold">
        {plugin.name} <span className="font-normal text-fg-muted">{plugin.version}</span>
      </p>
      <p className="mb-2">{plugin.about}</p>
      <p className="mb-2 text-fg-muted">Adds {brings(plugin) || 'nothing'}.</p>
      {plugin.problem != null && <p className="mb-2 text-warn">{plugin.problem}</p>}
      <Rights plugin={plugin} />
      {replaces != null && (
        <p className="mt-2 text-fg-muted">
          Replaces version {replaces}.{gains && ' It asks for more than that version.'}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <Button primary disabled={props.busy} onClick={props.onInstall}>
          {replaces != null ? 'Replace' : 'Install'}
        </Button>
        <Button onClick={props.onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function Installed(props: {
  plugin: PluginInfo;
  onSwitch: (on: boolean) => void;
  onRemove: () => void;
}) {
  const { plugin } = props;
  const [sure, setSure] = useState(false);
  return (
    <li className="rounded-panel border border-line px-3.5 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {plugin.name} <span className="font-normal text-fg-muted">{plugin.version}</span>
          </p>
          <p className="text-fg-muted">{plugin.about}</p>
        </div>
        <Switch label={`Use ${plugin.name}`} checked={plugin.enabled} onChange={props.onSwitch} />
      </div>
      {plugin.problem != null && <p className="mt-1.5 text-warn">{plugin.problem}</p>}
      <details className="mt-2">
        <summary className="w-fit cursor-pointer rounded-control text-fg-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent">
          What it adds and may do
        </summary>
        <div className="mt-1.5">
          <p className="mb-1.5">Adds {brings(plugin) || 'nothing'}.</p>
          <Rights plugin={plugin} />
        </div>
      </details>
      <div className="mt-2 flex items-center gap-2">
        {sure ? (
          <>
            <Button danger autoFocus onClick={props.onRemove}>
              Remove {plugin.name}
            </Button>
            <Button
              onClick={() => {
                setSure(false);
              }}
            >
              Keep it
            </Button>
          </>
        ) : (
          <Button
            onClick={() => {
              setSure(true);
            }}
          >
            Remove…
          </Button>
        )}
      </div>
    </li>
  );
}
