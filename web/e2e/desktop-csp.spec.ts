import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { conversationLog, newConversation, produceA2ui, registerRealStack } from './real-stack';

/*
 * The desktop shell's Content Security Policy, enforced in Chromium against the real
 * agent: an attachment uploads without fetching a blob: URL, and a map surface loads
 * its basemap tiles.
 */

registerRealStack();

const __dirname = dirname(fileURLToPath(import.meta.url));

function desktopCsp(): string {
  const conf = JSON.parse(
    readFileSync(resolve(__dirname, '../../desktop/src-tauri/tauri.conf.json'), 'utf8'),
  ) as { app: { security: { csp: string } } };
  return conf.app.security.csp;
}

/**
 * Apply a CSP before the app's own scripts run, as the desktop webview does. A <meta>
 * CSP enforces connect-src and img-src like a header; it is inserted as <head>'s first
 * child the moment the parser creates <head>.
 */
async function enforceCsp(page: Page, csp: string): Promise<void> {
  await page.addInitScript((cspValue) => {
    (window as unknown as { __cspViolations: string[] }).__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
        `${event.violatedDirective}: ${event.blockedURI}`,
      );
    });
    const insertMeta = () => {
      if (!document.head) return false;
      const meta = document.createElement('meta');
      meta.httpEquiv = 'Content-Security-Policy';
      meta.content = cspValue;
      document.head.insertBefore(meta, document.head.firstChild);
      return true;
    };
    if (!insertMeta()) {
      const observer = new MutationObserver(() => {
        if (insertMeta()) observer.disconnect();
      });
      observer.observe(document.documentElement ?? document, { childList: true, subtree: true });
    }
  }, csp);
}

async function violations(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
  );
}

test('an attachment uploads under a CSP that forbids fetching blob: URLs', async ({
  page,
  request,
}) => {
  // The upload must never depend on fetching a blob: object URL, so blob: is removed
  // from connect-src even though the shipped policy allows it.
  const csp = desktopCsp()
    .split(';')
    .map((directive) => directive.trim())
    .filter(Boolean)
    .map((directive) =>
      directive.startsWith('connect-src')
        ? directive
            .split(/\s+/u)
            .filter((token) => token !== 'blob:')
            .join(' ')
        : directive,
    )
    .join('; ');
  expect(csp.match(/connect-src[^;]*/u)?.[0]).not.toContain('blob:');
  await enforceCsp(page, csp);
  const conversation = await newConversation(request, 'Journey attachment CSP');
  await page.goto(conversation.url);
  // Attach as a person does: the control is enabled once the composer is ready, and
  // with connected data on offer it opens a menu whose first choice uploads files.
  const attach = page.getByRole('button', { name: 'Attach files' });
  await expect(attach).toBeEnabled({ timeout: 30_000 });
  await attach.click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Upload files…' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'evidence.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('station coverage notes'),
  });
  await expect(page.getByRole('img', { name: /Attachment status: Ready/iu })).toBeVisible({
    timeout: 30_000,
  });
  expect(await violations(page)).toEqual([]);
});

// A 1x1 PNG: any valid image lets the map finish a tile.
const TILE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const WORKSPACE_CATALOG = 'https://iowarp.ai/a2ui/catalogs/clio-workspace/v1';

test('a map surface loads its basemap tiles under the desktop CSP', async ({ page, request }) => {
  const tiles: string[] = [];
  // Tiles are answered locally; the browser checks the CSP before a request gets here.
  await page.route('https://tile.openstreetmap.org/**', async (route) => {
    tiles.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'image/png', body: TILE_PNG });
  });
  await enforceCsp(page, desktopCsp());
  const conversation = await newConversation(request, 'Journey map CSP');
  await produceA2ui(request, conversation.sessionId, [
    {
      version: 'v0.9.1',
      createSurface: { surfaceId: 'journey-map', catalogId: WORKSPACE_CATALOG },
    },
    {
      version: 'v0.9.1',
      updateComponents: {
        surfaceId: 'journey-map',
        components: [
          { id: 'root', component: 'Column', children: ['map'] },
          {
            id: 'map',
            component: 'clio.map.v1',
            title: 'Nearest GNSS stations',
            accessibility: {
              label: 'Nearest GNSS stations',
              description: 'Three stations near Palm Springs, California',
            },
            points: [
              { id: 'PSAP', label: 'PSAP', latitude: 33.823, longitude: -116.549 },
              { id: 'SGPS', label: 'SGPS', latitude: 33.744, longitude: -116.71 },
              { id: 'COTD', label: 'COTD', latitude: 33.732, longitude: -116.386 },
            ],
          },
        ],
      },
    },
  ]);
  await page.goto(conversation.url);
  const map = conversationLog(page).getByRole('group', { name: 'Nearest GNSS stations' });
  await expect(map).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => tiles.length, { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(map.getByText('The map tiles could not be loaded.')).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
});
