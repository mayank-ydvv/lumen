import { Component, type ReactNode } from 'react';
import { appRestart, noteWindowError } from '../ipc/about';
import { Button } from '../workflows/ui';

/** Shows a way out when drawing the window fails, instead of an empty window. */
export class CrashScreen extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };

  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true };
  }

  override componentDidCatch(error: unknown): void {
    noteWindowError(error);
  }

  override render(): ReactNode {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="grid h-screen place-items-center bg-canvas p-8 text-ui text-fg">
        <div role="alert" className="max-w-md">
          <h1 className="mb-2 text-[16px] font-semibold">Lumen’s window ran into a problem</h1>
          <p className="mb-2">
            Restarting brings your tabs and folders back. Programs still running in them will end.
          </p>
          <p className="mb-4 text-fg-muted">
            A note about where it happened is kept on this computer. It holds none of your commands
            or files. You find it in Settings, About.
          </p>
          <Button primary autoFocus onClick={() => void appRestart()}>
            Restart Lumen
          </Button>
        </div>
      </main>
    );
  }
}
