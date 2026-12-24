import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2 A and AA, plus AAA contrast where the theme promises it. */
export async function check(page: Page, screen: string, aaa = false): Promise<void> {
  // Colours are read from the screen, so a fade must be over.
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect === null),
  );
  const builder = new AxeBuilder({ page })
    .withTags([
      'wcag2a',
      'wcag2aa',
      'wcag21a',
      'wcag21aa',
      'wcag22aa',
      ...(aaa ? ['wcag2aaa'] : []),
    ])
    // Drawn by xterm.js: a program's own colours, and its screen-reader copy of the text.
    .exclude('.xterm')
    // The logo, a picture made of letters.
    .exclude('.lumen-letters')
    // Small pictures of other themes.
    .exclude('.lumen-preview');
  const { violations } = await builder.analyze();
  expect
    .soft(
      violations.map((v) => ({
        rule: v.id,
        where: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary ?? ''}`),
      })),
      screen,
    )
    .toEqual([]);
}
