import { useEffect, useState } from 'react';
import { clockText } from '../blocks/blockView';
import { computerLoad, type ComputerLoad } from '../ipc/computer';
import { diskText, memoryText } from '../page/computer';

const EVERY_MS = 3000;
/** Use of the processor is only known from the second reading on. */
const SECOND_MS = 700;

/** One line at the bottom of the window: how busy the computer is, and the time. Reads nothing
 * while the window can't be seen. */
export function ComputerLine() {
  const [load, setLoad] = useState<ComputerLoad | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const read = async () => {
      setNow(Date.now());
      const next = await computerLoad().catch(() => null);
      if (gone) return;
      if (next) setLoad(next);
      if (document.hidden) return;
      clearTimeout(timer);
      timer = setTimeout(() => void read(), next?.processor === null ? SECOND_MS : EVERY_MS);
    };
    const seen = () => {
      clearTimeout(timer);
      if (!document.hidden) void read();
    };
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, []);

  return (
    <footer
      aria-label="This computer"
      className="flex h-[30px] shrink-0 items-center gap-7 overflow-hidden border-t border-line bg-canvas px-11 font-mono text-[11.5px] max-[560px]:px-4 whitespace-nowrap text-fg-muted tabular-nums select-none"
    >
      {load && (
        <>
          <span>
            Processor {load.processor === null ? '…' : `${String(Math.round(load.processor))} %`}
          </span>
          <span>
            Memory {memoryText(load.memoryUsed)} of {memoryText(load.memory)} GB
          </span>
          {load.diskFree !== null && <span>Disk {diskText(load.diskFree)} GB free</span>}
        </>
      )}
      <time className="ml-auto">{clockText(now)}</time>
    </footer>
  );
}
