import { expect, test, type Page } from '@playwright/test';

/** Commands the mock shell ran, oldest first. */
const ran = (page: Page) =>
  page.evaluate(() => (window as unknown as { lumenMockRan: string[] }).lumenMockRan);

const box = (page: Page) => page.getByTestId('input-box').locator('.cm-content');

async function palette(page: Page, query: string, title: string): Promise<void> {
  // Both shortcuts, so the tests run on every system.
  const mac = await page.evaluate(() => navigator.userAgent.includes('Mac'));
  await page.keyboard.press(mac ? 'Meta+K' : 'Control+Shift+P');
  await page.getByLabel('Search commands').fill(query);
  await expect(page.getByRole('option', { name: title }).first()).toBeVisible();
  await page.getByRole('option', { name: title }).first().click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(box(page)).toBeFocused();
});

test('features are found from the palette', async ({ page }) => {
  await palette(page, 'history', 'Command history');
  await expect(page.getByRole('dialog', { name: 'Command history' })).toBeVisible();
  await page.keyboard.press('Escape');

  await palette(page, 'settings', 'Open settings');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await palette(page, 'workflows', 'Workflows…');
  await expect(page.getByRole('dialog', { name: 'Workflows' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeFocused();
});

test('Tab completes, Enter runs exactly what is typed', async ({ page }) => {
  await page.keyboard.type('git sta');
  await expect(page.getByRole('option', { name: /^status/ })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(box(page)).toHaveText('git status ');
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toEqual(['git status']);

  await expect(box(page)).toBeFocused();
  await page.keyboard.type('git co');
  await expect(page.getByRole('option', { name: /^commit/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toEqual(['git status', 'git co']);
});

test('a typo gets a fix that is typed, not run', async ({ page }) => {
  await page.keyboard.type('pyhton --version');
  await page.keyboard.press('Enter');
  const fix = page.getByRole('button', { name: /python3 --version/ });
  await fix.click();
  await expect(box(page)).toHaveText('python3 --version');
  expect(await ran(page)).toEqual(['pyhton --version']);
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toEqual(['pyhton --version', 'python3 --version']);
});

test('a workflow shows its commands, runs them in order and stops at a failure', async ({
  page,
}) => {
  await palette(page, 'release', 'Run workflow: Release a version');
  await page.getByLabel('version').fill('v2');
  await expect(page.getByRole('listitem').first()).toContainText('echo tag v2');
  expect(await ran(page)).toEqual([]);
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toEqual(['echo tag v2', 'echo push --follow-tags']);
  await expect(page.getByLabel('Workflow Release a version')).toContainText('Done');
  await page.getByRole('button', { name: 'Dismiss' }).click();

  // Importing shows it first and runs nothing.
  await palette(page, 'workflows', 'Workflows…');
  await page.getByRole('button', { name: 'Import' }).click();
  await page.getByLabel('Workflow YAML').fill('name: Check the project');
  await page.getByRole('button', { name: 'Look at it' }).click();
  await expect(page.getByRole('heading', { name: 'Check the project' })).toBeVisible();
  expect(await ran(page)).toHaveLength(2);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const card = page.getByLabel('Workflow Check the project');
  await expect(card).toContainText('It failed (exit 127)');
  await expect(card).toContainText('Step 2 of 3');
  expect((await ran(page)).slice(2)).toEqual(['echo lint', 'pyhton test.py']);
});

test('text in the box survives a split and a resize, at the prompt', async ({ page }) => {
  await page.keyboard.type('ls');
  await page.keyboard.press('Enter');
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('echo kept');
  await palette(page, 'split right', 'Split right');
  await page.setViewportSize({ width: 900, height: 500 });

  const first = page.getByTestId('input-box').first();
  await expect(first.locator('.cm-content')).toHaveText('echo kept');
  // The shell's own (hidden) cursor and the box are on the same line.
  const cursor = page.getByLabel('Terminal input').first();
  await expect
    .poll(async () => {
      const [a, b] = [await first.boundingBox(), await cursor.boundingBox()];
      return a && b ? Math.abs(a.y - b.y) : Infinity;
    })
    .toBeLessThan(3);
  await page.screenshot({ path: 'results/split.png' });
});
