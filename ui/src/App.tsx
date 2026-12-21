import { useEffect } from 'react';
import { useAppStore } from './store/appStore';
import { BenchOverlay } from './terminal/BenchOverlay';
import { TerminalPane } from './terminal/TerminalPane';

export function App() {
  const version = useAppStore((s) => s.version);
  const loadVersion = useAppStore((s) => s.loadVersion);

  useEffect(() => {
    void loadVersion();
  }, [loadVersion]);

  if (version.status === 'ready') {
    return (
      <main className="h-screen bg-[#14161f] p-2" aria-label={`Lumen v${version.version}`}>
        <TerminalPane />
        <BenchOverlay />
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col items-center justify-center gap-2 bg-[#14161f] font-mono text-[#e8eaf2]">
      <h1 className="text-3xl font-semibold text-[#f5c451]">Lumen</h1>
      {version.status === 'loading' && <p className="text-sm opacity-70">Connecting to core…</p>}
      {version.status === 'error' && (
        <p role="alert" className="text-sm text-red-400">
          Could not reach the core: {version.message}
        </p>
      )}
    </main>
  );
}
