import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { agentUrl, apiJson, registerRealStack } from './real-stack';

/*
 * Temporary hosted proof (lives only on its proof branch) that Download
 * marketplace ZIP follows the private-local contents without a reload: empty,
 * the last local item removed, and a first skill created while the library's
 * first catalog read is still in flight (held until after the create, then
 * answered with its pre-create body). Runs before any spec that adds local items.
 */

registerRealStack();

const OUT = join(process.cwd(), 'test-results', 'proof-local-zip');
mkdirSync(OUT, { recursive: true });
const observations: Record<string, unknown> = existsSync(join(OUT, 'observations.json'))
  ? (JSON.parse(readFileSync(join(OUT, 'observations.json'), 'utf8')) as Record<string, unknown>)
  : {};
const observe = (key: string, value: unknown) => {
  observations[key] = value;
  writeFileSync(join(OUT, 'observations.json'), JSON.stringify(observations, null, 2));
};

const greek = (() => {
  const po = readFileSync(new URL('../src/locales/el/messages.po', import.meta.url), 'utf8');
  const table = new Map<string, string>();
  const pattern =
    /^(msgctxt "[^"\n]*"\r?\n)?msgid "((?:[^"\\]|\\.)*)"\r?\nmsgstr "((?:[^"\\]|\\.)*)"/gmu;
  for (const match of po.matchAll(pattern))
    if (!match[1] && match[3]) table.set(match[2]!, match[3]!);
  return table;
})();
type Locale = 'en' | 'el';
const label = (locale: Locale, text: string, name = '') =>
  (locale === 'el' ? (greek.get(text) ?? text) : text).replace('{name}', name);

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => 0))),
  );
}

const isCatalog = (url: string) => {
  const parsed = new URL(url);
  return parsed.origin === new URL(agentUrl).origin && parsed.pathname === '/v1/plugins';
};

interface CatalogRow {
  ref?: string;
  marketplace?: string;
}

async function localRefs(request: APIRequestContext): Promise<string[]> {
  const body = await apiJson<{ plugins?: CatalogRow[] } | CatalogRow[]>(
    request,
    'GET',
    '/v1/plugins',
  );
  const rows = Array.isArray(body) ? body : (body.plugins ?? []);
  return rows.filter((row) => row.marketplace === 'private-local').map((row) => row.ref ?? '');
}

async function userAgents(request: APIRequestContext): Promise<string[]> {
  const body = await apiJson<{ agents?: { ref: string; kind: string }[] }>(
    request,
    'GET',
    '/v1/agents',
  );
  return (body.agents ?? []).filter((agent) => agent.kind === 'user').map((agent) => agent.ref);
}

async function openExtensions(page: Page, locale: Locale): Promise<void> {
  await page.goto(`/settings/plugins?locale=${locale}`);
  await expect(page.locator('[data-segment-value="marketplaces"]:visible').first()).toBeVisible({
    timeout: 45_000,
  });
}

/** Open private-local's Actions menu and read whether Download marketplace ZIP is offered. */
async function downloadItem(page: Page, locale: Locale) {
  await page.locator('[data-segment-value="marketplaces"]:visible').first().click();
  const actions = page
    .getByRole('button', { name: label(locale, 'Actions for {name}', 'private-local') })
    .first();
  await expect(actions).toBeAttached({ timeout: 30_000 });
  // Row actions are revealed by hover or focus; open the menu from the keyboard.
  await actions.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menuitem', { name: label(locale, 'Download marketplace ZIP') });
  await expect(item).toBeVisible();
  return item;
}

async function downloadEnabled(page: Page, locale: Locale): Promise<boolean> {
  const item = await downloadItem(page, locale);
  const enabled = (await item.getAttribute('aria-disabled')) !== 'true';
  await page.keyboard.press('Escape');
  await expect(item).toHaveCount(0);
  return enabled;
}

test('an empty private marketplace and its last removed item offer no ZIP (el)', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const locale = 'el';
  expect(await localRefs(request), 'private-local starts empty').toEqual([]);
  expect(await userAgents(request), 'no user agents yet').toEqual([]);

  await page.setViewportSize({ width: 1280, height: 800 });
  await openExtensions(page, locale);
  const item = await downloadItem(page, locale);
  await expect(item).toHaveAttribute('aria-disabled', 'true');
  await settle(page);
  await shot(page, 'el-1-empty-disabled-1280');
  await page.keyboard.press('Escape');

  // One user agent is the only local item; it is saved by the service, then shown.
  const base = await apiJson<{ agents?: { ref: string; kind: string }[] }>(
    request,
    'GET',
    '/v1/agents',
  );
  const extend = (base.agents ?? []).find((agent) => agent.kind !== 'user');
  expect(extend, 'an installed agent to extend').toBeTruthy();
  const saved = await apiJson<{ ref: string; name?: string }>(request, 'POST', '/v1/agents/user', {
    id: 'zip-probe-agent',
    extends: extend!.ref,
    name: 'ZIP probe agent',
    create_only: true,
  });
  observe('el.user_agent', saved);
  await openExtensions(page, locale);
  await expect.poll(() => downloadEnabled(page, locale), { timeout: 20_000 }).toBe(true);

  // Remove it from Settings > Agents, then return to Extensions inside the app.
  await page
    .getByRole('dialog')
    .getByRole('link', { name: label(locale, 'Agents'), exact: true })
    .first()
    .click();
  const name = saved.name || 'ZIP probe agent';
  const deleteButton = page
    .getByRole('button', { name: label(locale, 'Delete {name}', name) })
    .first();
  await expect(deleteButton).toBeAttached({ timeout: 30_000 });
  // Ask and confirm at phone width; hold the delete so its busy state is visible.
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  // The unrelated protected-execution toast would cover the row at phone width.
  // Closing it must answer the toast only and leave Settings where it was.
  let toastsClosed = 0;
  await page
    .locator('[data-sonner-toast] [data-close-button]')
    .first()
    .waitFor({ state: 'visible', timeout: 10_000 })
    .catch(() => undefined);
  for (let index = 0; index < 5; index += 1) {
    const close = page.locator('[data-sonner-toast] [data-close-button]').first();
    if (!(await close.isVisible().catch(() => false))) break;
    await close.click();
    toastsClosed += 1;
    await page.waitForTimeout(400);
  }
  const settingsAfterToast = {
    toasts_closed: toastsClosed,
    url: new URL(page.url()).pathname,
    dialog_open: await page.getByRole('dialog').first().isVisible(),
    delete_visible: await deleteButton.isVisible(),
  };
  observe('el.settings_after_toast_close', settingsAfterToast);
  expect(settingsAfterToast.dialog_open, 'closing a toast keeps Settings open').toBe(true);
  expect(settingsAfterToast.url).toContain('/settings/');
  await deleteButton.focus();
  await page.keyboard.press('Enter');
  const question = label(locale, 'Delete {name}?', name);
  const confirm = page.getByRole('group', { name: question, exact: true });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('alert')).toHaveText(question);
  const action = confirm.getByRole('button', { name: label(locale, 'Delete'), exact: true });
  await expect(action).toBeVisible();
  await confirm.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  await settle(page);
  await shot(page, 'el-1b-delete-confirm-390');
  const deleteConfirm = {
    question,
    action: await action.textContent(),
    keep: await confirm.getByRole('button').first().textContent(),
    question_clipped: await confirm
      .getByRole('alert')
      .evaluate((node) => node.scrollWidth > node.clientWidth),
    question_lines: await confirm
      .getByRole('alert')
      .evaluate((node) =>
        Math.round(
          node.getBoundingClientRect().height / parseFloat(getComputedStyle(node).lineHeight),
        ),
      ),
    row_overflows: await confirm.evaluate((node) => node.scrollWidth > node.clientWidth + 1),
  };
  observe('el.delete_confirm', deleteConfirm);
  expect(deleteConfirm.question_clipped, 'the whole question is visible').toBe(false);
  expect(deleteConfirm.row_overflows).toBe(false);
  let releaseDelete!: () => void;
  const deleteHeld = new Promise<void>((resolve) => (releaseDelete = resolve));
  const isDelete = (url: URL) => url.pathname.startsWith('/v1/agents/user/');
  await page.route(isDelete, async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    await deleteHeld;
    await route.continue();
  });
  const deleted = page.waitForResponse(
    (response) =>
      response.url().includes('/v1/agents/user/') && response.request().method() === 'DELETE',
  );
  await action.click();
  const busy = confirm.getByRole('button', { name: label(locale, 'Deleting…'), exact: true });
  await expect(busy).toBeVisible();
  await expect(busy).toBeDisabled();
  await settle(page);
  await shot(page, 'el-1c-deleting-busy-390');
  observe('el.delete_busy', { label: await busy.textContent() });
  releaseDelete();
  observe('el.delete_status', (await deleted).status());
  await page.unroute(isDelete);
  await expect(confirm).toHaveCount(0);
  expect(await userAgents(request)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await settle(page);
  await page
    .getByRole('dialog')
    .getByRole('link', { name: label(locale, 'Extensions and connectors'), exact: true })
    .first()
    .click();
  await expect.poll(() => downloadEnabled(page, locale), { timeout: 20_000 }).toBe(false);
  await downloadItem(page, locale);
  await settle(page);
  await shot(page, 'el-2-last-removed-disabled-1280');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  await downloadItem(page, locale);
  await settle(page);
  await shot(page, 'el-2-last-removed-disabled-390');
  await page.keyboard.press('Escape');
});

test('a first skill enables the ZIP right away, even over an in-flight first read (en)', async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);
  const locale = 'en';
  expect(await localRefs(request), 'private-local is still empty').toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Hold the library's first catalog read until the create has answered, then
  // answer it with what the service said before the create.
  const catalogRequests: { at: number; held: boolean }[] = [];
  let created!: () => void;
  const createdSignal = new Promise<void>((resolve) => (created = resolve));
  let held = false;
  const hold: {
    fulfilled?: boolean;
    error?: string;
    private_local_in_body?: boolean;
    released_by?: 'create' | 'timeout';
  } = {};
  const holder = async (route: Route) => {
    if (held) {
      catalogRequests.push({ at: Date.now(), held: false });
      await route.continue();
      return;
    }
    held = true;
    catalogRequests.push({ at: Date.now(), held: true });
    const response = await route.fetch();
    const body = await response.text();
    hold.private_local_in_body = body.includes('"private-local"');
    // After the create, keep holding long enough for the service's plugins.updated
    // event to arrive too, so both refreshes meet this read still in flight.
    hold.released_by = await Promise.race([
      createdSignal.then(() => 'create' as const),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 90_000)),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    try {
      await route.fulfill({ response, body });
      hold.fulfilled = true;
    } catch (error) {
      hold.error = error instanceof Error ? error.message : String(error);
    }
  };
  await page.route((url) => isCatalog(url.toString()), holder);
  page.on('response', (response) => {
    if (response.url().endsWith('/v1/plugins/local') && response.request().method() === 'POST')
      created();
  });
  const order: string[] = [];
  page.on('requestfinished', (finished) => {
    const url = new URL(finished.url());
    if (url.pathname.startsWith('/v1/plugins') || url.pathname.startsWith('/v1/agents'))
      order.push(`${finished.method()} ${url.pathname}`);
  });

  await openExtensions(page, locale);
  await page.locator('[data-segment-value="skills"]:visible').first().click();
  await page
    .getByRole('toolbar', { name: 'Extensions' })
    .getByRole('button', { name: 'Add', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Create a skill' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Name', { exact: true }).fill('zip-stale-probe');
  await dialog.getByLabel('Description', { exact: true }).fill('Synthetic inert probe skill.');
  await dialog.getByLabel('Instructions', { exact: true }).fill('Reply with SYNTHETIC_OK.');
  const post = page.waitForResponse(
    (response) =>
      response.url().endsWith('/v1/plugins/local') && response.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Save to private marketplace' }).click();
  observe('en.create_status', (await post).status());
  const afterCreate = Date.now();
  expect(await localRefs(request)).toEqual(['private-local/zip-stale-probe']);

  // No reload: the library's own menu must offer the download.
  await expect.poll(() => downloadEnabled(page, locale), { timeout: 20_000 }).toBe(true);
  observe('en.enabled_ms_after_create', Date.now() - afterCreate);
  observe('en.catalog_requests', catalogRequests);
  observe('en.hold', hold);
  observe('en.request_order', order);
  expect(hold.released_by, 'the first read was still in flight at the create').toBe('create');
  expect(hold.private_local_in_body, 'the held answer predates the create').toBe(false);
  expect(
    catalogRequests.some((entry) => !entry.held && entry.at >= afterCreate - 5_000),
    'a fresh catalog read followed the create',
  ).toBe(true);

  const item = await downloadItem(page, locale);
  await settle(page);
  await shot(page, 'en-3-skill-enabled-1280');
  const download = page.waitForEvent('download');
  await item.click();
  const file = await download;
  const bytes = readFileSync((await file.path())!);
  observe('en.download', {
    name: file.suggestedFilename(),
    size: bytes.length,
    magic: bytes.subarray(0, 2).toString('latin1'),
    has_skill: bytes.includes(Buffer.from('zip-stale-probe')),
  });
  expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');
  expect(bytes.includes(Buffer.from('zip-stale-probe'))).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  await downloadItem(page, locale);
  await settle(page);
  await shot(page, 'en-3-skill-enabled-390');
  await page.keyboard.press('Escape');

  await page.unroute((url) => isCatalog(url.toString()), holder);
  // Phone settings open on their index; load at desktop width, then narrow.
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExtensions(page, 'el');
  // The phone segment control shows only the active segment, so select Marketplaces first.
  await downloadItem(page, 'el');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  await downloadItem(page, 'el');
  await settle(page);
  await shot(page, 'el-3-skill-enabled-390');
});
