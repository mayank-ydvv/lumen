import { Popover } from 'radix-ui';
import type { LessonWord } from '../ipc/lessons';
import { Prose } from './Prose';
import { findWords } from './words';

/** A lesson's text with `code` in backticks. Words from the list can be clicked. */
export function LessonText(props: {
  text: string;
  words: readonly LessonWord[];
  /** Words explained right here. */
  except?: readonly string[];
}) {
  return props.text
    .split('`')
    .map((part, i) =>
      i % 2 === 1 ? (
        <Prose key={i} text={`\`${part}\``} />
      ) : (
        findWords(part, props.words, props.except ?? []).map((p, j) =>
          p.word ? <Word key={`${String(i)}.${String(j)}`} text={p.text} word={p.word} /> : p.text,
        )
      ),
    );
}

function Word({ text, word }: { text: string; word: LessonWord }) {
  return (
    <Popover.Root>
      <Popover.Trigger
        title="What is this?"
        className="cursor-help rounded-[3px] underline decoration-accent decoration-dotted underline-offset-[3px] outline-none hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-accent"
      >
        {text}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={6}
          collisionPadding={10}
          aria-label={`What “${word.word}” means`}
          className="z-50 w-64 rounded-panel border border-line-strong bg-raised px-3 py-2.5 text-ui leading-relaxed text-fg-muted shadow-2xl outline-none animate-[fade-in_120ms_ease-out]"
        >
          <span className="font-semibold text-fg">{word.word}</span>
          <br />
          {word.means}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
