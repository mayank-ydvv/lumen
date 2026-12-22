/** Up and Down through past commands, like a shell: what was typed first is a filter, and
 * comes back at the end. */
export class Recall {
  private items: string[] | null = null;
  private draft = '';
  private at = -1;

  /** `load` gives past commands, newest first; asked once per prompt. */
  constructor(private readonly load: () => Promise<string[]>) {}

  /** The next older command starting with what was typed, or `null` at the end. O(items). */
  async older(current: string): Promise<string | null> {
    if (this.at === -1) this.draft = current;
    this.items ??= [...new Set(await this.load())];
    for (let i = this.at + 1; i < this.items.length; i++) {
      const item = this.items[i];
      if (item?.startsWith(this.draft) === true && item !== this.draft) {
        this.at = i;
        return item;
      }
    }
    return null;
  }

  /** The next newer one, then the text typed first; `null` when already there. */
  newer(): string | null {
    if (this.at === -1 || !this.items) return null;
    for (let i = this.at - 1; i >= 0; i--) {
      const item = this.items[i];
      if (item?.startsWith(this.draft) === true && item !== this.draft) {
        this.at = i;
        return item;
      }
    }
    this.at = -1;
    return this.draft;
  }

  /** The text was edited: the next Up starts over from it. */
  edited(): void {
    this.at = -1;
  }

  /** A new prompt: there may be new commands. */
  reset(): void {
    this.items = null;
    this.at = -1;
    this.draft = '';
  }
}
