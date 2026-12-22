/** A sentence with `code` in backticks. */
export function Prose({ text }: { text: string }) {
  return text.split('`').map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <code key={i} className="rounded-[4px] bg-hover px-1 py-px font-mono text-[0.92em] text-fg">
        {part}
      </code>
    ),
  );
}
