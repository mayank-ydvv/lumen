import { useAnnounced } from './announce';

/** What a screen reader is told about, besides what has the focus. */
export function Announcer() {
  const { text, turn } = useAnnounced();
  return (
    <div role="status" aria-live="polite" className="sr-only">
      <span key={turn}>{text}</span>
    </div>
  );
}
