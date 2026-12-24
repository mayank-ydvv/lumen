import { expect, test, type Page } from '@playwright/test';
import { check } from './axe.js';
import { box, palette, ran } from './helpers.js';

const dialog = (page: Page) => page.getByTestId('danger-dialog');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(box(page)).toBeFocused();
});

test('a dangerous command waits for a yes, in the box and at the shell’s own prompt', async ({
  page,
}) => {
  // The box: Cancel has the focus and keeps the text.
  await page.keyboard.type('rm -rf ~');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toContainText('This deletes your home folder');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.screenshot({ path: 'results/danger.png', animations: 'disabled' });
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(box(page)).toHaveText('rm -rf ~');
  await expect(box(page)).toBeFocused();
  expect(await ran(page)).toEqual([]);

  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Run anyway' }).click();
  await expect.poll(() => ran(page)).toEqual(['rm -rf ~']);

  // The shell's own prompt.
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('git reset');
  await palette(page, 'edit in the shell', 'Edit in the shell');
  await expect(page.getByLabel('Terminal input')).toBeFocused();
  await page.keyboard.type(' --hard');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toContainText('uncommitted changes');
  await page.keyboard.press('Escape');
  await page.keyboard.type(' HEAD');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Run anyway' }).click();
  await expect.poll(() => ran(page)).toEqual(['rm -rf ~', 'git reset --hard HEAD']);
});

test('keys pressed right after Enter arrive in order', async ({ page }) => {
  await page.keyboard.type('echo one\recho two\recho three\r');
  await expect.poll(() => ran(page)).toEqual(['echo one', 'echo two', 'echo three']);
});

test('re-running and workflows ask too, and a rule can be switched off', async ({ page }) => {
  await palette(page, 'release', 'Run workflow: Release a version');
  await page.getByLabel('version').fill('git reset --hard');
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  const card = page.getByLabel('Workflow Release a version');
  await expect(card).toContainText('You stopped this step.');
  expect(await ran(page)).toEqual([]);
  await card.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Run anyway' }).click();
  await expect(card).toContainText('Done');
  await card.getByRole('button', { name: 'Dismiss' }).click();
  expect(await ran(page)).toHaveLength(2);

  await page.locator('.xterm-screen').hover({ position: { x: 200, y: 70 } });
  await page.getByRole('button', { name: 'Re-run' }).click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await ran(page)).toHaveLength(2);

  await palette(page, 'settings', 'Open settings');
  await page.getByRole('tab', { name: 'Learn' }).click();
  await page.getByRole('switch', { name: /uncommitted/ }).click();
  await page.screenshot({ path: 'results/settings-learn.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('git reset --hard');
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toHaveLength(3);
});

test('every part of a command is explained, on hover, in the card and in the context bar', async ({
  page,
}) => {
  // Asked once, without taking the keyboard.
  const tour = page.getByRole('region', { name: 'Welcome to Lumen' });
  await tour.getByRole('radio', { name: /new to this/ }).click();
  await tour.getByRole('button', { name: 'Skip the tour' }).click();
  await expect(tour).toHaveCount(0);
  await expect(box(page)).toBeFocused();

  // Beginner: the part at the cursor.
  await page.keyboard.type('git commit -m "first try"');
  const hint = page.getByTestId('part-hint');
  await expect(hint).toContainText('The text given to it.');
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
  await expect(hint).toContainText('-m, --message Use the given message');

  // The pointer.
  const area = await box(page).locator('.cm-line').boundingBox();
  if (!area) throw new Error('no line');
  await page.mouse.move(area.x + 50, area.y + 10);
  await expect(page.locator('.lumen-part')).toContainText('Commit files to the repository.');
  await page.screenshot({ path: 'results/hover.png', animations: 'disabled' });
  await page.mouse.move(600, 500);

  // The card, for what is typed; an example is typed, not run.
  await palette(page, 'explain', 'Explain this command');
  const card = page.getByRole('dialog', { name: 'What this command does' });
  await expect(card.getByLabel('Parts').getByRole('listitem')).toHaveCount(4);
  await card.getByLabel('Parts').getByText('-m, --message').hover();
  await expect(card.locator('mark')).toHaveText('-m');
  await page.screenshot({ path: 'results/explain.png', animations: 'disabled' });
  await card.getByRole('button', { name: /message read from a file/ }).click();
  await expect(card).toHaveCount(0);
  await expect(box(page)).toHaveText('git commit -F path/to/commit_message_file');
  await expect(box(page)).toBeFocused();
  expect(await ran(page)).toEqual([]);

  // A command that ran.
  await page.keyboard.press('Enter');
  await expect.poll(() => ran(page)).toHaveLength(1);
  await page.locator('.xterm-screen').hover({ position: { x: 200, y: 50 } });
  await page.getByRole('button', { name: 'Explain', exact: true }).click();
  await expect(card).toContainText('path/to/commit_message_file');
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeFocused();

  // Pro: nothing on hover.
  await palette(page, 'settings', 'Open settings');
  await page.getByRole('tab', { name: 'Learn' }).click();
  await page.getByRole('radio', { name: 'Pro' }).click();
  await page.keyboard.press('Escape');
  await expect(hint).toHaveCount(0);
  await page.keyboard.type('git commit');
  await box(page).locator('.cm-line').hover();
  await page.waitForTimeout(600);
  await expect(page.locator('.lumen-part')).toHaveCount(0);
});

test('the builder makes a command from a form and only inserts it', async ({ page }) => {
  await page.getByRole('button', { name: 'Skip' }).click();
  await palette(page, 'builder', 'Command builder…');
  const builder = page.getByRole('dialog', { name: 'Command builder' });
  // Typing starts only once the dialog has the keyboard.
  await expect(builder.getByRole('textbox')).toBeFocused();
  await page.keyboard.type('nosuch\n');
  await expect(builder.getByRole('alert')).toContainText('nosuch');
  await page.keyboard.type('git\n');
  await builder.getByRole('button', { name: /^commit/ }).click();

  const line = builder.getByLabel('Command', { exact: true });
  await expect(line).toHaveText('git commit');
  await builder.getByRole('checkbox', { name: /--all/ }).check();
  await builder.getByRole('checkbox', { name: /--message/ }).check();
  await expect(builder.getByRole('button', { name: 'Insert' })).toBeDisabled();
  await builder.getByLabel('Value for -m').fill('it works');
  await builder.getByLabel('Argument 1').fill('a.txt');
  await expect(builder.getByLabel('Argument 2')).toBeVisible();
  await expect(line).toHaveText('git commit -a -m it\\ works a.txt');
  await page.screenshot({ path: 'results/builder.png', animations: 'disabled' });
  await builder.getByRole('button', { name: 'Insert' }).click();
  await expect(builder).toHaveCount(0);
  await expect(box(page)).toHaveText('git commit -a -m it\\ works a.txt');
  expect(await ran(page)).toEqual([]);

  // It opens with what is typed.
  await palette(page, 'builder', 'Command builder…');
  await expect(builder.getByRole('checkbox', { name: /--all/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeFocused();
});

test('a lesson from start to finish, beside the terminal', async ({ page }) => {
  await page.getByRole('button', { name: 'Skip' }).click();
  await palette(page, 'lessons', 'Lessons');
  const drawer = page.getByRole('complementary', { name: 'Lessons' });
  await expect(drawer.getByRole('button', { name: /^Permissions/ })).toBeDisabled();
  // Only the course to go on with is unfolded, and the keyboard is at its next lesson.
  await expect(
    drawer.getByRole('button', { name: /Finding your way.*Next for you/ }),
  ).toBeFocused();
  const zero = drawer.getByRole('button', { name: /^Claude Code from zero/ });
  await expect(zero).toHaveAttribute('aria-expanded', 'false');
  await zero.press('Enter');
  await expect(drawer.getByRole('button', { name: /Files, folders/ })).toBeVisible();
  await zero.press('Enter');
  await expect(drawer.getByRole('button', { name: /Files, folders/ })).toBeHidden();
  await drawer.getByRole('button', { name: /Finding your way/ }).focus();
  await page.screenshot({ path: 'results/lessons.png', animations: 'disabled' });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab')).toHaveCount(2);
  // One box per tab; hidden tabs are hidden from the accessibility tree too.
  const input = page.getByRole('textbox', { name: 'Command input' });
  await expect(input).toBeFocused();

  // A wrong try, then the right one.
  await page.keyboard.type('echo hi\n');
  await expect(drawer.getByText('Not yet.')).toBeVisible();
  await drawer.getByRole('button', { name: 'Hint' }).click();
  await expect(drawer).toContainText('print working directory');
  await page.screenshot({ path: 'results/lesson.png', animations: 'disabled' });
  await drawer.getByRole('button', { name: 'Type it for me' }).click();
  await expect(input).toHaveText('pwd');
  await expect(input).toBeFocused();
  expect(await ran(page)).toEqual(['echo hi']);
  await page.keyboard.press('Enter');
  await expect(drawer.getByRole('region', { name: 'Step 2' })).toBeVisible();
  await expect(drawer.getByText('Not yet.')).toHaveCount(0);
  for (const command of ['ls', 'cd photos']) {
    await expect(input).toHaveText('');
    await page.keyboard.type(`${command}\n`);
  }
  await expect(drawer).toContainText('You finished this lesson');
  await drawer.getByRole('button', { name: 'More lessons' }).click();
  await expect(drawer).toContainText('30 XP');

  // Starting over takes a new tab and closes the old one.
  await drawer.getByRole('button', { name: /Finding your way/ }).click();
  await expect(page.getByRole('tab')).toHaveCount(3);
  await drawer.getByRole('button', { name: 'Start over' }).click();
  await expect(drawer.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('tab')).toHaveCount(3);
  await drawer.getByRole('button', { name: 'Close lessons' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(input).toBeFocused();
});

const ai = (page: Page) =>
  page.evaluate(() => (window as unknown as { lumenMockAi: Record<string, number[]> }).lumenMockAi);

test('a key of any company is recognised, checked there only, and used', async ({ page }) => {
  await page.getByRole('button', { name: 'Skip' }).click();
  await palette(page, 'ask ai for', 'Ask AI for a command');
  await page.keyboard.press('Enter');
  await page.getByRole('switch', { name: 'Let me ask an AI' }).click();
  const key = page.getByLabel('Paste your AI key');
  const save = page.getByRole('button', { name: 'Save and check' });
  const asked = async () => (await ai(page)).asked;
  await expect(save).toHaveCount(0);

  // Nobody can tell whose this is, so nobody gets it until the person says so.
  await key.fill('sk-0123456789abcdef');
  const whose = page.getByRole('combobox', { name: 'Whose key is it?' });
  await expect(whose).toBeVisible();
  await expect(save).toBeDisabled();
  await key.press('Enter');
  expect(await asked()).toEqual([]);
  await whose.click();
  await page.getByRole('option', { name: 'DeepSeek' }).click();
  await expect(save).toBeEnabled();
  await page.screenshot({ path: 'results/ai-key-unclear.png', animations: 'disabled' });

  // A whole line from an .env file.
  await key.fill('LLM_API_KEY=AQ.wrong-0123456789abcdef');
  await expect(page.getByText('This is a key for Google Gemini.')).toBeVisible();
  await expect(whose).toHaveCount(0);
  await save.click();
  await expect(page.getByRole('alert')).toContainText('wasn’t saved');
  await key.fill('LLM_API_KEY=AQ.good-0123456789abcdef');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await check(page, 'AI key');
  await page.screenshot({ path: 'results/ai-key.png', animations: 'disabled' });
  await key.press('Enter');
  await expect(page.getByText('It works. Google Gemini answers')).toBeVisible();
  await expect(key).toHaveValue('');
  expect(await asked()).toEqual(['google', 'google']);
  await expect(page.getByRole('combobox', { name: 'Who answers' })).toHaveText('Google Gemini');
  const model = page.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveText('gemini-3.5-flash-lite');
  await model.click();
  await page.getByRole('option', { name: 'gemini-helium' }).click();
  await page.screenshot({ path: 'results/ai-key-saved.png', animations: 'disabled' });

  await page.getByRole('button', { name: 'Close settings' }).click();
  await palette(page, 'ask ai for', 'Ask AI for a command');
  await page.getByLabel('What do you want to do?').fill('make a commit');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('gemini-helium at Google Gemini, over the internet.');
  await expect(dialog).toContainText('people may read it');
  await page.keyboard.press('Escape');

  // Without its key, nothing can be asked.
  await palette(page, 'open settings', 'Settings');
  await page.getByRole('tab', { name: 'AI' }).click();
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('button', { name: 'Get a key from Google Gemini' })).toBeVisible();
});

test('AI is off at first, shows every text before sending, and never runs a command', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Skip' }).click();
  await box(page).click();
  await page.keyboard.type('pyhton test.py\n');
  const card = page.getByRole('status', { name: 'Why the command failed' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Ask AI…' })).toHaveCount(0);

  await palette(page, 'ask ai for', 'Ask AI for a command');
  await expect(page.getByRole('dialog')).toContainText('AI help is off');
  await page.keyboard.press('Enter');
  await page.getByRole('switch', { name: 'Let me ask an AI' }).click();
  await page.getByLabel('Paste your AI key').fill('sk-ant-not-a-real-key');
  await expect(page.getByText('This is a key for Claude.')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'results/ai-settings.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Close settings' }).click();

  await palette(page, 'ask ai for', 'Ask AI for a command');
  await page.getByLabel('What do you want to do?').fill('commit, password=hunter2');
  await page.keyboard.press('Enter');
  const text = page.getByLabel('Text to send');
  await expect(text).toContainText('password=[removed]');
  await expect(page.getByRole('dialog')).toContainText('Claude Opus 5.6 at Anthropic');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeFocused();
  await page.screenshot({ path: 'results/ai-preview.png', animations: 'disabled' });
  expect((await ai(page)).sent).toHaveLength(0);

  // Cancel stops it, and the late answer doesn't show up.
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('What do you want to do?')).toBeVisible();
  expect((await ai(page)).cancelled).toHaveLength(1);

  await page.getByLabel('What do you want to do?').fill('make a commit');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('AI answer from Claude Opus 5.6');
  await expect(page.getByRole('list', { name: 'Parts' })).toBeVisible();
  await page.screenshot({ path: 'results/ai-answer.png', animations: 'disabled' });
  await page.getByRole('button', { name: 'Put it at the prompt' }).click();
  await expect(box(page)).toHaveText('git commit -m "first"');
  await expect(box(page)).toBeFocused();
  expect(await ran(page)).toEqual(['pyhton test.py']);

  // A dangerous answer carries the shield's warning.
  await palette(page, 'ask ai for', 'Ask AI for a command');
  await page.getByLabel('What do you want to do?').fill('delete everything');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await page.keyboard.press('Escape');

  // From the card of a failed command.
  await box(page).fill('');
  await page.keyboard.type('pyhton test.py\n');
  await card.getByRole('button', { name: 'Ask AI…' }).click();
  await expect(text).toContainText('pyhton test.py');
  await expect(text).toContainText('exit code 127');
  await page.getByRole('button', { name: 'Don’t send' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await ai(page)).sent).toHaveLength(3);
});
