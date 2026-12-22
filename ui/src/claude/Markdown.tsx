import { memo } from 'react';
import type { Block, Span } from '../ipc/agent';
import { openUrl } from '../ipc/pty';

/** The agent's text. It arrives as data from the core, so nothing in it can become HTML. */
export function Blocks({ blocks }: { blocks: readonly Block[] }) {
  return blocks.map((block, i) => <One key={i} block={block} />);
}

const One = memo(function One({ block }: { block: Block }) {
  switch (block.type) {
    case 'text':
      return (
        <p className="my-1.5 leading-relaxed break-words whitespace-pre-wrap">
          <Spans spans={block.spans} />
        </p>
      );
    case 'heading':
      return (
        <p
          role="heading"
          aria-level={Math.min(block.level + 2, 6)}
          className={`mt-3 mb-1 font-semibold ${block.level < 3 ? 'text-[14px]' : 'text-[13px]'}`}
        >
          <Spans spans={block.spans} />
        </p>
      );
    case 'code':
      return (
        <pre className="my-2 overflow-x-auto rounded-control border border-line bg-chrome px-3 py-2 font-mono text-[12px] leading-relaxed">
          {block.text}
        </pre>
      );
    case 'list': {
      const Tag = block.start === null ? 'ul' : 'ol';
      return (
        <Tag
          {...(block.start === null ? {} : { start: block.start })}
          className={`my-1.5 pl-5 ${block.start === null ? 'list-disc' : 'list-decimal'} marker:text-fg-faint`}
        >
          {block.items.map((item, i) => (
            <li key={i} className="[&>p]:my-0.5">
              <Blocks blocks={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case 'quote':
      return (
        <blockquote className="my-2 border-l-2 border-line-strong pl-3 text-fg-muted">
          <Blocks blocks={block.blocks} />
        </blockquote>
      );
    case 'table': {
      const [head, ...body] = block.rows;
      return (
        <div className="my-2 overflow-x-auto">
          <table className="border-collapse text-left">
            <thead>
              <tr>
                {head?.map((cell, i) => (
                  <th key={i} className="border-b border-line-strong px-2 py-1 font-medium">
                    <Spans spans={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j} className="border-b border-line px-2 py-1 align-top">
                      <Spans spans={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'rule':
      return <hr className="my-3 border-line" />;
  }
});

function Spans({ spans }: { spans: readonly Span[] }) {
  return spans.map((span, i) => {
    const look = [
      span.bold ? 'font-semibold' : '',
      span.italic ? 'italic' : '',
      span.code ? 'rounded-[4px] bg-hover px-1 py-px font-mono text-[0.92em]' : '',
    ].join(' ');
    const { link } = span;
    if (link === null || !/^https?:\/\//i.test(link)) {
      return (
        <span key={i} className={look} title={link ?? undefined}>
          {span.text}
        </span>
      );
    }
    return (
      <button
        key={i}
        type="button"
        role="link"
        title={link}
        onClick={() => {
          openUrl(link).catch((err: unknown) => {
            console.warn('[lumen] could not open the link:', err);
          });
        }}
        className={`text-accent underline underline-offset-2 outline-none select-text focus-visible:ring-2 focus-visible:ring-accent-glow ${look}`}
      >
        {span.text}
      </button>
    );
  });
}
