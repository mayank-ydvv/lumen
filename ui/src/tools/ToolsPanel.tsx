import { Maximize2, Minimize2, X } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { lazy, Suspense, useState } from 'react';
import { IconButton } from '../claude/parts';
import { useUi, type Tool } from '../store/ui';
import { focusedSession } from '../terminal/focused';

const GitPanel = lazy(() => import('../git/GitPanel').then((m) => ({ default: m.GitPanel })));

const ScriptsPanel = lazy(() =>
  import('../scripts/ScriptsPanel').then((m) => ({ default: m.ScriptsPanel })),
);
const DockerPanel = lazy(() =>
  import('../docker/DockerPanel').then((m) => ({ default: m.DockerPanel })),
);

const TOOLS: readonly { id: Tool; label: string }[] = [
  { id: 'git', label: 'Git' },
  { id: 'scripts', label: 'Scripts' },
  { id: 'docker', label: 'Docker' },
];

/** Git, scripts and containers of the focused pane's project, beside the terminals. */
export function ToolsPanel() {
  const tool = useUi((s) => s.tool);
  const [wide, setWide] = useState(false);
  const { showTool, closeTools } = useUi.getState();
  return (
    <aside
      data-region="panel"
      aria-label="Project panel"
      className={`flex flex-col overflow-hidden rounded-panel border border-line bg-canvas text-ui text-fg animate-[fade-in_140ms_ease-out] ${
        // Over the terminals, not instead of them: they keep their size.
        wide ? 'absolute inset-0 z-10' : 'w-[min(420px,50vw)] shrink-0'
      }`}
    >
      <Tabs.Root
        value={tool}
        onValueChange={(value) => {
          showTool(value as Tool);
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <header className="flex shrink-0 items-center gap-1 border-b border-line py-1.5 pr-2 pl-2.5">
          <Tabs.List aria-label="Project panel" className="flex min-w-0 flex-1 gap-0.5">
            {TOOLS.map(({ id, label }) => (
              <Tabs.Trigger
                key={id}
                value={id}
                className="rounded-control px-2.5 py-1 text-[13px] font-medium text-fg-muted transition-colors outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-hover data-[state=active]:text-fg"
              >
                {label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <IconButton
            label={wide ? 'Make the panel narrow' : 'Make the panel wide'}
            onClick={() => {
              setWide(!wide);
            }}
          >
            {wide ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
          </IconButton>
          <IconButton
            label="Close the panel"
            onClick={() => {
              closeTools();
              focusedSession()?.focus();
            }}
          >
            <X size={16} aria-hidden />
          </IconButton>
        </header>
        <Tabs.Content
          value={tool}
          tabIndex={-1}
          className="flex min-h-0 flex-1 flex-col outline-none"
        >
          <Suspense fallback={null}>
            {tool === 'git' && <GitPanel wide={wide} />}
            {tool === 'scripts' && <ScriptsPanel />}
            {tool === 'docker' && <DockerPanel />}
          </Suspense>
        </Tabs.Content>
      </Tabs.Root>
    </aside>
  );
}
