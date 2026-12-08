import { expect, test } from '@playwright/test';
import { closeNotifications } from './workspace-setup';

const fixtureEndpoint = `http://127.0.0.1:${process.env['CLIO_FIXTURE_PORT'] ?? '18799'}`;
const workspaceUrl = '/workspaces/ws_flat_ndp/sessions/sess_flat_ndp';

test.beforeEach(async ({ page }) => {
  expect((await page.request.post(`${fixtureEndpoint}/__test/reset`)).ok()).toBe(true);
  await page.addInitScript((endpoint) => {
    localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
    if (!localStorage.getItem('theme')) localStorage.setItem('theme', 'light');
  }, fixtureEndpoint);
});

test('allows central child follow-ups while hiding user branching controls', async ({
  page,
}, testInfo) => {
  const response = await page.request.post(`${fixtureEndpoint}/__test/subagent-navigation`);
  const worker = await response.json();
  await page.goto(`/workspaces/ws_flat_ndp/sessions/${worker.id}`);
  const conversation = page.getByRole('log', { name: 'Conversation' });
  await expect(conversation.getByText('Baseline complete.', { exact: true })).toBeVisible();
  await closeNotifications(page);
  await conversation.getByText('Baseline complete.', { exact: true }).hover();
  await expect(
    page.getByRole('button', { name: 'Fork into a new conversation', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Return to parent conversation/ }).first(),
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^Ask / })).toHaveCount(0);
  await page.getByRole('button', { name: `Actions for ${worker.title}`, exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Fork into a new conversation' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Share read-only link' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('subagent-actions.png') });
  await page.keyboard.press('Escape');
  // The menu returns focus to its trigger only once its exit animation ends; Enter would reopen it.
  await expect(page.getByRole('menu', { name: `Actions for ${worker.title}` })).toHaveCount(0);

  const parentMessagesUrl = `${fixtureEndpoint}/v1/sessions/${worker.parent_session_id}/messages`;
  const parentBefore = (await (await page.request.get(parentMessagesUrl)).json()).messages;
  const followup = page.getByRole('textbox', { name: 'Message this agent' });
  await expect(followup).toBeVisible();
  await followup.fill('Check calibration without changing the raw export');
  const accepted = page.waitForResponse(
    (result) =>
      result.request().method() === 'POST' && result.url().endsWith(`/${worker.id}/messages`),
  );
  await followup.press('Enter');
  const receipt = await accepted;
  expect(receipt.ok()).toBe(true);
  expect(receipt.request().postDataJSON()).toMatchObject({
    delivery: 'auto',
    parts: [{ type: 'text', text: 'Check calibration without changing the raw export' }],
  });
  expect(receipt.request().postDataJSON()).not.toHaveProperty('model');
  await expect(page.getByText('Follow-up sent', { exact: true })).toBeVisible();
  expect((await (await page.request.get(parentMessagesUrl)).json()).messages).toEqual(parentBefore);
  await page.reload();
  await expect(followup).toBeVisible();
  await expect(
    conversation.getByText('Check calibration without changing the raw export', { exact: true }),
  ).toBeVisible();
});

test('branches from a message with a composer, keeps its parent link, and reopens from navigation', async ({
  page,
}, testInfo) => {
  await page.request.post(`${fixtureEndpoint}/__test/branch-navigation`);
  await page.goto(workspaceUrl);
  const original = await page.request.get(`${fixtureEndpoint}/v1/sessions/sess_flat_ndp/messages`);
  const before = (await original.json()).messages.length;
  const forkResponse = page.waitForResponse((response) => response.url().endsWith('/fork'));
  // Reply actions mount on a hover-capable pointer's first hover; reveal the first reply's.
  const reply = page.locator('[data-slot="message-completion-footer"]').first();
  await reply.hover();
  await reply
    .getByRole('button', { name: 'Fork into a new conversation', exact: true })
    .press('Enter');
  const branch = await (await forkResponse).json();
  await expect(page).toHaveURL(new RegExp(`/sessions/${branch.id}$`));
  await expect(page.getByText('Loading messages…', { exact: true })).toHaveCount(0);
  const composer = page.getByRole('combobox', { name: /^Ask / });
  await expect(composer).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Return to parent conversation/ }).first(),
  ).toBeVisible();
  await composer.fill('Independent branch follow-up');
  const sent = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().endsWith(`/${branch.id}/messages`),
  );
  await composer.press('Enter');
  expect((await sent).status()).toBe(202);
  const conversation = page.getByRole('log', { name: 'Conversation' });
  await expect
    .poll(async () => {
      await conversation.evaluate((element) =>
        element.scrollTo({ top: element.scrollHeight, behavior: 'instant' }),
      );
      return conversation.textContent();
    })
    .toContain('Independent branch follow-up');
  const after = await page.request.get(`${fixtureEndpoint}/v1/sessions/sess_flat_ndp/messages`);
  // The parent's pending read ask is titled by its operation in the person's language.
  const parentAsk = page
    .locator('[data-slot="pending-interaction-title"]')
    .getByText('Read file', { exact: true });
  await expect(parentAsk).toHaveCount(0);
  await expect(
    page.getByText('Which evidence view should remain primary?', { exact: true }),
  ).toHaveCount(0);
  expect((await after.json()).messages.length).toBe(before);
  await page.screenshot({ path: testInfo.outputPath('writable-branch.png') });
  await page
    .getByRole('button', { name: /Return to parent conversation/ })
    .first()
    .click();
  await expect(page).toHaveURL(/sessions\/sess_flat_ndp$/);
  const branchLink = page.getByRole('link').filter({ hasText: branch.title }).first();
  await expect(parentAsk).toBeVisible();
  await expect(branchLink).toBeVisible();
  await branchLink.click();
  await expect(composer).toBeVisible();
  await page.reload();
  await expect(composer).toBeVisible();
});
