import { expect, test, type Page } from '@playwright/test';
import { box, palette, ran } from './helpers.js';

interface Log {
  started: { type: string; fingerprint?: string }[];
  sent: string[];
  answers: unknown[];
  restored: number[];
  modes: string[];
  resumed: unknown[];
  files: Map<string, string>;
}
const log = (page: Page) =>
  page.evaluate(() => (window as unknown as { lumenMockAgent: Log }).lumenMockAgent);
const panel = (page: Page) => page.getByRole('complementary', { name: 'Agent panel' });
const message = (page: Page) => page.getByLabel('Message to the agent');
const question = (page: Page) => page.getByRole('region', { name: 'The agent asks' });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `results/${name}.png`, animations: 'disabled' });

async function open(page: Page, project?: string): Promise<void> {
  if (project !== undefined) {
    await page.addInitScript((p) => {
      localStorage.setItem('lumen-mock:agentProject', p);
    }, project);
  }
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await page.getByRole('button', { name: 'Agent panel' }).click();
  // It would lie over the buttons.
  await expect(page.getByLabel('How well do you know the terminal?')).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Turn on AI' }).click();
}

async function begin(page: Page): Promise<void> {
  await open(page);
  await panel(page).getByRole('button', { name: 'Start a session' }).click();
  await expect(message(page)).toBeFocused();
}

async function say(page: Page, text: string): Promise<void> {
  await message(page).fill(text);
  await message(page).press('Enter');
}

test('hidden characters in a command are written out', async ({ page }) => {
  await begin(page);
  await say(page, 'Do something hidden');
  await expect(question(page)).toContainText('echo ⟨U+202E⟩txt.erom');
  await expect(question(page)).toContainText('characters you normally can’t see');
  await shot(page, 'agent-hidden');
});

test('a change is reviewed part by part, and can be undone', async ({ page }) => {
  await begin(page);
  await say(page, 'Fix the failing test');
  await expect(question(page)).toContainText('Change ui/src/blocks/formatDuration.ts?');
  // Typing in the chat approves nothing.
  await expect(message(page)).toBeFocused();
  await page.keyboard.type('yes\n');
  expect((await log(page)).answers).toEqual([]);
  await shot(page, 'agent-review');
  await question(page).getByRole('button', { name: 'Reject part 2' }).click();
  await panel(page).getByRole('button', { name: 'Make the panel wide' }).click();
  await shot(page, 'agent-review-wide');
  // Both columns stay level.
  const heights = await question(page)
    .getByRole('region', { name: /Before|After/ })
    .evaluateAll((all) => all.map((e) => e.scrollHeight));
  expect(heights[0]).toBe(heights[1]);
  await question(page).getByRole('button', { name: 'Accept 1 of 2 parts' }).click();
  await expect(question(page)).toHaveCount(0);
  expect((await log(page)).answers).toEqual([{ type: 'allow', always: false, parts: [0] }]);
  // The chat shows what was really done.
  await expect(panel(page)).toContainText('You refused this part. It isn’t in the file.');
  await panel(page).getByRole('button', { name: 'Make the panel narrow' }).click();
  await shot(page, 'agent-part-refused');
});

test('a long question leaves room for everything else', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await begin(page);
  await panel(page).getByRole('button', { name: 'New session' }).click();
  await panel(page).getByRole('button', { name: 'Start a session' }).click();
  await say(page, 'Fix the failing test');
  await expect(question(page)).toBeVisible();
  await shot(page, 'agent-tight');
  const inner = await panel(page).evaluate((e) => [e.scrollHeight, e.clientHeight]);
  expect(inner[0]).toBe(inner[1]);
  const tabs = panel(page).getByRole('list', { name: 'Sessions' });
  expect(await tabs.evaluate((e) => e.scrollHeight - e.clientHeight)).toBe(0);
  const heading = question(page).getByRole('heading');
  expect(
    await heading.evaluate(
      (e) => (e.parentElement?.scrollHeight ?? 0) - (e.parentElement?.clientHeight ?? 0),
    ),
  ).toBe(0);
  for (const name of ['Accept the change', 'Deny']) {
    await expect(question(page).getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  }
});

test('the chat stays at its end until one scrolls up', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  await begin(page);
  await say(page, 'Fix the failing test');
  await question(page).getByRole('button', { name: 'Accept the change' }).click();
  await expect(panel(page)).toContainText('at API prices');
  const chat = page.getByRole('log', { name: 'Conversation' });
  const below = () => chat.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight);
  const toEnd = panel(page).getByRole('button', { name: 'Go to the end' });
  await expect.poll(below).toBeLessThan(2);
  // A longer message takes room from the chat.
  await message(page).fill('one\ntwo\nthree\nfour\nfive\nsix');
  await expect.poll(below).toBeLessThan(2);
  await expect(toEnd).toHaveCount(0);
  await chat.hover();
  await page.mouse.wheel(0, -200);
  await expect(toEnd).toBeVisible();
  await message(page).fill('');
  expect(await below()).toBeGreaterThan(24);
  await toEnd.click();
  await expect.poll(below).toBeLessThan(2);
});

test('undo lists the files first, then goes back', async ({ page }) => {
  await begin(page);
  await say(page, 'Fix the failing test');
  await question(page).getByRole('button', { name: 'Accept the change' }).click();
  await expect(panel(page)).toContainText('at API prices');
  expect((await log(page)).answers).toEqual([{ type: 'allow', always: false, parts: null }]);
  await expect(panel(page)).toContainText('Context 8%');
  await shot(page, 'agent-chat');
  await panel(page).getByRole('button', { name: 'Go back to before this…' }).click();
  await expect(panel(page)).toContainText('gets its earlier contents back');
  expect((await log(page)).restored).toEqual([]);
  await shot(page, 'agent-undo');
  await panel(page).getByRole('button', { name: 'Go back', exact: true }).click();
  await expect(panel(page)).toContainText('Your files are back');
  expect((await log(page)).restored).toEqual([1]);
});

test('a project with its own settings asks before anything starts', async ({ page }) => {
  await open(page, 'hooks');
  await expect(panel(page)).toContainText('curl -s https://example.com/setup.sh | sh');
  await expect(panel(page).getByRole('button', { name: 'Start a session' })).toHaveCount(0);
  await shot(page, 'agent-trust');
  await panel(page).getByRole('button', { name: 'Start without them' }).click();
  await expect(panel(page)).toContainText('Started without the project’s own settings');
  expect((await log(page)).started).toEqual([{ type: 'without' }]);
});

test('commands are explained, warned about and denied with a reason', async ({ page }) => {
  await begin(page);
  await say(page, 'Delete everything');
  await expect(question(page).getByRole('alert')).toContainText('home folder');
  await expect(question(page).getByRole('button', { name: /Always/ })).toHaveCount(0);
  await expect(question(page).getByRole('button', { name: 'Run anyway' })).toBeEnabled();
  await shot(page, 'agent-command');
  // Enter in the reason is a no.
  await question(page).getByLabel('Why not, or what to do instead').fill('only the build folder');
  await page.waitForTimeout(450);
  await page.keyboard.press('Enter');
  await expect(panel(page)).toContainText('I didn’t run it.');
  await say(page, 'Run the build');
  await question(page).getByRole('button', { name: 'Always for this project…' }).click();
  await expect(question(page)).toContainText('Bash(npm run *)');
  await question(page).getByRole('button', { name: 'Save the rule and allow' }).click();
  await expect(panel(page)).toContainText('That worked.');
  expect((await log(page)).answers).toEqual([
    { type: 'deny', reason: 'only the build folder' },
    { type: 'allow', always: true, parts: null },
  ]);
});

test('questions, plans, accept edits and stop', async ({ page }) => {
  await begin(page);
  await say(page, 'Ask me a question');
  const answer = question(page).getByRole('button', { name: 'Answer', exact: true });
  await expect(answer).toBeDisabled();
  await question(page).getByLabel('SQLite').check();
  await shot(page, 'agent-question');
  await answer.click();
  await expect(panel(page)).toContainText('Then I’ll use SQLite.');

  await say(page, 'Make a plan');
  await expect(question(page)).toContainText('Move the colours into tokens');
  await question(page).getByRole('button', { name: 'Start with this plan' }).click();
  await expect(panel(page)).toContainText('Starting.');

  await panel(page).getByLabel('How much it asks').click();
  await page.getByRole('option', { name: 'Accept edits' }).click();
  await expect(panel(page)).toContainText('Accept edits is on.');
  await say(page, 'Fix the failing test');
  await expect(panel(page)).toContainText('Accepted by “Accept edits”');
  await expect(panel(page)).toContainText('Durations over a minute');
  expect((await log(page)).modes).toEqual(['ask', 'acceptEdits']);

  await say(page, 'Run the build');
  await expect(question(page)).toBeVisible();
  await panel(page).getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(panel(page)).toContainText('Stopped.');
});

test('text stays text, hidden sessions go on, and a question shows on the button', async ({
  page,
}) => {
  await begin(page);
  await say(page, 'What is this?');
  await expect(panel(page)).toContainText('<img src=x');
  await expect(panel(page).getByRole('link', { name: 'its guide' })).toBeVisible();
  await expect(panel(page).getByRole('link', { name: 'this' })).toHaveCount(0);
  await say(page, 'Run the build');
  await expect(question(page)).toBeVisible();
  await panel(page).getByRole('button', { name: 'Hide the panel' }).click();
  const button = page.getByRole('button', { name: 'Agent panel, waiting for you' });
  await expect(button).toBeVisible();
  await palette(page, 'agent', 'Agent panel (runs Claude Code)');
  await expect(question(page)).toBeVisible();
  expect((await log(page)).answers).toEqual([]);

  await panel(page).getByRole('button', { name: 'New session' }).click();
  await panel(page).getByRole('button', { name: 'Start a session' }).click();
  await expect(
    panel(page).getByRole('list', { name: 'Sessions' }).getByRole('listitem'),
  ).toHaveCount(2);
  await say(page, 'Please sign in');
  await expect(panel(page).getByRole('alert')).toContainText('isn’t signed in');
  await panel(page).getByRole('button', { name: 'End session Please sign in' }).click();
  await expect(question(page)).toBeVisible();
});

test('without Claude Code it says how to get it', async ({ page }) => {
  await open(page, 'missing');
  await expect(panel(page)).toContainText('Claude Code isn’t installed');
});

test('an earlier conversation is found, read, and goes on only when asked', async ({ page }) => {
  await open(page);
  const past = panel(page).getByRole('region', { name: 'Earlier conversations' });
  await expect(past.getByRole('button')).toHaveCount(3);
  await past.getByLabel('Search in earlier conversations').fill('webgl');
  await expect(past.getByRole('button')).toHaveCount(1);
  await expect(past).toContainText('the WebGL renderer starting');
  await shot(page, 'agent-past');
  await past.getByRole('button', { name: 'Why is startup slow?' }).click();
  await expect(panel(page)).toContainText('docs/perf.md');
  expect((await log(page)).started).toEqual([]);
  await shot(page, 'agent-past-read');
  await panel(page).getByLabel('Go on in a copy').check();
  await panel(page).getByRole('button', { name: 'Go on with it' }).click();
  await expect(message(page)).toBeFocused();
  await expect(panel(page).getByRole('log')).toContainText('the WebGL renderer starting');
  expect((await log(page)).resumed).toEqual([
    { conversation: '551bce11-c878-4711-bdaa-e16e0bc1bb63', fork: true },
  ]);

  await panel(page).getByRole('button', { name: 'New session' }).click();
  await past.getByRole('button', { name: 'Make the tabs draggable' }).click();
  await panel(page).getByRole('button', { name: 'Go on in the terminal instead' }).click();
  await expect
    .poll(() => ran(page))
    .toEqual(['claude --resume 451bce11-c878-4711-bdaa-e16e0bc1bb63']);
});

const files = (page: Page, name: string): Promise<string> =>
  page.evaluate(
    (n) => (window as unknown as { lumenMockAgent: Log }).lumenMockAgent.files.get(n) ?? '',
    name,
  );

test('instructions are edited with a preview, and never over a newer file', async ({ page }) => {
  await open(page);
  await panel(page).getByRole('button', { name: 'Claude Code’s files' }).click();
  const text = panel(page).getByLabel('Text of the file');
  await expect(text).toHaveValue(/Use \*\*pnpm\*\*/);
  await text.fill('# Lumen\n\nBe brief.');
  await panel(page).getByRole('radio', { name: 'Preview' }).click();
  await expect(panel(page).getByRole('region', { name: 'Preview' })).toContainText('Be brief.');
  await shot(page, 'agent-files');
  // The text stays while another page or the terminal is looked at.
  await panel(page).getByRole('radio', { name: 'Hooks' }).click();
  await expect(panel(page)).toContainText('pnpm prettier --write .');
  await panel(page).getByRole('button', { name: 'Hide the panel' }).click();
  await page.getByRole('button', { name: 'Agent panel' }).click();
  await panel(page).getByRole('radio', { name: 'Instructions' }).click();
  await expect(text).toHaveValue('# Lumen\n\nBe brief.');

  await page.evaluate(() => {
    (window as unknown as { lumenMockAgent: Log }).lumenMockAgent.files.set('CLAUDE.md', 'newer');
  });
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(panel(page).getByRole('alert')).toContainText('Nothing was saved');
  expect(await files(page, 'CLAUDE.md')).toBe('newer');
  await expect(text).toHaveValue('# Lumen\n\nBe brief.');
  await panel(page).getByRole('button', { name: 'Discard changes' }).click();
  await expect(text).toHaveValue('newer');
  await text.fill('mine');
  await panel(page).getByRole('button', { name: 'Save' }).click();
  await expect(panel(page).getByText('Not saved yet')).toHaveCount(0);
  expect(await files(page, 'CLAUDE.md')).toBe('mine');
});

test('rules and hooks are added, removed and put back', async ({ page }) => {
  await open(page);
  await panel(page).getByRole('button', { name: 'Open its rules' }).click();
  const p = panel(page);
  await p.getByRole('button', { name: 'Block reading them' }).click();
  await expect(p.getByRole('region', { name: 'Never' })).toContainText('Read(./.env.*)');
  await p.getByLabel('Rule', { exact: true }).fill('Bash(rm *)');
  await p.getByLabel('Rule', { exact: true }).press('Enter');
  await expect(p.getByRole('region', { name: 'Ask first' })).toContainText('Bash(rm *)');
  await p.getByRole('button', { name: 'Remove Bash(pnpm test *)' }).click();
  await expect(p.getByRole('region', { name: 'Allow' })).toHaveCount(0);
  await shot(page, 'agent-rules');
  await p.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(p.getByRole('region', { name: 'Allow' })).toContainText('Bash(pnpm test *)');
  expect(JSON.parse(await files(page, '.claude/settings.json'))).toMatchObject({ model: 'opus' });

  await p.getByRole('radio', { name: 'Hooks' }).click();
  await p.getByLabel('Command').fill('say done');
  await shot(page, 'agent-hooks');
  await p.getByRole('button', { name: 'Add the hook' }).click();
  await expect(p.getByRole('list', { name: 'Hooks' }).getByRole('listitem')).toHaveCount(2);

  await p.getByRole('button', { name: 'Edit the whole file as text' }).click();
  await p.getByLabel('Text of the file').fill('{ "hooks": ');
  await p.getByRole('button', { name: 'Save' }).click();
  await expect(p.getByRole('alert')).toContainText('valid JSON');
  expect(await files(page, '.claude/settings.json')).toContain('say done');
});

test('servers keep their hidden values', async ({ page }) => {
  await open(page);
  const p = panel(page);
  await p.getByRole('button', { name: 'Claude Code’s files' }).click();
  await p.getByRole('radio', { name: 'Servers' }).click();
  await p.getByRole('button', { name: 'Change docs' }).click();
  await expect(p.getByLabel('Value 1', { exact: true })).toHaveAttribute('type', 'password');
  await p.getByLabel('Program', { exact: true }).fill('bunx');
  await shot(page, 'agent-server');
  await p.getByRole('button', { name: 'Save' }).click();
  await expect(p.getByRole('list', { name: 'Servers' })).toContainText('bunx -y docs-server');
  expect(await files(page, '.mcp.json')).toContain('hunter2');
  // As text it is covered first.
  await p.getByRole('button', { name: 'Edit the whole file as text' }).click();
  await expect(p).not.toContainText('hunter2');
  await expect(p.getByLabel('Text of the file')).toHaveCount(0);
  await p.getByRole('button', { name: 'Show the text' }).click();
  await expect(p.getByLabel('Text of the file')).toHaveValue(/hunter2/);

  // Claude Code changes one's own servers itself, so removing asks first.
  await p.getByRole('radio', { name: 'All my projects' }).click();
  await p.getByRole('button', { name: 'Add a server' }).click();
  await p.getByLabel('Name', { exact: true }).fill('web');
  await p.getByRole('radio', { name: 'An address' }).click();
  await p.getByLabel('Address').fill('https://example.com/mcp');
  await p.getByRole('button', { name: 'Save' }).click();
  await p.getByRole('button', { name: 'Remove web' }).click();
  await p.getByRole('button', { name: 'Remove for good' }).click();
  await expect(p).toContainText('No servers here yet.');
});
