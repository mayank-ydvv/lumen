import { focusedSession } from '../terminal/focused';

const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), [tabindex="0"], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]';

/** Moves the keyboard to the next part of the window: title bar, terminals, side panel. In a
 * terminal the Tab key belongs to the shell, so this is the way out of it. */
export function focusNextRegion(root: ParentNode = document): void {
  const regions = [...root.querySelectorAll<HTMLElement>('[data-region]')];
  const at = regions.findIndex((r) => r.contains(document.activeElement));
  for (let i = 1; i <= regions.length; i++) {
    const region = regions[(at + i) % regions.length];
    if (!region) return;
    if (region.dataset.region === 'terminal') {
      const session = focusedSession();
      if (!session) continue;
      session.focus();
      return;
    }
    const target =
      region.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
      region.querySelector<HTMLElement>(FOCUSABLE);
    if (target) {
      target.focus();
      return;
    }
  }
}
