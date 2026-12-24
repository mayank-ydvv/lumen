/** Words and numbers about this computer. */
import { useEffect } from 'react';
import { create } from 'zustand';
import { computerFacts, type ComputerFacts } from '../ipc/computer';
import { OS } from '../platform';

interface Known {
  facts: ComputerFacts | null;
  /** When they were read; it has been up for longer since. */
  at: number;
}

const useKnown = create<Known>()(() => ({ facts: null, at: 0 }));
let asked = false;

/** The facts, read once per window. */
export function useComputer(): Known {
  useEffect(() => {
    if (asked) return;
    asked = true;
    computerFacts()
      .then((facts) => {
        useKnown.setState({ facts, at: Date.now() });
      })
      .catch((err: unknown) => {
        console.warn('[lumen] no facts about this computer:', err);
      });
  }, []);
  return useKnown();
}

/** `ada@studio`, as in a shell's prompt. */
export const whereText = (facts: ComputerFacts | null): string | null =>
  facts?.user != null && facts.host != null ? `${facts.user}@${facts.host}` : null;

/** Where the systems keep the accounts' own folders: `/Users/ada`, `/home/ada`, `C:\\Users\\Ada`. */
const HOME = /^(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\|\/(?=root(?:\/|$)))([^\\/]+)/;

/** `~/projects/weather`: the person's own folder as `~`, and only the end of a long path. */
export function folderText(path: string, user: string | null): string {
  const [home, owner] = HOME.exec(path) ?? [];
  const own = home !== undefined && owner?.toLowerCase() === user?.toLowerCase();
  const short = own ? `~${path.slice(home.length)}` : path;
  const slash = short.includes('\\') ? '\\' : '/';
  const parts = short.split(slash).filter((p) => p !== '');
  if (parts.length <= 3) return short;
  return [own ? '~' : '', '…', ...parts.slice(-2)].join(slash).replace(/^[\\/]/, '');
}

/** Memory is counted in units of 1024, as on its box: `9.8`, `16`. */
export const memoryText = (bytes: number): string =>
  (bytes / 1024 ** 3).toFixed(1).replace(/\.0$/, '');

/** Disks as the system's own file manager counts them. */
export function diskText(bytes: number): string {
  const gb = bytes / (OS === 'windows' ? 1024 ** 3 : 1e9);
  return gb < 10 ? gb.toFixed(1) : String(Math.floor(gb));
}

/** `3 hours, 6 minutes` */
export function upText(seconds: number): string {
  const count = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;
  const minutes = Math.floor(seconds / 60);
  const [days, hours, rest] = [
    Math.floor(minutes / 1440),
    Math.floor((minutes % 1440) / 60),
    minutes % 60,
  ];
  if (days > 0)
    return hours > 0 ? `${count(days, 'day')}, ${count(hours, 'hour')}` : count(days, 'day');
  if (hours > 0)
    return rest > 0 ? `${count(hours, 'hour')}, ${count(rest, 'minute')}` : count(hours, 'hour');
  return count(Math.max(1, rest), 'minute');
}
