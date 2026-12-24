import { useEffect, useState } from 'react';
import { recentFolders, type RecentFolder } from '../ipc/history';
import { usedText } from './start';

/** The folders worked in last, with when that was in words; read again for each fresh page. */
export function useRecentFolders(fresh: boolean): (RecentFolder & { used: string })[] {
  const [folders, setFolders] = useState<(RecentFolder & { used: string })[]>([]);
  useEffect(() => {
    if (!fresh) return;
    let gone = false;
    recentFolders()
      .then((found) => {
        if (gone) return;
        const now = Date.now();
        setFolders(found.map((f) => ({ ...f, used: usedText(f.usedAt, now) })));
      })
      .catch((err: unknown) => {
        console.warn('[lumen] no recent folders:', err);
      });
    return () => {
      gone = true;
    };
  }, [fresh]);
  return folders;
}
