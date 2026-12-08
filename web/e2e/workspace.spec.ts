import { expect, test, type Page } from '@playwright/test';
import { fixtureEndpoint, setupWorkspaceBrowser, workspaceUrl } from './workspace-setup';

async function settleConversationAtLatest(page: Page) {
  const conversation = page.getByRole('log', { name: 'Conversation' });
  await expect(conversation).toBeVisible();
  let previousHeight = -1;
  let stablePasses = 0;
  await expect
    .poll(
      async () => {
        const metrics = await conversation.evaluate((element) => {
          element.scrollTo({ behavior: 'instant', top: element.scrollHeight });
          return {
            bottomGap: element.scrollHeight - element.scrollTop - element.clientHeight,
            scrollHeight: element.scrollHeight,
          };
        });
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        stablePasses =
          metrics.bottomGap <= 1 && metrics.scrollHeight === previousHeight ? stablePasses + 1 : 0;
        previousHeight = metrics.scrollHeight;
        return stablePasses;
      },
      { intervals: [50, 100, 200], timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(3);
}

setupWorkspaceBrowser();

test('renders structured MCP v2 interactions and one live inline App', async ({ page }) => {
  const seeded = await page.request.post(`${fixtureEndpoint}/__test/mcp-v2-ui-demo`);
  expect(seeded.ok()).toBe(true);
  const preConsentRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('mcp-clio.example.com')) preConsentRequests.push(request.url());
  });

  await page.goto(workspaceUrl);
  const attention = page.getByRole('region', { name: 'Agent needs your attention' });
  await expect(attention).toBeVisible();
  await settleConversationAtLatest(page);
  // Activity rows are always visible; the agent's answering states read without opening anything.
  await expect(page.locator('[data-agent-question-state="answering"]')).toContainText(
    'agent is answering',
  );
  await expect(
    page
      .locator('[data-agent-question-state="answered"]')
      .getByRole('img', { name: 'Agent responded', exact: true }),
  ).toBeVisible();

  const form = attention
    .locator('[data-interaction-kind="question"]')
    .filter({ hasText: 'Choose how this evidence should be reviewed.' });
  await expect(form.getByLabel('Review brief')).toHaveValue('NDP evidence');
  await expect(form.getByLabel('Iterations')).toHaveValue('3');
  await expect(form.getByRole('radio', { name: 'Station table' })).toBeChecked();
  // A yes/no field is never preselected from the server's default.
  await expect(form.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  await expect(form.getByRole('radio', { name: 'No' })).not.toBeChecked();
  await expect(form.getByRole('checkbox', { name: 'Coverage' })).toBeChecked();
  await form.getByLabel('Review brief').fill('');
  await form.getByRole('button', { name: 'Send response' }).click();
  await expect(form.getByText('This field is required.')).toBeVisible();
  await form.getByLabel('Review brief').fill('ab');
  await form.getByRole('button', { name: 'Send response' }).click();
  await expect(form.getByText('Enter at least 3 characters.')).toBeVisible();
  await form.getByLabel('Review brief').fill('Station evidence');
  await form.getByRole('checkbox', { name: 'Quality' }).check();
  await form.getByRole('radio', { name: 'Yes' }).check();
  await form.getByRole('button', { name: 'Send response' }).click();
  await expect(form).toHaveCount(0);

  const urlConsent = attention
    .locator('[data-interaction-kind="question"]')
    .filter({ hasText: 'Open the provider authorization page?' });
  await expect(urlConsent.getByText('Look-alike address warning')).toBeVisible();
  await expect(urlConsent).toContainText('ελληνικά.mcp-clio.example.com');
  await expect(urlConsent).toContainText('xn--nxasmq6b.mcp-clio.example.com');
  expect(preConsentRequests).toEqual([]);
  await urlConsent.getByRole('button', { name: 'Decline' }).click();
  await expect(urlConsent).toHaveCount(0);
  expect(preConsentRequests).toEqual([]);

  const fallback = attention
    .locator('[data-interaction-kind="question"]')
    .filter({ hasText: 'Which fallback should the review use?' });
  await expect(fallback).toContainText('The specialist could not answer this, so it needs you.');
  // A decision card expands its technical details in place, under its options.
  const fallbackToggle = fallback.getByRole('button', { name: 'Technical details' });
  await fallbackToggle.click();
  const fallbackDetails = fallback.getByRole('region', { name: 'Technical details' });
  await expect(fallbackDetails.getByText('agent_answer_timeout')).toBeVisible();
  await fallbackToggle.click();
  await expect(fallbackDetails).toHaveCount(0);

  await settleConversationAtLatest(page);
  const appFrame = page.locator('[data-mcp-app="app_fixture_1"]');
  await expect(appFrame.getByText('Ready', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const methods: string[] = [];
    Object.defineProperty(window, '__mcpFixtureMethods', { value: methods });
    window.addEventListener('message', (event) => {
      const method = (event.data as { method?: unknown } | null)?.method;
      if (typeof method === 'string') methods.push(`${event.origin}:${method}`);
    });
  });
  const app = page
    .frameLocator('iframe[data-mcp-app-iframe="app_fixture_1"]')
    .frameLocator('iframe[title="MCP App content"]');
  await expect(app.getByRole('button', { name: 'Inspect row 2' })).toBeVisible();
  await app.getByRole('button', { name: 'Inspect row 2' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as typeof window & { __mcpFixtureMethods?: string[] }).__mcpFixtureMethods ?? [],
      ),
    )
    .toContain(`${fixtureEndpoint}:tools/call`);
  await expect
    .poll(async () => {
      const state = await page.request.get(`${fixtureEndpoint}/__test/mcp-v2-ui-state`);
      return state.json();
    })
    .toMatchObject({ tool_calls: 1, model_context_updates: 1, messages: 1 });
  await expect(page.locator('body')).not.toContainText('selected_row');

  const replaced = await page.request.post(`${fixtureEndpoint}/__test/mcp-v2-ui-replace`);
  expect(replaced.ok()).toBe(true);
  await page.reload();
  await settleConversationAtLatest(page);
  await expect(page.locator('iframe[data-mcp-app-iframe="app_fixture_1"]')).toHaveCount(0);
  await expect(page.locator('iframe[data-mcp-app-iframe="app_fixture_2"]')).toHaveCount(1);
  // The replaced App is a closed view in the settled run that can be reopened; the live
  // App stays mounted beside it.
  await page.getByRole('button', { name: 'Expand Received 1 update', exact: true }).click();
  const closedApp = page.locator('[data-mcp-app-reopen="app_fixture_1"]');
  await expect(closedApp).toBeVisible();
  await expect(closedApp).toContainText('MCP v2 exerciser');
  await expect(closedApp).toContainText('View closed');
  await expect(closedApp.getByRole('button', { name: 'Reopen', exact: true })).toBeEnabled();
  await expect(page.locator('iframe[data-mcp-app-iframe="app_fixture_1"]')).toHaveCount(0);
  await expect(page.locator('iframe[data-mcp-app-iframe="app_fixture_2"]')).toHaveCount(1);
});
