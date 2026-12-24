import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiJson, registerRealStack } from './real-stack';

/*
 * Temporary hosted proof for the combined Web pin (lives only on its proof
 * branch). A synthetic folder marketplace with an agent blueprint is added to a
 * real clio-agent; the person trusts it, and later its agent-only update,
 * through the visible Trust controls. Folder marketplaces offer no branch.
 * Observations and screenshots go to test-results/proof-marketplace.
 */

registerRealStack();

const OUT = join(process.cwd(), 'test-results', 'proof-marketplace');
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

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function writeFolderMarketplace(root: string, name: string, agentVersion: string): void {
  write(
    join(root, 'ai.iowarp.clio', 'marketplace.json'),
    JSON.stringify({ name, version: '1.0.0', description: 'Synthetic folder marketplace' }),
  );
  write(
    join(root, 'plugins', 'folder-probe', 'plugin.json'),
    JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: 'folder-probe',
      version: '1.0.0',
      description: 'Synthetic folder probe plugin.',
    }),
  );
  write(
    join(root, 'plugins', 'folder-probe', 'ai.iowarp.clio', 'prompt', 'probe.md'),
    '---\nid: folder-probe.domain\nsection: domain\n---\nFOLDER_PROMPT_STABLE.\n',
  );
  write(
    join(root, 'agents', 'folder-analyst.py'),
    [
      '"""Synthetic folder-backed analyst blueprint."""',
      'from clio import Agent',
      '',
      'class FolderAnalyst(Agent):',
      '    id = "folder-analyst"',
      `    version = "${agentVersion}"`,
      '    name = "Folder Analyst"',
      `    role = "Folder analyst ${agentVersion}"`,
      `    description = "Synthetic blueprint ${agentVersion}."`,
      '    plugins = Agent.plugins + ["folder-probe"]',
      '',
    ].join('\n'),
  );
}

interface Marketplace {
  name: string;
  trusted: boolean;
  agents_pending_trust?: boolean;
}

async function marketplace(request: APIRequestContext, name: string): Promise<Marketplace> {
  const body = await apiJson<{ marketplaces: Marketplace[] }>(
    request,
    'GET',
    '/v1/plugins/marketplaces',
  );
  const found = body.marketplaces.find((entry) => entry.name === name);
  expect(found, `${name} is installed`).toBeTruthy();
  return found!;
}

for (const locale of ['en', 'el'] as const) {
  test(`folder marketplace and agent update are trusted from the visible controls (${locale})`, async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const name = `mkt-folder-${locale}`;
    const root = mkdtempSync(join(tmpdir(), `clio-${name}-`));
    writeFolderMarketplace(root, name, '1.0.0');
    await apiJson(request, 'POST', '/v1/plugins/marketplaces', { source: root, name });
    observe(`${locale}.installed`, await marketplace(request, name));
    expect((await marketplace(request, name)).trusted).toBe(false);

    // Let layout and the dialog's transitions settle after a resize before a shot or measurement.
    const resize = async (width: number, height: number) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(() =>
        Promise.all(
          document.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
        ),
      );
      await expect
        .poll(async () => {
          const box = await page.getByRole('dialog').first().boundingBox();
          return box !== null && box.x >= 0 && box.x + box.width <= width + 1;
        })
        .toBe(true);
    };
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/settings/plugins?locale=${locale}`);
    await page.locator('[data-segment-value="marketplaces"]').first().click();
    const row = page
      .locator('[data-slot="item-row"]')
      .filter({ has: page.locator('[data-slot="item-row-title"]', { hasText: name }) })
      .first();
    await expect(row).toBeVisible({ timeout: 45_000 });
    await expect(row).toContainText(label(locale, 'Not trusted'));
    await shot(page, `${locale}-1-untrusted-1280`);

    // Settings is itself a dialog, so each confirmation is found by its own button.
    const confirmation = (button: string) =>
      page.getByRole('dialog').filter({ has: page.getByRole('button', { name: button }) });

    // First trust: the row's visible Trust control and its confirmation.
    await row.getByRole('button', { name: label(locale, 'Trust {name}', name) }).click();
    const trustDialog = confirmation(label(locale, 'Trust marketplace'));
    await expect(trustDialog).toBeVisible();
    await shot(page, `${locale}-2-trust-dialog-1280`);
    await trustDialog.getByRole('button', { name: label(locale, 'Trust marketplace') }).click();
    await expect.poll(async () => (await marketplace(request, name)).trusted).toBe(true);
    await expect(row).not.toContainText(label(locale, 'Not trusted'));

    // A folder marketplace has no branch to follow.
    const trigger = row.locator('[data-slot="item-row-trigger"]');
    await ((await trigger.count()) ? trigger.first() : row).click();
    const pane = page.locator('[data-slot="detail-pane"]').first();
    await expect(pane).toContainText(name);
    await expect(pane.getByRole('button', { name: label(locale, 'Follow branch') })).toHaveCount(0);
    observe(`${locale}.folder.pane`, await pane.innerText());
    await shot(page, `${locale}-3-trusted-folder-1280`);

    // Only the agent blueprint changes: the reload waits for trust.
    writeFolderMarketplace(root, name, '2.0.0');
    const updated = page.waitForResponse(
      (response) =>
        response.url().includes(`/v1/plugins/marketplaces/${name}/update`) &&
        response.request().method() === 'POST',
    );
    // With the pane open the list is names only; the pane carries this marketplace's Reload.
    await expect(
      row.getByRole('button', { name: label(locale, 'Reload {name}', name) }),
    ).toHaveCount(0);
    await pane.getByRole('button', { name: label(locale, 'Reload'), exact: true }).click();
    observe(`${locale}.reload.status`, (await updated).status());
    await expect
      .poll(async () => (await marketplace(request, name)).agents_pending_trust)
      .toBe(true);
    const waiting = label(locale, 'Agents wait for trust');
    await expect(pane).toContainText(waiting);
    await expect(pane.locator('[data-slot="trust-banner"]')).toHaveCount(1);
    await expect(
      pane.getByRole('button', { name: label(locale, 'Trust the update from {name}', name) }),
    ).toBeVisible();
    observe(`${locale}.waiting.pane`, await pane.innerText());
    await shot(page, `${locale}-4-agent-update-waits-1280`);
    await resize(390, 844);
    await shot(page, `${locale}-4-agent-update-waits-390`);
    await resize(1280, 800);

    // Back in the full list the row says the same and offers the same Trust.
    await pane.getByRole('button', { name: label(locale, 'Close details') }).click();
    await expect(pane).toHaveCount(0);
    await expect(row).toContainText(waiting);
    const unclipped = async () => {
      // The row's hover/focus actions sit over its status (shared ItemRow behaviour, and Close
      // details returns focus to the row); read the status as a resting row shows it.
      await page.mouse.move(640, 20);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(row.getByText(waiting).first()).toBeVisible();
      return row
        .getByText(waiting)
        .first()
        .evaluate((element) => {
          const box = element as HTMLElement;
          const rect = box.getBoundingClientRect();
          const top = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
          return {
            scroll: box.scrollWidth,
            client: box.clientWidth,
            uncovered: Boolean(top && (box === top || box.contains(top) || top.contains(box))),
          };
        });
    };
    const wide = await unclipped();
    observe(`${locale}.status.wide`, wide);
    expect(wide.scroll, 'the status is shown in full at 1280').toBeLessThanOrEqual(wide.client);
    expect(wide.uncovered, 'nothing covers the status at 1280').toBe(true);
    await shot(page, `${locale}-5-row-waits-1280`);
    await resize(390, 844);
    const narrow = await unclipped();
    observe(`${locale}.status.width`, { wide, narrow });
    expect(narrow.scroll, 'the status is shown in full at 390').toBeLessThanOrEqual(narrow.client);
    expect(narrow.uncovered, 'nothing covers the status at 390').toBe(true);
    await shot(page, `${locale}-5-row-waits-390`);
    await resize(1280, 800);
    await row
      .getByRole('button', { name: label(locale, 'Trust the update from {name}', name) })
      .click();
    const updateDialog = confirmation(label(locale, 'Trust update'));
    await expect(updateDialog).toBeVisible();
    await shot(page, `${locale}-6-trust-update-dialog-1280`);
    await updateDialog.getByRole('button', { name: label(locale, 'Trust update') }).click();
    await expect
      .poll(async () => (await marketplace(request, name)).agents_pending_trust)
      .toBe(false);
    await expect(row).not.toContainText(waiting);
    await expect(
      row.getByRole('button', { name: label(locale, 'Reload {name}', name) }),
    ).toBeVisible();
    await ((await trigger.count()) ? trigger.first() : row).click();
    await expect(pane).toContainText(name);
    await expect(pane.locator('[data-slot="trust-banner"]')).toHaveCount(0);
    observe(`${locale}.after-trust`, await marketplace(request, name));
    await shot(page, `${locale}-7-agent-update-trusted-1280`);
  });
}
