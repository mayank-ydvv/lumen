import { expect, test, type Locator, type Page } from '@playwright/test';
import course from '../../ui/src/dev/course.json' with { type: 'json' };
import { check } from './axe.js';
import { look } from './playwright.config.js';

/** The lessons in the Agent panel, with the events that the core's own test wrote down. */
const settings = { skill: 'beginner', ai: false, reduceMotion: true };
test.use({ storageState: look('notebook', 'notebook', settings) });

const panel = (page: Page) => page.getByRole('complementary', { name: 'Agent panel' });
const drawer = (page: Page) => page.getByRole('complementary', { name: 'Lessons' });
const region = (page: Page, i: number) =>
  panel(page).getByRole('region', { name: `Step ${String(i + 1)}` });
const lesson = (id: string) => {
  const found = course.lessons.find((l) => l.id === id);
  if (!found) throw new Error(`no lesson ${id}`);
  return found;
};

async function start(page: Page, id: string): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('input-box').locator('.cm-content')).toBeFocused();
  await page.getByRole('button', { name: 'Lessons', exact: true }).click();
  await drawer(page)
    .getByRole('button', { name: new RegExp(lesson(id).title) })
    .press('Enter');
}

/** Presses a button without the mouse. The step before must not have lost the keyboard. */
async function press(page: Page, button: Locator): Promise<void> {
  await expect(button).toBeEnabled();
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  await button.focus();
  await page.keyboard.press('Enter');
}

/** Does what a step asks for. */
async function solve(page: Page, id: string, i: number): Promise<void> {
  const { steps, goals, wrong } = lesson(id);
  const todo = steps[i]?.todo;
  const here = region(page, i);
  const button = (name: string | RegExp) => panel(page).getByRole('button', { name });
  switch (todo?.type) {
    case 'read':
      await press(page, here.getByRole('button', { name: 'Next' }));
      return;
    case 'open':
      await press(page, here.getByRole('button', { name: 'Open the page' }));
      return;
    case 'choose': {
      const good = (wrong[i] ?? []).indexOf(null);
      await press(page, here.getByRole('listitem').nth(good).getByRole('button').first());
      return;
    }
  }
  switch (goals[i]) {
    case 'write':
      await press(page, here.getByRole('button', { name: 'Write it for me' }));
      await expect(panel(page).getByLabel('Message to the agent')).toBeFocused();
      await expect(panel(page).getByLabel('Message to the agent')).not.toHaveValue('');
      await page.keyboard.press('Enter');
      return;
    case 'mode':
      await panel(page).getByLabel('How much it asks').focus();
      await page.keyboard.press('Enter');
      await page.getByRole('option', { name: 'Plan first' }).press('Enter');
      return;
    case 'accept':
      await press(page, button(/^(Create it|Accept the change|Start with this plan|Run once)$/));
      return;
    case 'refuse':
      await press(page, button('Deny'));
      return;
    case 'without':
      await press(page, button(/Reject/).nth(1));
      await press(page, button('Accept 2 of 3 parts'));
      return;
    case 'answer':
      await panel(page).getByRole('radio').first().focus();
      await page.keyboard.press('Space');
      await press(page, panel(page).getByRole('button', { name: 'Answer', exact: true }));
      return;
    case 'undo':
      await press(page, button('Undo points'));
      await press(page, button('Go back to here…').first());
      await press(page, button('Go back').last());
      return;
    case 'stop':
      await press(page, button('Stop'));
      return;
    default:
      throw new Error(`step ${String(i)} of ${id} can’t be done`);
  }
}

for (const id of ['page', 'change', 'trouble', 'charge']) {
  test(`“${lesson(id).title}” from start to end with the keyboard`, async ({ page }) => {
    await start(page, id);
    await expect(panel(page)).toContainText('The answers are prepared, and nothing is sent.');
    await expect(drawer(page)).toHaveCount(0);
    for (const [i, step] of lesson(id).steps.entries()) {
      await expect(region(page, i).getByRole('heading')).toHaveText(step.title);
      await solve(page, id, i);
    }
    await expect(panel(page)).toContainText('You finished this lesson');
    await panel(page).getByRole('button', { name: 'More lessons' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(
      drawer(page).getByRole('button', { name: new RegExp(lesson(id).title) }),
    ).toContainText('Done');
  });
}

test('the other answer is explained, and asked again', async ({ page }) => {
  await start(page, 'page');
  const at = lesson('page').goals.findIndex((g) => g === 'accept');
  for (let i = 0; i < at; i++) await solve(page, 'page', i);
  await panel(page).getByRole('button', { name: 'Deny' }).click();
  await expect(region(page, at)).toContainText('You said no, and so nothing was created.');
  await solve(page, 'page', at);
  await expect(region(page, at + 1)).toBeVisible();
});

test('warns about the dangerous command, without a terminal to go by', async ({ page }) => {
  await start(page, 'charge');
  const at = lesson('charge').goals.findIndex((g) => g === 'refuse');
  for (let i = 0; i < at; i++) await solve(page, 'charge', i);
  await expect(panel(page).getByRole('button', { name: 'Run anyway' })).toBeVisible();
  await check(page, 'a dangerous command');
});

test('goes on in the middle, and has nothing of a real session', async ({ page }) => {
  await start(page, 'change');
  for (let i = 0; i < 4; i++) await solve(page, 'change', i);
  await expect(region(page, 4)).toBeVisible();
  await expect(panel(page).getByLabel('Model')).toHaveCount(0);
  await expect(panel(page).getByRole('button', { name: /New session|files/ })).toHaveCount(0);
  await check(page, 'after a review by part');
  await panel(page).getByRole('button', { name: 'All lessons' }).click();
  const card = drawer(page).getByRole('button', { name: /Change it, or say no/ });
  await expect(card).toContainText('Going on now');
  await card.click();
  await expect(region(page, 4)).toBeVisible();
  await expect(panel(page).getByRole('log')).toContainText('I left the name as it was.');
  await panel(page).getByRole('button', { name: 'Start over' }).click();
  await expect(region(page, 0)).toBeVisible();
});
