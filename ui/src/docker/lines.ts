/** Lines of a log that are drawn at first. */
export const FIRST_LINES = 1000;

/** The last lines of a text, and how many come before them. O(length of what is kept), plus a
 * count of the rest. */
export function lastLines(text: string, count: number): { shown: string; before: number } {
  const body = text.endsWith('\n') ? text.slice(0, -1) : text;
  let at = body.length;
  for (let i = 0; i < count; i++) {
    // `lastIndexOf` takes a negative place for 0, and would find that line end again.
    at = at === 0 ? -1 : body.lastIndexOf('\n', at - 1);
    if (at === -1) return { shown: body, before: 0 };
  }
  let before = 1;
  for (let i = body.indexOf('\n'); i !== -1 && i < at; i = body.indexOf('\n', i + 1)) before++;
  return { shown: body.slice(at + 1), before };
}
