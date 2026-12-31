import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  agentCheckoutPath,
  allowBasicCatalog,
  agentPython,
  agentHeaders,
  agentUrl,
  apiJson,
  closeNotifications,
  composerInput,
  conversationLog,
  newConversation,
  produceA2ui,
  scriptModel,
  send,
  registerRealStack,
  removeBasicCatalog,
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
  await allowBasicCatalog(request, conversation.sessionId);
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
    (response) => response.request().method() === 'POST' && /\/a2ui\/actions/u.test(response.url()),
  );
  await form.getByRole('button', { name: 'Sign in', exact: true }).click();
  const receipt = await delivered;
  expect(receipt.ok(), await receipt.text()).toBe(true);
  expect(JSON.stringify(receipt.request().postDataJSON())).toContain('ada@example.org');
  await expect(form).toContainText('“Sign in” recorded');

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
  await failure
    .getByRole('button', { name: /Technical details|Validation detail/u })
    .first()
    .click();
  await expect(failure).toContainText('Forbidden path segment');
  await expect(form).toBeVisible();
});

test('an MCP App view closes and reopens through the agent', async ({ page, request }) => {
  // Launches a real MCP server, runs a turn, then closes and reopens its view.
  test.setTimeout(300_000);
  const configured = async () =>
    apiJson<{ status?: string }>(request, 'PUT', '/v1/mcp/configuration/timeline', {
      transport: 'stdio',
      command: agentPython(),
      args: [agentCheckoutPath('tests', 'fixtures', 'mcp_apps', 'channel_app_server.py')],
      env: {},
      always_load: true,
      name: 'Timeline',
    });
  await expect
    .poll(async () => (await configured()).status, { timeout: 150_000, intervals: [5_000] })
    .toBe('ready');
  await scriptModel(request, [
    {
      name: 'timeline-shown',
      when: { user: 'timeline', after_tool: 'open_timeline' },
      reply: { text: 'The timeline is open.' },
    },
    {
      name: 'timeline',
      when: { user: 'timeline', step: 0 },
      reply: { calls: [{ name: 'open_timeline', arguments: { steps: 24 } }] },
    },
  ]);
  const conversation = await newConversation(request, 'Journey MCP App', {
    approval_mode: 'bypass',
  });
  // A new session prepares the person's servers in the background; a turn sent first
  // is offered no timeline tools. Wait until the session knows the server's tools. When
  // the agent retires a plain server's proxied connection (seen on the Linux runner),
  // its row stays `available` once prepared, so `ready` alone is not the signal.
  await expect
    .poll(
      async () => {
        const { servers } = await apiJson<{
          servers: { id: string; status?: string; tools_count?: number }[];
        }>(
          request,
          'GET',
          `/v1/mcp/servers?workspace_id=${conversation.workspaceId}&session_id=${conversation.sessionId}`,
        );
        const row = servers.find((server) => server.id.endsWith('_timeline'));
        if (!row) return 'missing';
        if (row.status === 'ready') return 'usable';
        return row.status === 'available' && (row.tools_count ?? 0) > 0 ? 'usable' : row.status;
      },
      { timeout: 120_000, intervals: [1_000] },
    )
    .toBe('usable');
  await page.goto(conversation.url);
  const log = conversationLog(page);

  await send(page, 'show the timeline');
  await expect(log.getByText('The timeline is open.')).toBeVisible({ timeout: 90_000 });
  const views = log.locator('[data-mcp-app-iframe]');
  await expect(views).toHaveCount(1, { timeout: 60_000 });
  const firstApp = await log.locator('[data-mcp-app]').first().getAttribute('data-mcp-app');
  expect(firstApp).toBeTruthy();

  // A newer view takes the conversation's live place and the older one closes. Live,
  // the agent streams the closed view's record; a reloaded page asks the agent's
  // closed route for it once the first turn's activity is opened.
  await send(page, 'show the timeline again');
  await expect(log.getByText('The timeline is open.')).toHaveCount(2, { timeout: 90_000 });
  await expect(views).toHaveCount(1);

  await page.reload();
  const activities = log.locator('[role="group"][data-row-run]:not([aria-busy="true"])');
  await expect(activities).toHaveCount(2);
  // During rehydration the tool's own disclosure can appear before the run folds.
  const firstTurn = activities.first();
  const disclosure = firstTurn.locator('[data-run-summary] [data-slot="activity-disclosure"]');
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  const closedLookup = page.waitForResponse((response) =>
    response
      .url()
      .startsWith(
        `${agentUrl}/v1/sessions/${conversation.sessionId}/mcp-apps/${encodeURIComponent(firstApp!)}/closed?data_ref=`,
      ),
  );
  await disclosure.click();
  const lookup = await closedLookup;
  expect(lookup.status(), await lookup.text()).toBe(200);
  // The agent kept the closed view's record: the card says why it closed, and the
  // person restarts it from a drafted request the agent answers with a new live view.
  const closedCard = firstTurn.locator('[data-closed-view-reason]');
  await expect(closedCard).toContainText('timeline');
  await expect(closedCard).toContainText(/closed|replaced/u);
  await closedCard.getByRole('button', { name: 'Restart live view', exact: true }).click();
  await expect(composerInput(page)).toContainText('timeline');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(log.getByText('The timeline is open.')).toHaveCount(3, { timeout: 90_000 });
  await expect(views).toHaveCount(1, { timeout: 60_000 });
  const restarted = await log.locator('[data-mcp-app]').last().getAttribute('data-mcp-app');
  expect(restarted).toBeTruthy();
  expect(restarted).not.toBe(firstApp);
});

// The person's plugins and servers are the stack's, which the other specs share.
test.afterAll(async ({ request }) => {
  await removeBasicCatalog(request);
  const removed = await request.delete(`${agentUrl}/v1/mcp/configuration/timeline`, {
    headers: agentHeaders,
  });
  expect(removed.ok(), await removed.text()).toBe(true);
});
