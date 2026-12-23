import type { LessonWord } from '../ipc/lessons';

export interface Part {
  text: string;
  word?: LessonWord;
}

/** Cuts a text at the first use of each listed word. Whole words only, longest first, so that
 * “Claude Code” isn't taken for “Claude”. O(text × words), both short. */
export function findWords(
  text: string,
  words: readonly LessonWord[],
  except: readonly string[],
): Part[] {
  const forms = words
    .filter((w) => !except.includes(w.word))
    .flatMap((w) => [w.word, ...w.also].map((form) => [form.toLowerCase(), w] as const));
  if (forms.length === 0) return [{ text }];
  const byForm = new Map(forms);
  const pattern = [...byForm.keys()].sort((a, b) => b.length - a.length).join('|');
  const seen = new Set<string>();
  const parts: Part[] = [];
  let end = 0;
  for (const match of text.matchAll(new RegExp(`\\b(?:${pattern})\\b`, 'gi'))) {
    const word = byForm.get(match[0].toLowerCase());
    if (!word || seen.has(word.word)) continue;
    seen.add(word.word);
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: match[0], word });
    end = match.index + match[0].length;
  }
  if (end < text.length || parts.length === 0) parts.push({ text: text.slice(end) });
  return parts;
}
