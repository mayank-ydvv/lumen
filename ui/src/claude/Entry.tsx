import { memo } from 'react';
import { Blocks } from './Markdown';
import type { Item, Mark } from './session';
import { ToolCard } from './ToolCard';

/** One entry of a chat, now or earlier. */
export const Entry = memo(function Entry(props: {
  session: number;
  item: Item;
  mark: Mark | undefined;
  wide: boolean;
}) {
  const { item } = props;
  switch (item.kind) {
    case 'you':
      return (
        <div className="my-3 rounded-tab bg-accent-soft px-3 py-2 leading-relaxed break-words whitespace-pre-wrap select-text">
          <span className="sr-only">You: </span>
          {item.text}
        </div>
      );
    case 'text':
      return (
        <div className="select-text">
          <Blocks blocks={item.blocks} />
          <Blocks blocks={item.tail} />
        </div>
      );
    case 'tool':
      return <ToolCard {...props} item={item} />;
    case 'note':
      return (
        <p
          className={`my-2 leading-relaxed break-words select-text ${item.tone === 'problem' ? 'text-danger' : 'text-fg-muted'}`}
        >
          {item.text}
        </p>
      );
  }
});
