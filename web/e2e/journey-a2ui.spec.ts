import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  agentCheckoutPath,
  agentPython,
  agentUrl,
  apiJson,
  closeNotifications,
  conversationLog,
  newConversation,
  produceA2ui,
  scriptModel,
  send,
  registerRealStack,
} from './real-stack';

/*
 * Interactive surfaces against the real agent: an official A2UI 0.9 form whose
 * action reaches the agent, a frame the client must refuse shown as an inline
 * error, and an MCP App view that closes and reopens through the agent's routes.
 */

registerRealStack();

const loginForm = JSON.parse(
  readFileSync(
    new URL('../src/test-fixtures/a2ui/v0_9_1/examples/09_login-form.json', import.meta.url),
    'utf8',
  ),
) as { messages: unknown[] };

const BASIC_CATALOG = 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json';

test('an A2UI action reaches the agent and a refused frame fails in place', async ({
  page,
  request,
}) => {
  await scriptModel(request, [], 'Signed in noted.');
  const conversation = await newConversation(request, 'Journey A2UI');
  await produceA2ui(request, conversation.sessionId, loginForm.messages);
  await page.goto(conversation.url);
  const log = conversationLog(page);

  const form = log.locator('[aria-label^="Interactive surface,"]').filter({
    hasText: 'Welcome back',
  });
  await expect(form).toBeVisible({ timeout: 30_000 });
  await closeNotifications(page);
  await form.getByLabel('Email').fill('ada@example.org');
  await form.getByLabel('Password').fill('correct horse');
  const delivered = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && /\/a2ui\/actions/u.test(response.url()),
  );
  await form.getByRole('button', { name: 'Sign in', exact: true }).click();
  const receipt = await delivered;
  expect(receipt.ok(), await receipt.text()).toBe(true);
  expect(JSON.stringify(receipt.request().postDataJSON())).toContain('ada@example.org');
  await expect(form).toContainText(
    /(Sign in|login) (received by the agent|delivered to the agent's turn|recorded)/u,
  );

  // The agent accepts any data path that starts with "/", but the client refuses to
  // write a prototype key: the surface fails in place with the real reason.
  await produceA2ui(request, conversation.sessionId, [
    { version: 'v0.9', createSurface: { surfaceId: 'journey-refused', catalogId: BASIC_CATALOG } },
    {
      version: 'v0.9',
      updateDataModel: { surfaceId: 'journey-refused', path: '/__proto__/polluted', value: true },
    },
  ]);
  const failure = log.getByRole('region', { name: 'Interactive agent surface unavailable' });
  await expect(failure).toBeVisible({ timeout: 30_000 });
  await expect(failure).toContainText('Interactive surface unavailable');
  await failure.getByRole('button', { name: /Technical details|Validation detail/u }).first().click();
  await expect(failure).toContainText('Forbidden path segment');
  await expect(form).toBeVisible();
});

test('an MCP App view closes and reopens through the agent', async ({ page, request }) => {
  const configured = async () =>
    apiJson<{ status?: string }>(request, 'PUT', '/v1/mcp/configuration/timeline', {
      transport: 'stdio',
      command: agentPython(),
      args: [agentCheckoutPath('tests', 'fixtures', 'mcp_apps', 'channel_app_server.py')],
      env: {},
      always_load: true,
      name: 'Timeline',
    });
  await expect.poll(async () => (await configured()).status, { timeout: 150_000, intervals: [5_000] })
    .toBe('ready');
  await scriptModel(request, [
    { name: 'timeline-shown', when: { user: 'timeline', after_tool: 'open_timeline' }, reply: { text: 'The timeline is open.' } },
    {
      name: 'timeline',
      when: { user: 'timeline', step: 0 },
      reply: { calls: [{ name: 'open_timeline', arguments: { steps: 24 } }] },
    },
  ]);
  const conversation = await newConversation(request, 'Journey MCP App', {
    approval_mode: 'bypass',
  });
  await page.goto(conversation.url);
  const log = conversationLog(page);

  await send(page, 'show the timeline');
  await expect(log.getByText('The timeline is open.')).toBeVisible({ timeout: 90_000 });
  const views = log.locator('[data-mcp-app-iframe]');
  await expect(views).toHaveCount(1, { timeout: 60_000 });
  const firstApp = await log.locator('[data-mcp-app]').first().getAttribute('data-mcp-app');
  expect(firstApp).toBeTruthy();

  // A newer view takes the conversation's live place; the older one closes, and its
  // card asks the agent what it kept of the closed view.
  const closedLookup = page.waitForResponse((response) =>
    response
      .url()
      .startsWith(
        `${agentUrl}/v1/sessions/${conversation.sessionId}/mcp-apps/${encodeURIComponent(firstApp!)}/closed?data_ref=`,
      ),
  );
  await send(page, 'show the timeline again');
  await expect(log.getByText('The timeline is open.')).toHaveCount(2, { timeout: 90_000 });
  const lookup = await closedLookup;
  // The route exists: a view the agent kept nothing of is its own "not found", not a
  // missing route.
  expect([200, 404]).toContain(lookup.status());
  if (lookup.status() === 404) expect(await lookup.text()).not.toContain('"Not Found"');
  const closedLine = log.locator(`[data-mcp-app-reopen="${firstApp}"]`);
  await expect(closedLine).toContainText('View closed');

  const reopened = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().endsWith('/mcp-apps/reopen'),
  );
  await closedLine.getByRole('button', { name: 'Reopen', exact: true }).click();
  expect((await reopened).ok()).toBe(true);
  // An older card has no live place in the conversation, so it reopens in its tab.
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  await expect(canvas.locator('[data-mcp-app-iframe]')).toBeVisible({ timeout: 60_000 });
});
