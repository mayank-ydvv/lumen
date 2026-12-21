import { useEffect, useState } from 'react';
import { bench, summarize, type Summary } from './frameStats';

interface Snapshot {
  frames: Summary;
  echo: Summary;
  firstOutputMs: number | undefined;
}

const fmt = (ms: number) => ms.toFixed(1);

/** Live frame-time and key-echo stats; rendered only in `VITE_LUMEN_BENCH=1` builds. */
export function BenchOverlay() {
  const [snap, setSnap] = useState<Snapshot>();

  useEffect(() => {
    if (!bench) return;
    const probe = bench;
    probe.start();
    const timer = setInterval(() => {
      setSnap({
        frames: summarize(probe.frames.snapshot()),
        echo: summarize(probe.echo.snapshot()),
        firstOutputMs: probe.firstOutputMs,
      });
    }, 1000);
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'r') probe.reset();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (!bench || !snap) return null;
  return (
    <div className="pointer-events-none fixed right-2 bottom-2 z-50 rounded bg-black/80 px-3 py-2 font-mono text-xs text-[#f5c451]">
      <div>
        frames n={snap.frames.count} p50={fmt(snap.frames.p50)} p95={fmt(snap.frames.p95)} max=
        {fmt(snap.frames.max)} ms
      </div>
      <div>
        echo n={snap.echo.count} p50={fmt(snap.echo.p50)} p95={fmt(snap.echo.p95)} max=
        {fmt(snap.echo.max)} ms
      </div>
      <div>
        first output {snap.firstOutputMs === undefined ? '–' : fmt(snap.firstOutputMs)} ms after
        load
      </div>
    </div>
  );
}
