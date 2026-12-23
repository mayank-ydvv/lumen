import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { box, palette } from './helpers.js';

const THEMES = ['lumen-dark', 'lumen-light', 'solarized-light', 'high-contrast-dark'] as const;

/** Starts with a saved theme and skill level, as after a first launch. */
async function start(page: Page, settings: Record<string, unknown>): Promise<void> {
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem('started') !== null) return; // a reload keeps later changes
    sessionStorage.setItem('started', 'yes');
    const first = JSON.parse(localStorage.getItem('lumen-mock:settings') ?? '{}') as object;
    localStorage.setItem('lumen-mock:settings', JSON.stringify({ ...first, ...saved }));
  }, settings);
  await page.goto('/');
  await expect(box(page)).toBeFocused();
}

/** WCAG 2.2 A and AA, plus AAA contrast where the theme promises it. */
async function check(page: Page, screen: string, aaa = false): Promise<void> {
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
    .exclude('.xterm');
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

for (const theme of THEMES) {
  const aaa = theme.startsWith('high-contrast');

  test(`${theme}: terminal, settings and dialogs`, async ({ page }) => {
    await start(page, { theme, skill: 'intermediate', reduceMotion: true });
    await page.keyboard.type('ls\r');
    await check(page, 'terminal', aaa);
    await page.screenshot({ path: `results/theme-${theme}.png` });
    await page.getByRole('button', { name: 'Settings' }).click();
    for (const tab of await page.getByRole('dialog').getByRole('tab').all()) {
      await tab.click();
      await check(page, `settings: ${await tab.innerText()}`, aaa);
    }
    await page.getByRole('button', { name: 'Close settings' }).click();
    await expect(box(page)).toBeFocused();

    await page.keyboard.type('rm -rf ~\r');
    await expect(page.getByTestId('danger-dialog')).toBeVisible();
    await check(page, 'danger dialog', aaa);
    await page.keyboard.press('Escape');
  });

  test(`${theme}: palette, history, lessons and panels`, async ({ page }) => {
    await start(page, { theme, skill: 'beginner', reduceMotion: true, ai: true });
    await page.getByRole('button', { name: 'Command palette' }).click();
    await expect(page.getByRole('option').first()).toBeVisible();
    await check(page, 'palette', aaa);
    await page.keyboard.press('Escape');
    for (const [query, title] of [
      ['history', 'Command history'],
      ['workflows', 'Workflows…'],
      ['search all', 'Search all tabs'],
    ] as const) {
      await palette(page, query, title);
      await expect(page.getByRole('dialog')).toBeVisible();
      await check(page, title, aaa);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    // Each with something that only its loaded content has.
    for (const [title, content] of [
      ['Git panel', 'Commit'],
      ['Project scripts', 'package.json'],
      ['Docker panel', 'Containers'],
      ['Lessons', 'XP'],
      ['Agent panel (runs Claude Code)', 'Claude'],
    ] as const) {
      await palette(page, title, title);
      const panel = page.getByRole('complementary').filter({ hasText: content });
      await expect(panel).toBeVisible();
      await check(page, title, aaa);
      if (title === 'Git panel') await page.screenshot({ path: `results/git-${theme}.png` });
    }
  });
}

test('everything around the terminal works by keyboard', async ({ page }) => {
  await start(page, { skill: 'intermediate' });
  const mac = await page.evaluate(() => navigator.userAgent.includes('Mac'));
  const next = mac ? 'Meta+F6' : 'Control+F6';
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(box(page).last()).toBeFocused();

  await page.keyboard.press(next);
  await expect(page.getByRole('tab').nth(1)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab').nth(0)).toBeFocused();
  await expect(page.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab').nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(box(page).first()).toBeFocused();

  await page.keyboard.press(next);
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await expect(page.getByRole('tab')).toHaveCount(1);
});

test('a screen reader hears how a command ended', async ({ page }) => {
  await start(page, { skill: 'intermediate', screenReader: true });
  await page.keyboard.type('ls\r');
  await expect(page.getByRole('status').filter({ hasText: 'Command finished' })).toBeAttached();
  await expect(page.locator('.xterm-accessibility').first()).toContainText('Cargo.toml');
});
