import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiJson, registerRealStack, sessionPath } from './real-stack';

/*
 * Temporary hosted proof (lives only on its proof branch) that a failed reply's
 * row shows the model provider's own reason inline. A loopback OpenAI-compatible
 * server answers every chat request with HTTP 429 and a synthetic quota sentence,
 * the way clio-agent's e2e/win_1529_proof.py scenario does; the agent appends the
 * developer hints and the HTTP status. The full record stays in Technical details,
 * and switching away and back or reloading raises no new alert.
 */

registerRealStack();

const OUT = join(process.cwd(), 'test-results', 'proof-provider-error');
mkdirSync(OUT, { recursive: true });
const observations: Record<string, unknown> = {};
const observe = (key: string, value: unknown) => {
  observations[key] = value;
  writeFileSync(join(OUT, 'observations.json'), JSON.stringify(observations, null, 2));
};

const MODEL = 'rate-limited-a';
const QUOTA = 'Provider A five-hour usage limit reached; quota resets at 2026-07-01T18:00:00Z.';
const LONG =
  'Provider A monthly token allowance for this organization was used up by earlier requests ' +
  'from three shared projects, so new requests are paused until the allowance renews at ' +
  '2026-08-01T00:00:00Z or an administrator raises the limit.';

let base = '';
const chats: { user: string; answered: string }[] = [];
const server = createServer((request: IncomingMessage, response: ServerResponse) => {
  const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
    const body = JSON.stringify(payload);
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(body);
  };
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  if (request.method === 'GET' && /\/models$/u.test(path)) {
    send(200, {
      object: 'list',
      data: [
        {
          id: MODEL,
          object: 'model',
          owned_by: 'synthetic-provider-a',
          max_context_length: 131072,
          context_length: 131072,
          state: 'loaded',
          type: 'llm',
        },
      ],
    });
    return;
  }
  if (request.method === 'POST' && path.endsWith('/chat/completions')) {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
    request.on('end', () => {
      let user = '';
      try {
        const body = JSON.parse(raw) as { messages?: { role?: string; content?: unknown }[] };
        const last = (body.messages ?? []).filter((message) => message.role === 'user').at(-1);
        user = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content);
      } catch {
        user = '';
      }
      const message = user.includes('LONG PROBE') ? LONG : QUOTA;
      chats.push({ user: user.slice(0, 200), answered: message.slice(0, 40) });
      send(
        429,
        { error: { message, type: 'rate_limit_error', code: 'rate_limit_exceeded' } },
        { 'retry-after': '0' },
      );
    });
    return;
  }
  send(404, { error: { message: `unknown path: ${path}` } });
});

test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
test.afterAll(async () => {
  observe('synthetic.chats', chats);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => 0))),
  );
}

interface Preset {
  id: string;
  provider_id?: string;
  api_base?: string;
  models?: unknown[];
}

/** Save the synthetic server as a llama.cpp server and find the provider id its models carry. */
async function syntheticProvider(request: APIRequestContext): Promise<string> {
  const saved = await apiJson<Record<string, unknown>>(request, 'POST', '/v1/providers/servers', {
    preset_id: 'llama_cpp',
    address: base,
    label: 'Synthetic quota provider',
  });
  observe('server.saved', saved);
  let found: Preset | undefined;
  await expect
    .poll(
      async () => {
        await apiJson(request, 'POST', '/v1/providers/models/refresh', {}).catch(() => undefined);
        const lm = await apiJson<{ presets?: Preset[] }>(request, 'GET', '/v1/providers/lm');
        found = (lm.presets ?? []).find(
          (preset) =>
            (preset.api_base ?? '').includes(new URL(base).host) &&
            JSON.stringify(preset.models ?? []).includes(MODEL),
        );
        return Boolean(found);
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  observe('server.preset', found);
  return found!.provider_id || found!.id;
}

async function failingSession(
  request: APIRequestContext,
  provider: string,
  workspaceId: string,
  title: string,
  text: string,
): Promise<{ workspaceId: string; sessionId: string }> {
  const session = await apiJson<{ id: string }>(request, 'POST', '/v1/sessions', {
    workspace_id: workspaceId,
    title,
    approval_mode: 'ask',
    model: { provider_id: provider, model_id: MODEL },
  });
  await apiJson(request, 'POST', `/v1/sessions/${encodeURIComponent(session.id)}/messages`, {
    parts: [{ type: 'text', text }],
    client_message_id: `proof-${Date.now()}`,
    idempotency_key: `proof-${Date.now()}`,
    delivery: 'auto',
    behavior: {},
  });
  let errorInfo: unknown;
  await expect
    .poll(
      async () => {
        const body = await apiJson<{ messages?: { role?: string; error_info?: unknown }[] }>(
          request,
          'GET',
          `/v1/sessions/${encodeURIComponent(session.id)}/messages`,
        );
        errorInfo = (body.messages ?? []).find((message) => message.error_info)?.error_info;
        return Boolean(errorInfo);
      },
      { timeout: 180_000, intervals: [2_000] },
    )
    .toBe(true);
  observe(`error_info.${title}`, errorInfo);
  return { workspaceId, sessionId: session.id };
}

/** Every visible notification's text. */
async function toasts(page: Page): Promise<string[]> {
  return page
    .getByRole('region', { name: /^(Notifications|Ειδοποιήσεις)/u })
    .getByRole('listitem')
    .allInnerTexts()
    .catch(() => []);
}

async function readRow(page: Page) {
  const line = page.locator('[data-slot="reply-error"]').last();
  await expect(line).toBeVisible({ timeout: 60_000 });
  const reason = line.locator('[data-slot="reply-error-reason"]');
  await expect(reason).toBeVisible();
  return {
    line,
    reason,
    facts: {
      reason: await reason.innerText(),
      title: (await line.innerText()).split('\n')[0],
      reason_overflows: await reason.evaluate((node) => node.scrollWidth > node.clientWidth + 1),
      page_overflows: await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      ),
      rows: await page.locator('[data-slot="reply-error"]').count(),
    },
  };
}

test('a provider quota failure shows its own reason inline (en, el, 1280, 390)', async ({
  page,
  request,
}) => {
  test.setTimeout(480_000);
  const provider = await syntheticProvider(request);
  observe('provider_id', provider);
  const workspace = await apiJson<{ id: string }>(request, 'POST', '/v1/workspaces', {
    name: 'Provider error probe',
    root_path: mkdtempSync(join(tmpdir(), 'clio-provider-error-')),
    metadata: {},
  });
  const quota = await failingSession(
    request,
    provider,
    workspace.id,
    'Provider quota probe',
    'Quota probe',
  );
  const long = await failingSession(
    request,
    provider,
    workspace.id,
    'Provider long probe',
    'LONG PROBE',
  );
  const quotaUrl = sessionPath(quota.workspaceId, quota.sessionId);
  const longUrl = sessionPath(long.workspaceId, long.sessionId);

  // English at desktop width: the provider's sentence, not "Provider error".
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${quotaUrl}?locale=en`);
  const en = await readRow(page);
  observe('en.1280', en.facts);
  await expect(en.reason).toContainText(QUOTA);
  await expect(en.reason).not.toContainText('To fix');
  await expect(en.reason).not.toContainText('HTTP 429');
  await expect(en.reason).not.toHaveText(/^Provider error\.?$/u);
  await settle(page);
  await shot(page, 'en-1-quota-inline-1280');

  // Technical details keep the whole record, hints and status included.
  const technical = en.line.getByText('Technical details', { exact: true });
  await technical.click();
  const record = en.line.locator('pre');
  await expect(record).toContainText(QUOTA);
  await expect(record).toContainText('HTTP 429');
  observe('en.technical', (await record.innerText()).slice(0, 1200));
  await settle(page);
  await shot(page, 'en-2-technical-details-1280');
  await technical.click();

  // Reload, and switch away and back: the same single row, no new alert.
  const alerts: Record<string, string[]> = { initial: await toasts(page) };
  await page.reload();
  await readRow(page);
  await page.waitForTimeout(3_000);
  alerts['after_reload'] = await toasts(page);
  await page.goto(`${longUrl}?locale=en`);
  await readRow(page);
  await page.locator(`a[href$="/sessions/${quota.sessionId}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${quota.sessionId}`));
  const back = await readRow(page);
  await expect(back.reason).toContainText(QUOTA);
  await page.waitForTimeout(3_000);
  alerts['after_switch_back'] = await toasts(page);
  observe('alerts', alerts);
  observe('en.after_switch_back', back.facts);
  expect(back.facts.rows, 'one failed-reply row in this conversation').toBe(1);
  for (const key of ['after_reload', 'after_switch_back'])
    expect(
      alerts[key]!.filter((text) => text.includes('Provider A') || /Provider error/u.test(text)),
      `${key} raises no alert for the old failure`,
    ).toEqual([]);

  // Phone width in English.
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  const enPhone = await readRow(page);
  observe('en.390', enPhone.facts);
  expect(enPhone.facts.reason_overflows).toBe(false);
  await shot(page, 'en-3-quota-inline-390');

  // Greek, at both widths: the product's words are Greek, the provider's sentence is as sent.
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${quotaUrl}?locale=el`);
  const el = await readRow(page);
  observe('el.1280', el.facts);
  await expect(el.reason).toContainText(QUOTA);
  await settle(page);
  await shot(page, 'el-1-quota-inline-1280');
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  const elPhone = await readRow(page);
  observe('el.390', elPhone.facts);
  expect(elPhone.facts.reason_overflows).toBe(false);
  expect(elPhone.facts.page_overflows).toBe(false);
  await shot(page, 'el-2-quota-inline-390');

  // A long provider sentence wraps in full at phone width.
  await page.goto(`${longUrl}?locale=el`);
  const longRow = await readRow(page);
  observe('el.long.390', longRow.facts);
  await expect(longRow.reason).toContainText(LONG);
  expect(longRow.facts.reason_overflows).toBe(false);
  expect(longRow.facts.page_overflows).toBe(false);
  await longRow.reason.scrollIntoViewIfNeeded();
  await settle(page);
  await shot(page, 'el-3-long-inline-390');
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${longUrl}?locale=en`);
  const longWide = await readRow(page);
  observe('en.long.1280', longWide.facts);
  await expect(longWide.reason).toContainText(LONG);
  await settle(page);
  await shot(page, 'en-4-long-inline-1280');
});
