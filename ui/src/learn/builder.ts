import { create } from 'zustand';
import type { BuilderChoice, BuilderChosen, BuilderForm } from '../ipc/learn';
import type { Explained } from './explain';

/** The pane the command builder works for, and what is typed there. */
export const useBuilder = create<{ open: Explained | null }>()(() => ({ open: null }));

/** What is filled in: chosen flags with their values, and the arguments. */
export interface Filled {
  flags: Readonly<Record<string, string>>;
  args: readonly string[];
}

export const filledFrom = (form: BuilderForm): Filled => ({
  flags: Object.fromEntries(form.chosen.map((c) => [c.name, c.value])),
  args: form.arguments,
});

export const chosenFlags = (filled: Filled): BuilderChosen[] =>
  Object.entries(filled.flags).map(([name, value]) => ({ name, value }));

/** Chosen flags whose value is still missing. */
export const missing = (form: BuilderForm, filled: Filled): string[] =>
  form.flags
    .filter((f) => f.value?.required === true && filled.flags[f.names[0] ?? ''] === '')
    .map((f) => f.names[0] ?? '');

/** The choices whose names or description hold every word of `query`. O(n). */
export function matching(choices: readonly BuilderChoice[], query: string): BuilderChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return choices.filter((c) => {
    const text = `${c.names.join(' ')} ${c.about}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
