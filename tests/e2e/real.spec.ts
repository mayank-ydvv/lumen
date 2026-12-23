import { expect, test, type Page } from '@playwright/test';
import course from '../../ui/src/dev/course.json' with { type: 'json' };
import { check } from './axe.js';
import { look } from './playwright.config.js';

/** The lesson that is for real: from the terminal to the Agent panel and back. */
const settings = { skill: 'beginner', ai: false, reduceMotion: true };
test.use({ storageState: look('notebook', 'notebook', settings) });

const drawer = (page: Page) => page.getByRole('complementary', { name: 'Lessons' });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Agent panel' });
const step = (page: Page, title: string) =>
  page
    .getByRole('region')
    .filter({ has: page.getByRole('heading', { name: title }) })
    .last();
const press = (page: Page, title: string, name: string) =>
  step(page, title).getByRole('button', { name, exact: true }).click();
const lines = (course.lessons.find((l) => l.id === 'real')?.steps ?? []).flatMap((s) =>
  'line' in s.todo && typeof s.todo.line === 'string' ? [s.todo.line] : [],
);

async function start(page: Page, there: string[] = []): Promise<void> {
  await page.addInitScript((lines) => {
    Object.assign(window, { lumenMockThere: lines });
  }, there);
  await page.goto('/');
  await expect(page.getByTestId('input-box').locator('.cm-content')).toBeFocused();
  await page.getByRole('button', { name: 'Lessons', exact: true }).click();
  await drawer(page)
    .getByRole('button', { name: /The real thing/ })
    .click();
  await press(page, 'Only if you want to', 'Next');
}

/** Has Lumen type the line, and presses Enter. */
async function run(page: Page, title: string): Promise<void> {
  const box = page.getByTestId('input-box').locator('.cm-content').last();
  await expect(step(page, title)).toBeVisible();
  // The prompt is back, and with it the keyboard.
  await expect(box).toBeFocused();
  await press(page, title, 'Type it for me');
  await expect(box).toBeFocused();
  await expect(box).not.toHaveText('');
  await page.keyboard.press('Enter');
}

test('everything for the first time', async ({ page }) => {
  await start(page);
  await expect(step(page, 'Get Claude Code')).toContainText('https://claude.ai/install.sh | bash');
  await check(page, 'a command to install');
  await run(page, 'Get Claude Code');
  await expect(page.getByText('This runs a script from the internet')).toBeVisible();
  await page.getByRole('button', { name: 'Run anyway' }).click();

  await run(page, 'Tell the terminal where it is');
  await run(page, 'Sign in');
  await run(page, 'A folder that stays');
  await run(page, 'Go into it');

  // The step moves to the panel it is about.
  await expect(drawer(page)).toHaveCount(0);
  await expect(panel(page)).toContainText('For real. What you write here goes to Claude.');
  await expect(step(page, 'Switch it on')).toBeVisible();
  await check(page, 'a real step in the Agent panel');
  await panel(page).getByRole('button', { name: 'Turn on AI' }).click();
  await expect(step(page, 'Start')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Start a session' }).click();
  await press(page, 'Ask for your page', 'Write it for me');
  const message = panel(page).getByLabel('Message to the agent');
  await expect(message).toHaveValue(/Bruno/);
  await message.fill('Please change my page');
  await message.press('Enter');
  await expect(step(page, 'Look, then decide')).toBeVisible();
  await panel(page)
    .getByRole('button', { name: /^(Create it|Accept the change)$/ })
    .click();
  await press(page, 'Look at it', 'Open the page');
  await press(page, 'Make it yours', 'Next');

  await expect(panel(page)).toHaveCount(0);
  await expect(drawer(page)).toBeVisible();
  await press(page, 'Without the panel', 'Next');
  await press(page, 'You can do this', 'Next');
  await expect(drawer(page)).toContainText('You finished this lesson');
});

test('skips what is there already, and says what isn’t', async ({ page }) => {
  await start(page, ['install.sh', '.local/bin', 'auth login']);
  // Installed and signed in, so the next thing to do is the folder.
  const folder = step(page, 'A folder that stays');
  await expect(folder).toBeVisible();
  const box = page.getByTestId('input-box').locator('.cm-content').last();
  await box.click();
  await page.keyboard.type('mkdir something');
  await page.keyboard.press('Enter');
  await expect(folder.getByRole('status')).toContainText('Not yet. There is no folder');
  // Lumen can be wrong; the learner decides.
  await press(page, 'A folder that stays', 'Go on anyway');
  await expect(step(page, 'Go into it')).toBeVisible();
  await press(page, 'Go into it', 'Check');
  await expect(step(page, 'Go into it').getByRole('status')).toContainText("isn't in");
});

test('goes on another day, where a new tab can', async ({ page }) => {
  await start(page, lines);
  await expect(step(page, 'Switch it on')).toBeVisible();
  await panel(page).getByRole('button', { name: 'All lessons' }).click();
  await expect(panel(page)).toHaveCount(0);
  const card = drawer(page).getByRole('button', { name: /The real thing/ });
  await expect(card).toContainText('Going on now');
  await card.click();
  await expect(step(page, 'Switch it on')).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
});
