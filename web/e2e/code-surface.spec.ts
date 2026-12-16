import { expect, test, type Page } from '@playwright/test';
import { composerInput, conversationLog, send, showWorkbench } from './real-stack';

const endpoint = `http://127.0.0.1:${process.env['CLIO_FIXTURE_PORT'] ?? '18799'}`;

async function connect(page: Page) {
  expect((await page.request.post(`${endpoint}/__test/reset`)).ok()).toBe(true);
  await page.addInitScript((value) => {
    localStorage.setItem('clio.recent-connections', JSON.stringify([value]));
  }, endpoint);
}

async function openThread(page: Page, sid: string) {
  await connect(page);
  await page.goto(`/code/${sid}`);
  await expect(composerInput(page)).toBeVisible();
  return conversationLog(page);
}

/** The Changes tab in the shared workbench, opened the way a user opens it. */
async function openChanges(page: Page) {
  const toolbar = await showWorkbench(page);
  const tab = toolbar.getByRole('button', { name: 'Changes', exact: true });
  await expect(tab).toBeVisible();
  // Pressing the lit tab collapses the panel, so pick Changes only when another tab is lit.
  if ((await tab.getAttribute('aria-pressed')) !== 'true') await tab.click();
  const inspector = page.getByRole('region', { name: 'Changes' });
  await expect(inspector).toBeVisible();
  return inspector;
}

test('Agent returns to the conversation or draft after opening Code threads', async ({ page }) => {
  await connect(page);
  const workspace = '/workspaces/ws_flat_ndp';
  const conversation = `${workspace}/sessions/sess_flat_ndp`;
  const modes = page.getByRole('tablist', { name: 'Surface mode' });
  const agent = modes.getByRole('tab', { name: 'Agent' });
  const code = modes.getByRole('tab', { name: 'Code' });
  await page.goto(conversation);
  await expect(conversationLog(page)).toBeVisible();

  // A workspace link to a Code result redirects, but is not an Agent conversation.
  await page.goto(`${workspace}/sessions/sess_code_review`);
  await expect(page).toHaveURL('/code/sess_code_review');
  await agent.click();
  await expect(page).toHaveURL(conversation);
  await expect(conversationLog(page)).toBeVisible();

  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await expect(page).toHaveURL(`${workspace}/new`);
  await code.click();
  await expect(page).toHaveURL('/code/sess_code_review');
  await page.getByRole('button', { name: 'Fix add', exact: true }).click();
  await expect(page).toHaveURL('/code/sess_code_live');
  await agent.click();
  await expect(page).toHaveURL(`${workspace}/new`);
  await expect(composerInput(page)).toBeVisible();
});

test('the review thread answers its approval in the dock and gates git on the turn', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = await openThread(page, 'sess_code_review');
  await expect(log.locator('[data-turn-activity^="tool:"]').first()).toBeVisible();
  // Settled turns fold their activity into the shared counted run summary; expanding shows their calls.
  await log.locator('[data-run-summary]').first().click();
  await expect(log).toContainText('normalise.py');
  await expect(log).not.toContainText('"toolCallId"');
  await expect(log).not.toContainText('"rawInput"');

  // The approval waits in the shared dock under the thread, not in the transcript.
  await expect(log.getByRole('button', { name: 'Approve once' })).toHaveCount(0);
  const approve = page.getByRole('button', { name: 'Approve once' });
  await approve.click();
  await expect(approve).toHaveCount(0);
  await expect(log).not.toContainText('waiting for you');
  await expect(page.getByText('Some responses could not be read')).toHaveCount(0);

  const inspector = await openChanges(page);
  const act = (name: string) => inspector.getByRole('button', { name, exact: true });
  await expect(act('Commit')).toBeDisabled();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(act('Commit')).toBeEnabled();

  const rows = inspector.getByRole('button', { name: /^Revert (?!all$)/ });
  const before = await rows.count();
  await rows.last().click();
  await expect(rows).toHaveCount(before - 1);
  await act('Revert all').click();
  await expect(act('Discard changes')).toBeVisible();
  await act('Cancel').click();

  await act('Commit').click();
  await inspector.getByLabel('Commit message').fill('feat: rework the normaliser');
  await act('Confirm commit').click();
  await expect(inspector.getByRole('status')).toContainText('Committed');
  await expect(inspector).toContainText('All committed');
  await act('Land to repo').click();
  await expect(inspector.locator('[data-code-git-error="conflicts"]')).toContainText(
    'src/pipeline/normalise.py',
  );
  await act('Push').click();
  await expect(inspector.locator('[data-code-git-error="unknown_remote"]')).toContainText('origin');
});

test('a live turn asks in the dock, edits after approval and lands cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = await openThread(page, 'sess_code_live');
  await send(page, 'Fix the add function in calc.py');
  const approve = page.getByRole('button', { name: 'Approve once' });
  await approve.click();
  await expect(approve).toHaveCount(0);
  const runRow = log
    .locator('[data-turn-activity^="tool:"]')
    .filter({ hasText: 'pytest -q' })
    .first();
  await expect(runRow).toBeVisible();
  await runRow.getByRole('button').first().click();
  await expect(log).toContainText('3 passed');
  await expect(
    log.locator('[data-turn-activity^="tool:"]').filter({ hasText: 'calc.py' }).first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  const inspector = await openChanges(page);
  await expect(inspector).toContainText('calc.py');
  await inspector.getByRole('button', { name: 'Commit', exact: true }).click();
  await inspector.getByLabel('Commit message').fill('fix: add adds');
  await inspector.getByRole('button', { name: 'Confirm commit' }).click();
  await inspector.getByRole('button', { name: 'Land to repo' }).click();
  await expect(page.getByText('Landed 1 commit on the base branch.')).toBeVisible();
});

test('the next turn reads the approval mode, takes a steer and stops on request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = await openThread(page, 'sess_code_live');
  await page.getByRole('button', { name: /^Permission policy/ }).click();
  await page.getByRole('menuitemradio', { name: 'Workspace edits' }).click();
  const prompt = composerInput(page);
  await prompt.fill('Fix the add function in @calc');
  await page.getByRole('option', { name: /calc\.py/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(log).toContainText('approval auto-edits');
  await expect(log).toContainText('@calc.py');
  await expect(log.getByRole('button', { name: 'Approve once' })).toHaveCount(0);

  await prompt.fill('Keep the docstring');
  await prompt.press('Control+Enter');
  await expect(log).toContainText('Keep the docstring');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(prompt).toBeVisible();
});

test('the terminal runs the thread shell and copies selected output', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openThread(page, 'sess_code_review');
  const toolbar = await showWorkbench(page);
  await toolbar.getByRole('button', { name: 'Terminal', exact: true }).click();
  const pane = page.getByRole('region', { name: 'Terminal' });
  await expect(pane).toHaveAttribute('data-session-terminal', 'ready');
  // Typing goes to the shell straight away, with no click into it first.
  await page.keyboard.type('git status --short\r');
  await expect(pane.locator('.xterm-rows')).toContainText('normalise.py');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const firstLine = pane.locator('.xterm-rows > div').first();
  await firstLine.dblclick({ position: { x: 12, y: 6 }, force: true });
  await page.keyboard.press('Control+Shift+C');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Fixture');
});

test('deleting a thread with unlanded work asks before discarding it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openThread(page, 'sess_code_review');
  const row = page.locator('li').filter({ hasText: 'clio/code-review' });
  await row.getByRole('button', { name: 'Delete code thread' }).click();
  const confirm = row.getByRole('group', { name: 'Delete code thread' });
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(confirm.locator('[data-code-git-error="session_active"]')).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(composerInput(page)).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(confirm).toHaveAttribute('data-code-thread-delete', 'unlanded');
  await expect(confirm).toContainText('notes/scratch.txt');
  await confirm.getByRole('button', { name: 'Discard and delete' }).click();
  await expect(row).toHaveCount(0);
});

test('phone width keeps the thread and its controls reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const log = await openThread(page, 'sess_code_review');
  await expect(log.locator('[data-turn-activity^="tool:"]').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show the left bar' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Permission policy/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve once' })).toBeVisible();
  await openChanges(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
