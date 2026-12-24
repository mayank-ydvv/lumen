import { useEffect, useState } from 'react';
import { explained } from '../learn/explain';
import { noteLines, type NoteLine } from './notes';

/** Notes on commands, by command; missing until the core answered. */
export function useNotes(pane: number, wanted: string[]): Partial<Record<string, NoteLine[]>> {
  const [found, setFound] = useState<Partial<Record<string, NoteLine[]>>>({});
  const key = JSON.stringify(wanted);
  useEffect(() => {
    let gone = false;
    const commands = [...new Set(JSON.parse(key) as string[])];
    void Promise.all(
      commands.map(async (c) => [c, noteLines((await explained(pane, c))?.parts ?? [])] as const),
    ).then((all) => {
      if (!gone) setFound(Object.fromEntries(all));
    });
    return () => {
      gone = true;
    };
  }, [pane, key]);
  return found;
}
