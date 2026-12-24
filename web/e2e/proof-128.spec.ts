import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { apiJson, registerRealStack } from './real-stack';

/*
 * Temporary hosted proof for gact-tui #128 on the current Web (lives only on its
 * proof branch). A synthetic Git marketplace is served by a loopback git daemon to a
 * real clio-agent, and the person manages it only through Settings › Extensions ›
 * Marketplaces: a refused source (bad branch, unreachable git and SSH URLs), a fresh
 * form after Cancel, an install pinned to a commit, trust, the details' branch and
 * commit, Reload while pinned, Follow another branch, Reload to its commit, uninstall
 * and a fresh page. Observations and screenshots go to test-results/proof-128.
 */

registerRealStack();

const OUT = join(process.cwd(), 'test-results', 'proof-128');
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
  const pattern = /^msgid "((?:[^"\\]|\\.)*)"\r?\nmsgstr "((?:[^"\\]|\\.)*)"/gmu;
  for (const match of po.matchAll(pattern)) if (match[2]) table.set(match[1]!, match[2]!);
  return table;
})();
type Locale = 'en' | 'el';
const label = (locale: Locale, text: string, name = '') => {
  const source = locale === 'el' ? (greek.get(text) ?? text) : text;
  return source.replace('{name}', name);
};

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'proof 128',
  GIT_AUTHOR_EMAIL: 'proof@example.invalid',
  GIT_COMMITTER_NAME: 'proof 128',
  GIT_COMMITTER_EMAIL: 'proof@example.invalid',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' }).trim();
function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Write the synthetic marketplace at `version` and commit it on the checked-out branch. */
function commitMarketplace(dir: string, name: string, version: string): string {
  write(
    join(dir, 'ai.iowarp.clio', 'marketplace.json'),
    JSON.stringify({ name, version: '1.0.0', description: `Synthetic Git marketplace ${name}` }),
  );
  write(
    join(dir, 'plugins', 'git-probe', 'plugin.json'),
    JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: 'git-probe',
      version,
      description: `Synthetic Git probe plugin ${version}.`,
    }),
  );
  write(
    join(dir, 'plugins', 'git-probe', 'ai.iowarp.clio', 'prompt', 'probe.md'),
    `---\nid: git-probe.domain\nsection: domain\n---\nGIT_PROMPT ${version}.\n`,
  );
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `git-probe ${version}`);
  return git(dir, 'rev-parse', 'HEAD');
}

interface Marketplace {
  name: string;
  trusted: boolean;
  ref?: string;
  pinned?: boolean;
  commit?: string;
  source?: string;
}

async function marketplaces(request: APIRequestContext): Promise<Marketplace[]> {
  return (
    await apiJson<{ marketplaces: Marketplace[] }>(request, 'GET', '/v1/plugins/marketplaces')
  ).marketplaces;
}
async function marketplace(request: APIRequestContext, name: string): Promise<Marketplace> {
  const found = (await marketplaces(request)).find((entry) => entry.name === name);
  expect(found, `${name} is installed`).toBeTruthy();
  return found!;
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

async function toasts(page: Page): Promise<string[]> {
  return page.locator('[data-sonner-toast]:not([data-removed="true"])').allInnerTexts();
}

async function dismissToasts(page: Page, locale: Locale): Promise<void> {
  const open = page.locator('[data-sonner-toast]:not([data-removed="true"])');
  while ((await open.count()) > 0) {
    await open
      .first()
      .getByRole('button', { name: label(locale, 'Close notification') })
      .click();
    await page.waitForTimeout(150);
  }
}

/** Serve `base` over git:// on `port`; the returned stop ends the daemon's whole process tree. */
function serve(base: string, port: number): () => void {
  const child: ChildProcess = spawn(
    'git',
    [
      'daemon',
      '--export-all',
      '--reuseaddr',
      `--base-path=${base}`,
      '--listen=127.0.0.1',
      `--port=${port}`,
      base,
    ],
    { env: gitEnv, stdio: 'ignore' },
  );
  return () => {
    if (child.pid === undefined) return;
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // Already gone.
      }
    } else child.kill();
  };
}

for (const locale of ['en', 'el'] as const) {
  test(`a Git marketplace is managed from the Web (${locale})`, async ({ page, request }) => {
    test.setTimeout(300_000);
    const name = `mkt-git-${locale}`;
    // Each case serves its own folder on its own port, so a retried worker never meets a
    // daemon left by an earlier one.
    const root = mkdtempSync(join(tmpdir(), `clio-proof-128-${locale}-`));
    const sources = join(root, 'sources');
    const port = locale === 'en' ? 19528 : 19529;
    const dir = join(sources, name);
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    const first = commitMarketplace(dir, name, '1.0.0');
    const stop = serve(sources, port);
    test.info().attach('git-daemon', { body: `${sources} on ${port}` });
    try {
      const url = `git://127.0.0.1:${port}/${name}`;
      await expect
        .poll(() => {
          try {
            return git(root, 'ls-remote', url, 'refs/heads/main').split(/\s/)[0];
          } catch {
            return '';
          }
        })
        .toBe(first);
      const width = locale === 'el' ? 390 : 1280;
      await page.setViewportSize({ width, height: locale === 'el' ? 844 : 800 });
      // Narrow widths fold the type tabs to the current one plus a More types menu.
      const openMarketplaces = async () => {
        const segment = page.locator('[data-segment-value="marketplaces"]:visible').first();
        const moreTypes = page.getByRole('button', {
          name: label(locale, 'More types'),
          exact: true,
        });
        await expect(segment.or(moreTypes)).toBeVisible({ timeout: 45_000 });
        if (await segment.isVisible()) await segment.click();
        else {
          await moreTypes.click();
          await page.getByRole('menuitemradio', { name: label(locale, 'Marketplaces') }).click();
        }
      };
      await page.goto(`/settings/plugins?locale=${locale}`);
      await openMarketplaces();

      const dialog = page.getByRole('dialog', { name: label(locale, 'Install a marketplace') });
      const alert = dialog.getByRole('alert');
      const openForm = async () => {
        await page
          .getByRole('button', { name: label(locale, 'Add'), exact: true })
          .first()
          .click();
        await expect(dialog).toBeVisible();
        await settle(page);
      };
      const fill = async (fields: { source: string; ref?: string; commit?: string }) => {
        await dialog.getByLabel(label(locale, 'Source'), { exact: true }).fill(fields.source);
        await dialog.getByLabel(label(locale, 'Branch or tag')).fill(fields.ref ?? '');
        await dialog.getByLabel(label(locale, 'Pinned commit')).fill(fields.commit ?? '');
        await dialog.getByLabel(label(locale, 'Name'), { exact: true }).fill(name);
      };
      const submit = async () => {
        const response = page.waitForResponse(
          (candidate) =>
            candidate.url().endsWith('/v1/plugins/marketplaces') &&
            candidate.request().method() === 'POST',
        );
        await dialog.getByRole('button', { name: label(locale, 'Install'), exact: true }).click();
        return (await response).status();
      };

      // Refused sources stay in the form with the service's reason, and nothing installs.
      const refusals: Record<string, unknown> = {};
      const refused = [
        { key: 'bad-branch', source: url, ref: 'no-such-branch' },
        ...(locale === 'en'
          ? [
              { key: 'unreachable-git', source: `git://127.0.0.1:1/${name}` },
              { key: 'unreachable-ssh', source: `ssh://git@127.0.0.1:1/${name}.git` },
            ]
          : []),
      ];
      await openForm();
      for (const attempt of refused) {
        await fill(attempt);
        const status = await submit();
        await expect(alert).toBeVisible({ timeout: 60_000 });
        refusals[attempt.key] = { status, alert: await alert.innerText() };
        expect(status).toBeGreaterThanOrEqual(400);
        expect((await marketplaces(request)).some((entry) => entry.name === name)).toBe(false);
        await shot(page, `${locale}-1-refused-${attempt.key}-${width}`);
      }
      observe(`${locale}.refusals`, refusals);

      // Cancel, then Add again: a new form, not the last attempt's refusal.
      await dialog.getByRole('button', { name: label(locale, 'Cancel') }).click();
      await expect(dialog).toHaveCount(0);
      await openForm();
      const reopened = {
        source: await dialog.getByLabel(label(locale, 'Source'), { exact: true }).inputValue(),
        alerts: await alert.count(),
        alert: (await alert.count()) ? await alert.innerText() : '',
      };
      observe(`${locale}.reopened`, reopened);
      await shot(page, `${locale}-2-reopened-${width}`);
      expect.soft(reopened.alerts, 'a reopened form shows no earlier refusal').toBe(0);

      // Install pinned to the first commit on main.
      await fill({ source: url, ref: 'main', commit: first });
      expect(await submit()).toBeLessThan(300);
      await expect(dialog).toHaveCount(0, { timeout: 60_000 });
      observe(`${locale}.install.toasts`, await toasts(page));
      await shot(page, `${locale}-3-installed-${width}`);
      await dismissToasts(page, locale);
      const installed = await marketplace(request, name);
      observe(`${locale}.install.api`, installed);
      expect(installed.commit).toBe(first);
      expect(installed.pinned).toBe(true);
      expect(installed.trusted).toBe(false);

      const row = page
        .locator('[data-slot="item-row"]')
        .filter({ has: page.locator('[data-slot="item-row-title"]', { hasText: name }) })
        .first();
      await expect(row).toBeVisible({ timeout: 45_000 });
      await expect(row).toContainText(label(locale, 'Not trusted'));
      const confirmation = (button: string) =>
        page
          .getByRole('dialog')
          .filter({ has: page.getByRole('button', { name: button, exact: true }) })
          // Settings is a dialog too; the confirmation opens above it.
          .last();
      await row.getByRole('button', { name: label(locale, 'Trust {name}', name) }).click();
      const trustDialog = confirmation(label(locale, 'Trust marketplace'));
      await expect(trustDialog).toBeVisible();
      await trustDialog.getByRole('button', { name: label(locale, 'Trust marketplace') }).click();
      await expect.poll(async () => (await marketplace(request, name)).trusted).toBe(true);

      // The details carry the source, the pinned commit and its plugin.
      const trigger = row.locator('[data-slot="item-row-trigger"]');
      await ((await trigger.count()) ? trigger.first() : row).click();
      const pane: Locator = page.locator('[data-slot="detail-pane"]').first();
      await expect(pane).toContainText(url);
      await expect(pane).toContainText(label(locale, 'Pinned commit'));
      await expect(pane).toContainText(first.slice(0, 12));
      await expect(pane).toContainText('git-probe');
      observe(`${locale}.pinned.pane`, await pane.innerText());
      await shot(page, `${locale}-4-pinned-details-${width}`);

      // A new commit on main and a branch `next`; Reload keeps the pin.
      const second = commitMarketplace(dir, name, '2.0.0');
      git(dir, 'switch', '-q', '-c', 'next');
      const third = commitMarketplace(dir, name, '3.0.0');
      git(dir, 'switch', '-q', 'main');
      const reload = async () => {
        const response = page.waitForResponse(
          (candidate) =>
            candidate.url().includes(`/v1/plugins/marketplaces/${name}/update`) &&
            candidate.request().method() === 'POST',
        );
        await pane.getByRole('button', { name: label(locale, 'Reload'), exact: true }).click();
        return (await response).status();
      };
      const pinnedReload = await reload();
      await expect
        .poll(async () => (await toasts(page)).join('\n'))
        .toContain(label(locale, '{name} stays pinned').replace('{name}', name));
      observe(`${locale}.pinned.reload`, {
        status: pinnedReload,
        toasts: await toasts(page),
        api: await marketplace(request, name),
      });
      expect((await marketplace(request, name)).commit).toBe(first);
      await shot(page, `${locale}-5-reload-stays-pinned-${width}`);
      await dismissToasts(page, locale);

      // Follow `next`, then Reload to its commit.
      await pane.getByLabel(label(locale, 'Followed branch')).fill('next');
      await pane.getByRole('button', { name: label(locale, 'Follow branch') }).click();
      await expect
        .poll(async () => {
          const entry = await marketplace(request, name);
          return `${entry.ref}:${entry.pinned}`;
        })
        .toBe('next:false');
      observe(`${locale}.follow.toasts`, await toasts(page));
      await dismissToasts(page, locale);
      const followReload = await reload();
      await expect.poll(async () => (await marketplace(request, name)).commit).toBe(third);
      await expect(pane).toContainText(third.slice(0, 12), { timeout: 30_000 });
      await expect(pane).not.toContainText(label(locale, 'Pinned commit'));
      await expect(pane).toContainText('next');
      observe(`${locale}.follow.reload`, {
        status: followReload,
        toasts: await toasts(page),
        api: await marketplace(request, name),
        pane: await pane.innerText(),
        second,
      });
      await shot(page, `${locale}-6-following-next-${width}`);
      // A changed plugin can wait for the trust step; take it from the same visible control.
      const trustUpdate = pane.getByRole('button', {
        name: label(locale, 'Trust the update from {name}', name),
      });
      if (await trustUpdate.count()) {
        await trustUpdate.first().click();
        const updateDialog = confirmation(label(locale, 'Trust update'));
        await updateDialog.getByRole('button', { name: label(locale, 'Trust update') }).click();
        await expect(trustUpdate).toHaveCount(0);
      }
      await dismissToasts(page, locale);

      // Uninstall from the details' actions; a fresh page does not bring it back.
      await pane.getByRole('button', { name: label(locale, 'Uninstall'), exact: true }).click();
      const uninstallDialog = confirmation(label(locale, 'Uninstall'));
      await expect(uninstallDialog).toBeVisible();
      await shot(page, `${locale}-7-uninstall-confirm-${width}`);
      await uninstallDialog.getByRole('button', { name: label(locale, 'Uninstall') }).click();
      await expect
        .poll(async () => (await marketplaces(request)).some((entry) => entry.name === name))
        .toBe(false);
      await page.reload();
      await openMarketplaces();
      await expect(page.locator('[data-slot="item-row"]').first()).toBeVisible({ timeout: 45_000 });
      await expect(row).toHaveCount(0);
      await shot(page, `${locale}-8-uninstalled-fresh-${width}`);
    } finally {
      stop();
    }
  });
}
