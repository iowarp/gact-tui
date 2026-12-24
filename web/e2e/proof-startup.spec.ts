import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  agentUrl,
  composerInput,
  conversationLog,
  newConversation,
  registerRealStack,
  scriptModel,
} from './real-stack';

/*
 * Temporary hosted proof (lives only on its proof branch) of the startup
 * change in a browser: text typed as soon as the composer accepts it is kept
 * while the rest of the app loads, and the first send still negotiates A2UI and
 * gets the agent's reply. Tauri's window reveal is not exercised in a browser.
 */

registerRealStack();

const OUT = join(process.cwd(), 'test-results', 'proof-startup');
mkdirSync(OUT, { recursive: true });

test('text typed at startup is kept and the first send works (en)', async ({ page, request }) => {
  test.setTimeout(180_000);
  await scriptModel(request, [], 'STARTUP_REPLY_OK');
  const conversation = await newConversation(request, 'Startup proof');
  await page.setViewportSize({ width: 1280, height: 800 });

  const started = Date.now();
  await page.goto(`${conversation.url}?locale=en`, { waitUntil: 'commit' });
  const input = composerInput(page);
  await expect(input).toBeEditable({ timeout: 45_000 });
  const editableMs = Date.now() - started;
  const requests: string[] = [];
  page.on('request', (sent) => {
    if (sent.resourceType() === 'fetch' || sent.resourceType() === 'xhr')
      requests.push(`${Date.now() - started} ${sent.method()} ${new URL(sent.url()).pathname}`);
  });
  await input.evaluate((node) => {
    (node as unknown as { __probe: boolean }).__probe = true;
  });
  await input.click();
  await page.keyboard.type('STARTUP_PROBE early text', { delay: 15 });
  const typedMs = Date.now() - started;
  // Diagnose a lost draft: same node or a remount, cleared in place, or focus elsewhere.
  const samples: unknown[] = [];
  for (let index = 0; index < 24; index += 1) {
    samples.push(
      await page.evaluate((at) => {
        const field = document.querySelector<HTMLElement>('[role="combobox"][aria-label^="Ask "]');
        const active = document.activeElement;
        return {
          at,
          text: field?.innerText ?? null,
          same_node: Boolean(field && (field as unknown as { __probe?: boolean }).__probe),
          fields: document.querySelectorAll('[role="combobox"][aria-label^="Ask "]').length,
          active: active
            ? `${active.tagName}${active.getAttribute('aria-label') ? `[${active.getAttribute('aria-label')}]` : ''}`
            : null,
          path: location.pathname,
        };
      }, Date.now() - started),
    );
    await page.waitForTimeout(250);
  }
  // Let every deferred module, query and the stream settle, then read the field again.
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(3_000);
  writeFileSync(
    join(OUT, 'diagnostics.json'),
    JSON.stringify({ editableMs, typedMs, samples, requests }, null, 2),
  );
  await expect(input).toHaveText('STARTUP_PROBE early text');
  await page.screenshot({ path: join(OUT, 'en-1-typed-retained-1280.png') });

  const submitted = page.waitForRequest(
    (sent) =>
      sent.method() === 'POST' &&
      sent.url().includes(encodeURIComponent(conversation.sessionId)) &&
      (sent.postData() ?? '').includes('STARTUP_PROBE'),
  );
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const body = (await submitted).postData() ?? '';
  await expect(conversationLog(page)).toContainText('STARTUP_REPLY_OK', { timeout: 60_000 });
  await page.screenshot({ path: join(OUT, 'en-2-reply-1280.png') });
  const observations = {
    editable_ms: editableMs,
    typed_ms: typedMs,
    submit_url: (await submitted).url(),
    first_message_has_a2ui_capabilities: /a2ui/iu.test(body),
    submit_body_excerpt: body.slice(0, 600),
  };
  writeFileSync(join(OUT, 'observations.json'), JSON.stringify(observations, null, 2));
  expect(observations.first_message_has_a2ui_capabilities).toBe(true);
});

// Run 51633269906 lost the early text once, when this spec ran in a worker restarted
// after a failure (a freshly launched browser). Repeat the cold case in new browsers.
test('text typed at startup is kept in a freshly launched browser (en, 3 cold starts)', async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const runs: unknown[] = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const fresh = await browser.browserType().launch();
    try {
      const context = await fresh.newContext({ baseURL: test.info().project.use.baseURL });
      await context.addInitScript((endpoint) => {
        localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
      }, agentUrl);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const conversation = await newConversation(request, `Cold startup ${attempt}`);
      const started = Date.now();
      await page.goto(`${conversation.url}?locale=en`, { waitUntil: 'commit' });
      const input = composerInput(page);
      await expect(input).toBeEditable({ timeout: 45_000 });
      const editableMs = Date.now() - started;
      await input.evaluate((node) => {
        (node as unknown as { __probe: boolean }).__probe = true;
      });
      await input.click();
      await page.keyboard.type('COLD_PROBE early text', { delay: 15 });
      const typedMs = Date.now() - started;
      const samples: unknown[] = [];
      for (let index = 0; index < 16; index += 1) {
        samples.push(
          await page.evaluate((at) => {
            const field = document.querySelector<HTMLElement>(
              '[role="combobox"][aria-label^="Ask "]',
            );
            return {
              at,
              text: field?.innerText ?? null,
              same_node: Boolean(field && (field as unknown as { __probe?: boolean }).__probe),
              active:
                document.activeElement?.getAttribute('aria-label') ??
                document.activeElement?.tagName,
            };
          }, Date.now() - started),
        );
        await page.waitForTimeout(250);
      }
      await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
      await page.waitForTimeout(3_000);
      const final = await input.innerText();
      runs.push({ attempt, editableMs, typedMs, final, errors, samples });
      if (attempt === 1) await page.screenshot({ path: join(OUT, 'en-3-cold-typed-1280.png') });
    } finally {
      await fresh.close();
    }
  }
  writeFileSync(join(OUT, 'cold-diagnostics.json'), JSON.stringify(runs, null, 2));
  for (const run of runs as { final: string; errors: string[] }[]) {
    expect(run.final).toBe('COLD_PROBE early text');
    expect(run.errors).toEqual([]);
  }
});
