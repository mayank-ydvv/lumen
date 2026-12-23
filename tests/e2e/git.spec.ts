import { expect, test, type Page } from '@playwright/test';
import { box, palette, ran } from './helpers.js';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Project panel' });
const group = (page: Page, name: string) => panel(page).getByRole('region', { name, exact: true });
const actions = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { lumenMockGit: { actions: unknown[] } }).lumenMockGit.actions,
  );
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `results/${name}.png`, animations: 'disabled' });

async function open(page: Page, project?: string): Promise<void> {
  if (project !== undefined) {
    await page.addInitScript((p) => {
      localStorage.setItem('lumen-mock:gitProject', p);
    }, project);
  }
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await page.getByRole('button', { name: 'Project panel' }).click();
}

test('files are staged, by part too, and committed', async ({ page }) => {
  await open(page);
  await expect(group(page, 'Changes').getByRole('listitem')).toHaveCount(4);
  await shot(page, 'git-files');
  await panel(page).getByRole('button', { name: 'Stage old.txt' }).click();
  await expect(group(page, 'Staged').getByRole('listitem')).toHaveCount(3);
  await panel(page)
    .getByRole('button', { name: /^changed TabStrip/ })
    .click();
  await shot(page, 'git-diff');
  await panel(page).getByRole('button', { name: 'Stage this part (2)' }).click();
  await expect(panel(page).getByRole('button', { name: /^Stage this part/ })).toHaveCount(2);
  await panel(page).getByRole('button', { name: 'Make the panel wide' }).click();
  await shot(page, 'git-diff-wide');
  await panel(page).getByRole('button', { name: 'Make the panel narrow' }).click();
  await panel(page).getByRole('button', { name: 'Back to the files' }).click();
  // In both: one part is staged, two aren't.
  await expect(group(page, 'Staged').getByText('TabStrip.tsx')).toBeVisible();
  await expect(group(page, 'Changes').getByText('TabStrip.tsx')).toBeVisible();

  const commit = panel(page).getByRole('button', { name: 'Commit 4' });
  await expect(commit).toBeDisabled();
  const message = panel(page).getByLabel('Commit message');
  await message.fill('hook says no');
  await commit.click();
  await expect(panel(page).getByRole('alert')).toContainText('lint: 2 problems');
  await expect(message).toHaveValue('hook says no');
  await message.fill('feat: part buttons');
  await message.press('ControlOrMeta+Enter');
  await expect(panel(page).getByRole('status')).toContainText('4f1c2ab');
  await expect(message).toHaveValue('');
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
  const done = await actions(page);
  expect(done).toContainEqual({ type: 'stage', paths: ['old.txt'] });
  expect(done.at(-1)).toEqual({ type: 'commit', message: 'feat: part buttons', amend: false });
});

test('branches: Git’s reason is shown, and a new one is made', async ({ page }) => {
  await open(page);
  await panel(page)
    .getByRole('button', { name: /^Branch main/ })
    .click();
  await panel(page)
    .getByRole('button', { name: /old-idea/ })
    .click();
  await expect(panel(page).getByRole('alert')).toContainText('would be overwritten');
  await shot(page, 'git-branches');
  await panel(page).getByLabel('Find a branch, or name a new one').fill('topic/new');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('button', { name: /^Branch topic\/new/ })).toBeVisible();
  // Without an upstream branch, the push says where it goes.
  await panel(page).getByRole('button', { name: 'Push' }).click();
  await expect.poll(() => ran(page)).toContain('git push -u origin HEAD');
});

test('conflicts need a choice for every part', async ({ page }) => {
  await open(page, 'merge');
  await expect(panel(page).getByRole('status')).toContainText('A merge isn’t finished');
  await expect(panel(page).getByLabel('Commit message')).toHaveValue(/^Merge branch/);
  await expect(panel(page).getByRole('button', { name: 'Stage all', exact: true })).toHaveCount(0);
  await shot(page, 'git-merge');
  await group(page, 'Conflicts').getByRole('button').click();
  const part = (n: number) => panel(page).getByRole('group', { name: `Part ${String(n)}` });
  await expect(panel(page).getByRole('button', { name: '2 parts need a choice' })).toBeDisabled();
  await part(1).getByText('Both').click();
  await part(2).getByText('topic/part-buttons').first().click();
  await shot(page, 'git-conflict');
  await panel(page).getByRole('button', { name: 'Save and mark as resolved' }).click();
  await expect(group(page, 'Conflicts')).toHaveCount(0);
  expect((await actions(page)).at(-1)).toMatchObject({
    type: 'resolve',
    version: 'c1',
    choices: ['both', 'theirs'],
  });
});

test('outside a project it offers git init, typed but not run', async ({ page }) => {
  await open(page, 'none');
  await expect(panel(page)).toContainText('isn’t in a Git project');
  await panel(page).getByRole('button', { name: 'Type git init in the terminal' }).click();
  await expect(box(page)).toHaveText('git init');
  expect(await ran(page)).not.toContain('git init');
});

test('the panel opens from the palette, and takes the Agent panel’s place', async ({ page }) => {
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await page.getByRole('button', { name: 'Agent panel' }).click();
  await palette(page, 'git panel', 'Git panel');
  await expect(panel(page)).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Agent panel' })).toHaveCount(0);
});
