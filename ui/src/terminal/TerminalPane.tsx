import { useEffect, useRef } from 'react';
import '@xterm/xterm/css/xterm.css';
import { TerminalSession } from './session';

/** A terminal running the user's shell, filling its parent. */
export function TerminalPane() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let session: TerminalSession | undefined;
    let cancelled = false;
    void TerminalSession.open(el).then((s) => {
      if (cancelled) s.dispose();
      else session = s;
    });
    return () => {
      cancelled = true;
      session?.dispose();
    };
  }, []);

  return <div ref={container} className="h-full w-full overflow-hidden" data-testid="terminal" />;
}
