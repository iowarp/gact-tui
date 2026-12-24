import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  agentUrl,
  apiJson,
  modelJournal,
  newConversation,
  scriptModel,
  registerRealStack,
  type Conversation,
} from './real-stack';

/*
 * Temporary hosted proof for iowarp/clio-agent#1921 (lives only on its proof
 * branch). It drives the real export from the shipped web build against a real
 * clio-agent, with synthetic files that change or disappear after the agent
 * recorded them, a genuine preparation failure and a normal download. Every
 * observation is written to test-results/proof-1921 with screenshots.
 */

registerRealStack();

const OUT = join(process.cwd(), 'test-results', 'proof-1921');
mkdirSync(OUT, { recursive: true });
// Merged across worker restarts (a failed test restarts the worker).
const observations: Record<string, unknown> = existsSync(join(OUT, 'observations.json'))
  ? (JSON.parse(readFileSync(join(OUT, 'observations.json'), 'utf8')) as Record<string, unknown>)
  : {};
const observe = (key: string, value: unknown) => {
  observations[key] = value;
  writeFileSync(join(OUT, 'observations.json'), JSON.stringify(observations, null, 2));
};
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const greek = (() => {
  const po = readFileSync(new URL('../src/locales/el/messages.po', import.meta.url), 'utf8');
  const table = new Map<string, string>();
  const pattern = /^msgid "((?:[^"\\]|\\.)*)"\r?\nmsgstr "((?:[^"\\]|\\.)*)"/gmu;
  for (const match of po.matchAll(pattern)) if (match[2]) table.set(match[1]!, match[2]!);
  return table;
})();
type Locale = 'en' | 'el';
const label = (locale: Locale, text: string) =>
  locale === 'el' ? (greek.get(text) ?? text) : text;

// Which clio-agent this run pairs with: develop (changed files still refuse
// the export) or export-pass (they become manifest omissions).
const AGENT = process.env['PROOF_AGENT'] ?? 'develop';

// Locale-independent: Sonner's own attributes, not translated names.
async function toasts(page: Page): Promise<string[]> {
  return page.locator('[data-sonner-toast]').allInnerTexts();
}

async function closeToasts(page: Page): Promise<void> {
  await expect(async () => {
    const close = page.locator('[data-sonner-toast] [data-close-button]').first();
    if ((await close.count()) > 0) await close.click({ timeout: 1_000 });
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

/** Send from the composer with Enter (its declared shortcut) and see it leave. */
async function sendText(page: Page, text: string, request?: APIRequestContext): Promise<void> {
  const input = page.locator('[role="combobox"][contenteditable="true"]').first();
  await expect(input).toBeEditable({ timeout: 30_000 });
  let attempts = 0;
  await expect(async () => {
    attempts += 1;
    // A slow-clearing composer is not a lost send: never submit the prompt twice.
    if (attempts > 1) {
      if (await page.locator('[role="log"]').getByText(text, { exact: true }).count()) return;
      if (request && (await modelJournal(request)).some((entry) => entry.user.includes(text)))
        return;
    }
    if (!(await input.innerText()).trim()) await input.fill(text);
    await input.press('Enter');
    await expect(input).toHaveText('', { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  if (attempts > 1) observe(`send.attempts.${text}`, attempts);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

/** Ask the agent to write the files, so CLIO records them as artifacts of the session. */
async function recordFiles(
  page: Page,
  request: APIRequestContext,
  conversation: Conversation,
  files: Record<string, string>,
): Promise<void> {
  const names = Object.keys(files);
  await scriptModel(request, [
    ...names.slice(1).map((name, index) => ({
      name: `write-${name}`,
      when: { user: 'station', after_tool: 'fs_write_file', step: index + 1 },
      reply: {
        calls: [
          {
            name: 'fs_write_file',
            arguments: { path: join(conversation.root, name), content: files[name] },
          },
        ],
      },
    })),
    {
      name: 'first',
      when: { user: 'station', step: 0 },
      reply: {
        calls: [
          {
            name: 'fs_write_file',
            arguments: { path: join(conversation.root, names[0]!), content: files[names[0]!] },
          },
        ],
      },
    },
    {
      name: 'done',
      when: { user: 'station', after_tool: 'fs_write_file' },
      reply: { text: 'Wrote the station files.' },
    },
  ]);
  await sendText(page, 'write the station files', request);
  await expect(page.locator('[role="log"]').getByText('Wrote the station files.')).toBeVisible({
    timeout: 60_000,
  });
  // The turn is over when Stop gives way to the submit button. Menus opened
  // before that gain rows (Move to) and shift under the pointer.
  await expect(
    page.locator('form:has([role="combobox"][contenteditable="true"]) button[type="submit"]'),
  ).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(500);
  for (const name of names)
    expect(readFileSync(join(conversation.root, name), 'utf8')).toBe(files[name]);
}

/** Choose Export from the conversation menu, as a person does, and see what happens. */
async function exportFromMenu(
  page: Page,
  locale: Locale,
  withArtifacts: boolean,
): Promise<{ download?: import('@playwright/test').Download; toasts: string[]; url: string }> {
  const menuButton = page.getByRole('button', {
    name: label(locale, 'Conversation menu'),
    exact: true,
  });
  const exportItem = page.getByRole('menuitem', { name: label(locale, 'Export') });
  const artifacts = page.getByRole('menuitemcheckbox', {
    name: new RegExp(label(locale, 'Artifacts'), 'u'),
  });
  const action = page.getByRole('menuitem', {
    name: label(locale, withArtifacts ? 'Download ZIP' : 'Download HTML'),
  });
  // Glide like a hand does, instead of jumping, so the menu sees the path.
  const glideTo = async (target: typeof action) => {
    const box = await target.boundingBox({ timeout: 5_000 });
    if (!box) throw new Error('menu row has no box');
    await page.mouse.move(box.x + Math.min(40, box.width / 2), box.y + box.height / 2, {
      steps: 25,
    });
  };
  await menuButton.click();
  await glideTo(exportItem);
  await exportItem.click();
  await expect(artifacts).toBeVisible({ timeout: 10_000 });
  // Let the submenu finish opening before reaching into it.
  await page.waitForTimeout(400);
  if (withArtifacts) {
    await glideTo(artifacts);
    await page.waitForTimeout(150);
    await artifacts.click({ timeout: 5_000 });
    await page.waitForTimeout(600);
    const pointerOk = await action.isVisible();
    observe(`${locale}.menu.after-pointer-toggle`, {
      downloadVisible: pointerOk,
      checked: await artifacts.getAttribute('aria-checked', { timeout: 1_000 }).catch(() => null),
      menus: await page.getByRole('menu').count(),
    });
    if (!pointerOk) {
      // The same choice by keyboard: reopen Export, tick Artifacts, keep going.
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      if ((await page.getByRole('menu').count()) === 0) await menuButton.click();
      await exportItem.focus({ timeout: 5_000 });
      await page.keyboard.press('ArrowRight');
      await expect(artifacts).toBeVisible({ timeout: 5_000 });
      if ((await artifacts.getAttribute('aria-checked', { timeout: 2_000 })) !== 'true') {
        await artifacts.focus({ timeout: 2_000 });
        await page.keyboard.press('Space');
      }
      await page.waitForTimeout(400);
      observe(`${locale}.menu.after-keyboard-toggle`, {
        downloadVisible: await action.isVisible(),
        checked: await artifacts.getAttribute('aria-checked', { timeout: 1_000 }).catch(() => null),
      });
    }
    await expect(artifacts).toHaveAttribute('aria-checked', 'true', { timeout: 5_000 });
  }
  const download = page.waitForEvent('download', { timeout: 45_000 }).catch(() => undefined);
  if (await action.isVisible()) {
    await glideTo(action);
    await action.click({ timeout: 5_000 });
  } else {
    await action.focus({ timeout: 5_000 });
    await page.keyboard.press('Enter');
  }
  const settled = await Promise.race([
    download,
    expect
      .poll(async () => (await toasts(page)).some((text) => !/…/u.test(text)), {
        timeout: 45_000,
      })
      .toBe(true)
      .then(() => undefined)
      .catch(() => undefined),
  ]);
  // Let a download that follows a toast arrive too.
  const late = settled ?? (await Promise.race([download, page.waitForTimeout(3_000)]));
  return {
    download: late || undefined,
    toasts: await toasts(page),
    url: page.url(),
  };
}

function unzip(archive: string, into: string): string[] {
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { recursive: true });
  if (process.platform === 'win32')
    execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), [
      '-xf',
      archive,
      '-C',
      into,
    ]);
  else execFileSync('unzip', ['-q', archive, '-d', into]);
  return (readdirSync(into, { recursive: true, withFileTypes: true }) as Dirent[])
    .filter((entry) => entry.isFile())
    .map((entry) => relative(into, join(entry.parentPath, entry.name)).split(sep).join('/'));
}

const visualReview = { javascript: '/* probe */', stylesheet: '', snapshot: {} };

for (const locale of ['en', 'el'] as const) {
  test(`changed and missing recorded files export plainly (${locale})`, async ({
    browser,
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const conversation = await newConversation(request, `Export changed ${locale}`, {
      approval_mode: 'bypass',
    });
    await page.goto(`${conversation.url}?locale=${locale}`);
    await recordFiles(page, request, conversation, {
      'notes.txt': 'alpha\nbeta\n',
      'readings.csv': 'station,value\nA,1\n',
      'kept.txt': 'unchanged\n',
    });
    await closeToasts(page);
    const artifacts = await apiJson<unknown>(
      request,
      'GET',
      `/v1/sessions/${encodeURIComponent(conversation.sessionId)}/artifacts`,
    );
    observe(`${locale}.changed.artifacts`, artifacts);

    // After the session: one file is edited, another deleted.
    writeFileSync(join(conversation.root, 'notes.txt'), 'alpha\nedited later\n');
    rmSync(join(conversation.root, 'readings.csv'));

    const result = await exportFromMenu(page, locale, true);
    observe(`${locale}.changed.export`, {
      downloaded: result.download?.suggestedFilename(),
      toasts: result.toasts,
      url: result.url,
    });
    await shot(page, `${locale}-changed-1280`);
    if (result.toasts.length) {
      await page.setViewportSize({ width: 390, height: 844 });
      await shot(page, `${locale}-changed-390`);
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    if (AGENT === 'develop') {
      // This agent still refuses the archive; the person is told why, in context.
      expect(result.download).toBeUndefined();
      expect(result.url).toContain(conversation.sessionId);
      const message = result.toasts.join('\n');
      expect(message).toContain(locale === 'el' ? 'Αποτυχία εξαγωγής σε ZIP' : "Couldn't export");
      expect(message).toContain('recorded artifact bytes changed');
      return;
    }
    // The archive still downloads; the changed and missing files are declared.
    expect(result.download, 'the archive downloads despite changed files').toBeTruthy();
    if (!result.download) return;

    const zipPath = join(OUT, `${locale}-changed.zip`);
    await result.download.saveAs(zipPath);
    const extracted = join(OUT, `${locale}-changed`);
    const files = unzip(zipPath, extracted);
    const manifest = JSON.parse(readFileSync(join(extracted, 'manifest.json'), 'utf8')) as {
      omissions: { reason?: string }[];
      artifacts: unknown[];
    };
    observe(`${locale}.changed.manifest`, {
      files,
      omissions: manifest.omissions,
      artifacts: manifest.artifacts,
    });
    const kept = files.find((file) => file.endsWith('kept.txt'));
    expect.soft(kept, 'the unchanged artifact is in the archive').toBeTruthy();
    if (kept)
      expect(sha256(readFileSync(join(extracted, kept)))).toBe(sha256(Buffer.from('unchanged\n')));
    expect
      .soft(files.some((file) => file.startsWith('effects/') && file.endsWith('notes.txt')))
      .toBe(false);
    const reasons = manifest.omissions.map((omission) => omission.reason);
    expect(reasons).toContain('recorded_bytes_changed');
    expect(reasons.some((reason) => /unavailable/u.test(reason ?? ''))).toBe(true);

    // The archive reopens offline and says which files changed and which are unavailable.
    const offline = await browser.newContext({
      offline: true,
      viewport: { width: 1280, height: 800 },
    });
    const reader = await offline.newPage();
    await reader.goto(`${pathToFileURL(join(extracted, 'index.html')).href}?locale=${locale}`);
    await expect(
      reader.getByRole('main').getByText('write the station files').first(),
    ).toBeVisible();
    await shot(reader, `${locale}-archive-1280`);
    const coverage = reader.locator('[data-slot="archive-coverage-button"]');
    await expect(coverage).toBeVisible();
    {
      await coverage.click();
      await reader.waitForTimeout(500);
      const evidence = reader.locator('[data-slot="archive-omissions"]');
      await expect(evidence).toBeVisible();
      await expect(evidence.locator('[data-omission-kind="changed"]')).toContainText('notes.txt');
      await expect(evidence.locator('[data-omission-kind="unavailable"]')).toContainText(
        'readings.csv',
      );
      await evidence.scrollIntoViewIfNeeded();
      await shot(reader, `${locale}-archive-evidence-1280`);
      observe(`${locale}.changed.evidence`, await reader.locator('main, body').first().innerText());
      await reader.setViewportSize({ width: 390, height: 844 });
      if (await evidence.count()) await evidence.scrollIntoViewIfNeeded();
      await shot(reader, `${locale}-archive-evidence-390`);
      // On a phone the open pocket must take the window, not half of it.
      const phoneWidth = (await evidence.boundingBox())?.width ?? 0;
      observe(`${locale}.archive-evidence-390.width`, phoneWidth);
      expect(phoneWidth).toBeGreaterThan(300);
      await expect(reader.locator('[data-slot="archive-conversation-pane"]')).toBeHidden();
      await reader.setViewportSize({ width: 1280, height: 800 });
      await expect(reader.locator('[data-slot="archive-conversation-pane"]')).toBeVisible();
    }
    // The changed file, opened from the archive, says why its bytes are absent.
    await reader.getByText('notes.txt', { exact: true }).first().click({ timeout: 10_000 });
    const notice = reader.locator('[data-slot="archive-omission-notice"]').first();
    await expect(notice).toBeVisible({ timeout: 10_000 });
    observe(`${locale}.changed.notice`, await notice.innerText());
    await shot(reader, `${locale}-archive-notice-1280`);
    await reader.setViewportSize({ width: 390, height: 844 });
    await expect(notice).toBeVisible();
    await shot(reader, `${locale}-archive-notice-390`);
    await offline.close();
  });
}

test('a genuine preparation failure is reported, then a normal download works (el)', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const conversation = await newConversation(request, 'Export failure el', {
    approval_mode: 'bypass',
  });
  await page.goto(`${conversation.url}?locale=el`);
  await recordFiles(page, request, conversation, { 'notes.txt': 'alpha\n' });
  await closeToasts(page);

  // Fill the service's pending-download slots so preparing another export fails.
  const sid = encodeURIComponent(conversation.sessionId);
  const pending: string[] = [];
  for (let slot = 0; slot < 8; slot += 1) {
    const response = await request.post(`${agentUrl}/v1/sessions/${sid}/export-download`, {
      data: { mode: 'transcript', visual_review: visualReview },
    });
    if (!response.ok()) {
      observe('el.failure.fill', { slot, status: response.status(), body: await response.text() });
      break;
    }
    pending.push(((await response.json()) as { download_path: string }).download_path);
  }
  const refused = await request.post(`${agentUrl}/v1/sessions/${sid}/export-download`, {
    data: { mode: 'transcript', visual_review: visualReview },
  });
  observe('el.failure.api', { status: refused.status(), body: await refused.text() });

  const failed = await exportFromMenu(page, 'el', false);
  observe('el.failure.export', {
    downloaded: failed.download?.suggestedFilename(),
    toasts: failed.toasts,
    url: failed.url,
  });
  await shot(page, 'el-failure-1280');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'el-failure-390');
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(failed.download).toBeUndefined();
  expect(failed.toasts.join('\n')).toContain('Αποτυχία εξαγωγής σε HTML');
  expect(failed.toasts.join('\n')).toContain('Too many pending exports');

  // Free the slots the way a person would: download them.
  for (const path of pending) await request.get(`${agentUrl}${path}`);
  await closeToasts(page);

  const normal = await exportFromMenu(page, 'el', false);
  observe('el.normal.export', {
    downloaded: normal.download?.suggestedFilename(),
    toasts: normal.toasts,
    url: normal.url,
  });
  await shot(page, 'el-normal-1280');
  expect(normal.download).toBeTruthy();
  const html = readFileSync((await normal.download!.path())!, 'utf8');
  expect(normal.download!.suggestedFilename()).toMatch(/\.transcript\.html$/u);
  expect(html).toContain('Wrote the station files.');
  observe('el.normal.bytes', { bytes: Buffer.byteLength(html), sha256: sha256(Buffer.from(html)) });
  // A file that downloads is never reported as a failure.
  await page.waitForTimeout(5_000);
  const after = await toasts(page);
  observe('el.normal.after', after);
  expect(after.join('\n')).not.toContain('Αποτυχία λήψης');
});

test('a ticket that is no longer valid keeps the person in the app (el)', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const conversation = await newConversation(request, 'Export ticket el', {
    approval_mode: 'bypass',
  });
  await page.goto(`${conversation.url}?locale=el`);
  await recordFiles(page, request, conversation, { 'notes.txt': 'alpha\n' });
  await closeToasts(page);
  // Another tab or a retry already used the one-time ticket: the service
  // itself consumes it, then the app's own request reaches the real service.
  let consumed: { status: number; path: string } | undefined;
  await page.route('**/v1/session-export-downloads/**', async (route) => {
    const response = await request.get(route.request().url());
    consumed = { status: response.status(), path: new URL(route.request().url()).pathname };
    await route.continue();
  });
  const before = page.url();
  const result = await exportFromMenu(page, 'el', false);
  await page.waitForTimeout(2_000);
  const after = await toasts(page);
  observe('el.ticket', {
    consumed,
    before,
    after: page.url(),
    downloaded: result.download?.suggestedFilename(),
    toasts: after,
  });
  await shot(page, 'el-used-ticket-1280');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'el-used-ticket-390');
  expect(consumed?.status).toBe(200);
  expect(page.url()).toBe(before);
  expect(result.download).toBeUndefined();
  expect(after.join('\n')).toContain('Αποτυχία λήψης');
  // Cross-origin, the served body is unreadable; same-origin it is quoted.
  expect(after.join('\n')).toMatch(
    /Η υπηρεσία δεν έστειλε το αρχείο|Export download expired or was already used/u,
  );
});
