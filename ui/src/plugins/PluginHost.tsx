import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { IconButton } from '../claude/parts';
import { pluginPanel, type PluginInfo } from '../ipc/plugins';
import { useUi } from '../store/ui';
import { focusedSession } from '../terminal/focused';
import type { Bridge } from './bridge';
import { Frame } from './Frame';
import { usePlugins } from './store';

/** The pages of plugins: a hidden one per plugin in use, and the open panel. */
export function PluginHost() {
  const plugins = usePlugins((s) => s.plugins);
  const started = usePlugins((s) => s.started);
  const open = useUi((s) => s.pluginPanel);
  const shown = plugins.find((p) => p.id === open && p.enabled);
  return (
    <>
      {plugins
        .filter((p) => started.includes(p.id))
        .map((p) => (
          <HiddenPage key={`${p.id} ${p.mainUrl ?? ''}`} plugin={p} />
        ))}
      {shown?.panel && <Panel key={shown.panel.url} plugin={shown} panel={shown.panel} />}
    </>
  );
}

/** Runs the plugin's script and gives it its commands. */
function HiddenPage({ plugin }: { plugin: PluginInfo }) {
  const [bridge, setBridge] = useState<Bridge | null>(null);
  const runs = usePlugins((s) => s.runs);
  const done = useRef(0);
  const keep = useCallback((made: Bridge | null) => {
    setBridge(made);
  }, []);
  useEffect(() => {
    if (!bridge) return;
    for (const run of runs) {
      if (run.plugin !== plugin.id || run.turn <= done.current) continue;
      done.current = run.turn;
      bridge.run(run.command);
    }
  }, [bridge, runs, plugin.id]);
  if (plugin.mainUrl == null) return null;
  return (
    <Frame
      plugin={plugin}
      kind="main"
      url={plugin.mainUrl}
      title={`${plugin.name} (hidden)`}
      className="invisible absolute size-0 overflow-hidden"
      onBridge={keep}
    />
  );
}

function Panel({ plugin, panel }: { plugin: PluginInfo; panel: NonNullable<PluginInfo['panel']> }) {
  useEffect(() => {
    pluginPanel(plugin.id).catch(() => undefined);
    return () => {
      pluginPanel(null).catch(() => undefined);
    };
  }, [plugin.id]);
  return (
    <aside
      data-region="panel"
      aria-label={`${plugin.name}: ${panel.title}`}
      className="flex w-[min(420px,50vw)] shrink-0 flex-col overflow-hidden rounded-panel border border-line bg-canvas text-ui text-fg animate-[fade-in_140ms_ease-out]"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-line py-1.5 pr-2 pl-3">
        <h2 className="min-w-0 truncate text-[13px] font-medium">{panel.title}</h2>
        {/* Always there, so a page can't pass for a part of Lumen. */}
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-muted">
          Plugin: {plugin.name}
        </span>
        <IconButton
          label="Close the panel"
          onClick={() => {
            useUi.getState().closePluginPanel();
            focusedSession()?.focus();
          }}
        >
          <X size={16} aria-hidden />
        </IconButton>
      </header>
      <Frame
        plugin={plugin}
        kind="panel"
        url={panel.url}
        title={panel.title}
        className="min-h-0 w-full flex-1"
      />
    </aside>
  );
}
