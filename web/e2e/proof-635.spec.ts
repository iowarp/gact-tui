import { mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import {
  agentPython,
  agentUrl,
  apiJson,
  newConversation,
  newSession,
  registerRealStack,
  scriptModel,
  sessionPath,
} from './real-stack';

/*
 * Temporary hosted proof for iowarp/clio-agent#635/#642 (lives only on its proof
 * branch). A synthetic stdio MCP server whose launch fails while its flag file
 * says FAIL is reconnected through the real agent, which publishes the global
 * mcp.server.error / mcp.server.reconnected events. Two browser clients watch
 * Settings > Tools; neither reloads. Every observation lands in
 * test-results/proof-635 with screenshots.
 */

registerRealStack();

const OUT = join(process.cwd(), 'test-results', 'proof-635');
mkdirSync(OUT, { recursive: true });
const observations: Record<string, unknown> = existsSync(join(OUT, 'observations.json'))
  ? (JSON.parse(readFileSync(join(OUT, 'observations.json'), 'utf8')) as Record<string, unknown>)
  : {};
const observe = (key: string, value: unknown) => {
  observations[key] = value;
  writeFileSync(join(OUT, 'observations.json'), JSON.stringify(observations, null, 2));
};
const WEB = process.env['PROOF_WEB'] ?? 'fix';

const SERVER = 'synthetic-status-mcp';
const SCRIPT = `import sys
from pathlib import Path
from fastmcp import FastMCP

flag = Path(sys.argv[1])
if flag.exists() and flag.read_text(encoding="utf-8").strip() == "FAIL":
    sys.stderr.write("synthetic mcp forced failure\\n")
    sys.exit(2)

mcp = FastMCP("${SERVER}")

@mcp.tool()
def ping(value: str = "pong") -> str:
    return f"pong:{value}"

mcp.run(transport="stdio")
`;

type Locale = 'en' | 'el';
const RUNNING: Record<Locale, RegExp> = { en: /Running/u, el: /Σε εκτέλεση|Εκτελείται/u };
const FAILED: Record<Locale, RegExp> = { en: /Couldn’t start/u, el: /Αδύνατη η εκκίνηση/u };

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

async function client(
  browser: Browser,
): Promise<{ context: BrowserContext; page: Page; reads: string[]; errors: string[] }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript((endpoint) => {
    try {
      localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
    } catch {
      // Opaque frames have no storage.
    }
  }, agentUrl);
  const page = await context.newPage();
  const reads: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() === 'GET' && url.pathname.startsWith('/v1/mcp/servers'))
      reads.push(`${Date.now()} ${url.pathname}${url.search}`);
  });
  return { context, page, reads, errors };
}

function serviceRows(page: Page) {
  return page.locator('[data-slot="item-row"]').filter({ hasText: SERVER });
}

async function openTools(page: Page, locale: Locale, conversationUrl: string): Promise<void> {
  await page.goto(`${conversationUrl}?locale=${locale}`);
  await expect(page.locator('[role="combobox"][contenteditable="true"]').first()).toBeVisible({
    timeout: 60_000,
  });
  await page.goto(`/settings/tools?locale=${locale}`);
  await expect(serviceRows(page).first()).toBeVisible({ timeout: 60_000 });
  await serviceRows(page).first().scrollIntoViewIfNeeded();
}

async function reconnect(request: APIRequestContext, id: string): Promise<number> {
  const response = await request.post(
    `${agentUrl}/v1/mcp/servers/${encodeURIComponent(id)}/reconnect`,
    { timeout: 90_000 },
  );
  return response.status();
}

test('a global MCP status change reaches every open client without a reload', async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const conversation = await newConversation(request, 'MCP status proof');
  const dir = join(conversation.root, '.synthetic-mcp');
  mkdirSync(dir, { recursive: true });
  const script = join(dir, 'synthetic_mcp.py');
  const flag = join(dir, 'state.flag');
  writeFileSync(script, SCRIPT, 'utf8');
  rmSync(flag, { force: true });

  const installed = await apiJson<{ id: string; status: string; tools?: string[] }>(
    request,
    'POST',
    '/v1/mcp/servers',
    { name: SERVER, transport: 'stdio', command: agentPython(), args: [script, flag] },
  );
  observe('install', installed);
  expect(installed.status).toBe('ready');

  const one = await client(browser);
  const two = await client(browser);
  await openTools(one.page, 'en', conversation.url);
  await openTools(two.page, 'el', conversation.url);
  await expect(serviceRows(one.page).first()).toContainText(RUNNING.en);
  await expect(serviceRows(two.page).first()).toContainText(RUNNING.el);
  await shot(one.page, `${WEB}-1-ready-en`);
  await shot(two.page, `${WEB}-1-ready-el`);

  // Break the server and reconnect it from outside both browsers.
  writeFileSync(flag, 'FAIL', 'utf8');
  const before = { one: one.reads.length, two: two.reads.length };
  const failedAt = Date.now();
  const failStatus = await reconnect(request, installed.id);
  observe('reconnect.fail.status', failStatus);
  const afterFail = await apiJson<{ status: string; error?: string }>(
    request,
    'GET',
    `/v1/mcp/servers/${encodeURIComponent(installed.id)}`,
  );
  observe('rest.after-fail', afterFail);

  const seen: Record<string, number | null> = { one: null, two: null };
  const watch = async (name: 'one' | 'two', page: Page, locale: Locale) => {
    try {
      await expect(serviceRows(page).first()).toContainText(FAILED[locale], { timeout: 20_000 });
      seen[name] = Date.now() - failedAt;
    } catch {
      seen[name] = null;
    }
  };
  await Promise.all([watch('one', one.page, 'en'), watch('two', two.page, 'el')]);
  observe('error.visible-after-ms', seen);
  observe('error.reads', {
    one: one.reads.slice(before.one),
    two: two.reads.slice(before.two),
  });
  await shot(one.page, `${WEB}-2-error-en`);
  await shot(two.page, `${WEB}-2-error-el`);
  expect(seen, 'both clients show the failure without a reload').toEqual({
    one: expect.any(Number),
    two: expect.any(Number),
  });

  // Repair it: both clients return to Running, one row each.
  rmSync(flag, { force: true });
  const repairedAt = Date.now();
  const okStatus = await reconnect(request, installed.id);
  observe('reconnect.ok.status', okStatus);
  const healed: Record<string, number | null> = { one: null, two: null };
  const heal = async (name: 'one' | 'two', page: Page, locale: Locale) => {
    try {
      await expect(serviceRows(page).first()).toContainText(RUNNING[locale], { timeout: 20_000 });
      healed[name] = Date.now() - repairedAt;
    } catch {
      healed[name] = null;
    }
  };
  await Promise.all([heal('one', one.page, 'en'), heal('two', two.page, 'el')]);
  observe('reconnected.visible-after-ms', healed);
  await shot(one.page, `${WEB}-3-reconnected-en`);
  await shot(two.page, `${WEB}-3-reconnected-el`);
  expect(healed, 'both clients show the recovery without a reload').toEqual({
    one: expect.any(Number),
    two: expect.any(Number),
  });
  await expect(serviceRows(one.page)).toHaveCount(1);
  await expect(serviceRows(two.page)).toHaveCount(1);

  // A dropped global stream resumes and replays the old error: it must not come back.
  await two.context.setOffline(true);
  await two.page.waitForTimeout(4_000);
  await two.context.setOffline(false);
  await two.page.waitForTimeout(8_000);
  await expect(serviceRows(two.page)).toHaveCount(1);
  await expect(serviceRows(two.page).first()).toContainText(RUNNING.el);
  await expect(serviceRows(two.page).first()).not.toContainText(FAILED.el);

  // A reload reads the same truth, once.
  await one.page.reload();
  await expect(serviceRows(one.page).first()).toBeVisible({ timeout: 60_000 });
  await one.page.waitForTimeout(6_000);
  await expect(serviceRows(one.page)).toHaveCount(1);
  await expect(serviceRows(one.page).first()).toContainText(RUNNING.en);
  const toastsAfterReload = await one.page.locator('[data-sonner-toast]').allInnerTexts();
  observe('reload.toasts', toastsAfterReload);
  expect(toastsAfterReload.join('\n')).not.toMatch(/forced failure|reconnect failed/iu);
  await shot(one.page, `${WEB}-4-after-reload-en`);
  await shot(two.page, `${WEB}-4-after-resume-el`);

  observe('page.errors', { one: one.errors, two: two.errors });
  expect([...one.errors, ...two.errors]).toEqual([]);
  await one.context.close();
  await two.context.close();
});

test('switching to a conversation with unseen events shows them without a reload', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  await scriptModel(request, [
    { name: 'echo', when: { user: 'echo' }, reply: { text: 'Reply to {{user}}.' } },
  ]);
  const first = await newConversation(request, 'Cursor proof A');
  const other = await newSession(request, first.workspaceId, 'Cursor proof B');
  const streams: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/v1\/(sessions\/[^/]+\/)?(events|stream)/u.test(url.pathname))
      streams.push(
        `${url.pathname}${url.search} last-event-id=${request.headers()['last-event-id'] ?? ''}`,
      );
  });
  await page.setViewportSize({ width: 1280, height: 860 });
  const log = page.locator('[role="log"]');
  const composer = page.locator('[role="combobox"][contenteditable="true"]').first();
  const say = async (text: string) => {
    await expect(composer).toBeEditable({ timeout: 30_000 });
    await composer.fill(text);
    await composer.press('Enter');
  };

  // B first, so its transcript is cached in this tab.
  await page.goto(`${sessionPath(first.workspaceId, other)}?locale=el`);
  await say('echo b-one');
  await expect(log.getByText('Reply to echo b-one.')).toBeVisible({ timeout: 60_000 });

  // Switch to A and talk there once A's own (empty) view has replaced B's.
  await page.locator(`a[href$="/sessions/${first.sessionId}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${first.sessionId}`));
  await expect(page.getByText('Reply to echo b-one.')).toHaveCount(0, { timeout: 30_000 });
  await say('echo a-one');
  const transcriptText = async (sessionId: string) =>
    JSON.stringify(
      await apiJson(request, 'GET', `/v1/sessions/${encodeURIComponent(sessionId)}/messages`),
    );
  try {
    await expect(log.getByText('Reply to echo a-one.')).toBeVisible({ timeout: 60_000 });
  } catch (error) {
    const a = await transcriptText(first.sessionId);
    const b = await transcriptText(other);
    observe('switch.a-one', {
      inA: a.includes('echo a-one'),
      inB: b.includes('echo a-one'),
      replyInA: a.includes('Reply to echo a-one.'),
      composer: await composer.textContent(),
    });
    await shot(page, 'switch-a-one-missing');
    throw error;
  }

  // B moves on elsewhere (another client), then A moves past it.
  await apiJson(request, 'POST', `/v1/sessions/${encodeURIComponent(other)}/messages`, {
    parts: [{ type: 'text', text: 'echo b-two' }],
    client_message_id: `proof-${Date.now()}`,
    idempotency_key: `proof-${Date.now()}`,
    delivery: 'auto',
    behavior: {},
  });
  await expect
    .poll(
      async () => {
        const transcript = await apiJson<{ messages?: { parts?: { text?: string }[] }[] }>(
          request,
          'GET',
          `/v1/sessions/${encodeURIComponent(other)}/messages`,
        );
        return JSON.stringify(transcript).includes('Reply to echo b-two.');
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  await say('echo a-two');
  await expect(log.getByText('Reply to echo a-two.')).toBeVisible({ timeout: 60_000 });

  const mark = streams.length;
  await page.locator(`a[href$="/sessions/${other}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${other}`));
  let visible = true;
  try {
    await expect(log.getByText('Reply to echo b-two.')).toBeVisible({ timeout: 20_000 });
  } catch {
    visible = false;
  }
  observe('switch.streams-opened', streams.slice(mark));
  observe('switch.b-two-visible', visible);
  await shot(page, `${WEB}-5-switch-back-el`);
  expect(visible, 'the unseen reply in B appears after switching back').toBe(true);
});
