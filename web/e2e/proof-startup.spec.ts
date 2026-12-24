import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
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
  await input.click();
  await page.keyboard.type('STARTUP_PROBE early text', { delay: 15 });
  const typedMs = Date.now() - started;
  // Let every deferred module, query and the stream settle, then read the field again.
  await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => undefined);
  await page.waitForTimeout(3_000);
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
