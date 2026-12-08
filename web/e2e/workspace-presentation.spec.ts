import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { downloadFromFrame } from './file-viewer-setup';
import { showWorkbenchList } from './workspace-setup';

const endpoint = `http://127.0.0.1:${process.env['CLIO_FIXTURE_PORT'] ?? '18799'}`;

test.beforeEach(async ({ page }) => {
  await page.request.post(`${endpoint}/__test/reset`);
  await page.addInitScript((value) => {
    localStorage.setItem('clio.recent-connections', JSON.stringify([value]));
    localStorage.setItem('theme', 'light');
  }, endpoint);
});

for (const width of [1280, 1600]) {
  test(`an HTML file opens in the shared browser by its path at ${width}px`, async ({
    page,
  }, testInfo) => {
    const name = 'report.html';
    const html = '<h1>Fixture report</h1><script>window.__htmlPreviewRan = true;</script>';
    const opened: unknown[] = [];
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/v1/workspaces/ws_flat_ndp/files?*', (route) =>
      route.fulfill({
        json: { entries: [{ path: name, type: 'file', size: html.length }], truncated: false },
      }),
    );
    await page.route('**/v1/workspaces/ws_flat_ndp/files/read?*', (route) =>
      route.fulfill({ contentType: 'text/html', body: html }),
    );
    await page.route('**/v1/sessions/sess_flat_ndp/browser/pages', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      opened.push(route.request().postDataJSON());
      return route.fulfill({
        status: 422,
        json: { detail: 'browser not available in the fixture' },
      });
    });
    await page.goto('/workspaces/ws_flat_ndp/sessions/sess_flat_ndp');
    await expect(page.getByRole('log', { name: 'Conversation', exact: true })).toBeVisible();
    await showWorkbenchList(page, 'Files');
    await page.getByRole('treeitem', { name, exact: true }).click();
    await expect.poll(() => opened).toEqual([{ path: name }]);
    const viewer = page
      .getByRole('complementary', { name: 'Workspace canvas' })
      .locator('[data-slot="file-viewer"]');
    await expect(viewer).toHaveCount(1);
    await expect(viewer.locator('iframe')).toHaveCount(0);
    await expect(
      viewer.getByRole('button', { name: 'Open in browser', exact: true }),
    ).toBeVisible();
    await expect(viewer.locator('[data-language="html"]')).toContainText(
      '__htmlPreviewRan = true;',
    );
    await page.screenshot({ path: testInfo.outputPath(`html-in-browser-${width}.png`) });
  });
}

test('an unsupported workspace file downloads its original from the frame and the state', async ({
  page,
}, testInfo) => {
  const bytes = Buffer.from([137, 72, 68, 70, 13, 10, 26, 10]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/v1/workspaces/ws_flat_ndp/files?*', (route) =>
    route.fulfill({
      json: { entries: [{ path: 'run.h5', type: 'file', size: bytes.length }], truncated: false },
    }),
  );
  await page.route('**/v1/workspaces/ws_flat_ndp/files/read?*', (route) =>
    route.fulfill({ contentType: 'application/octet-stream', body: bytes }),
  );
  await page.goto('/workspaces/ws_flat_ndp/sessions/sess_flat_ndp');
  // The loading shell has its own canvas toggle; wait for the conversation.
  await expect(page.getByRole('log', { name: 'Conversation', exact: true })).toBeVisible();
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'run.h5', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Workspace file preview', exact: true });
  await expect(preview.getByLabel('Location', { exact: true })).toContainText('run.h5');
  await expect(preview.getByText('run.h5', { exact: true })).toHaveCount(1);
  const state = preview.locator('[data-slot="state-view"][data-kind="no-preview"]');
  await expect(state).toContainText('.h5');
  await expect(preview.locator('[data-slot="frame-bar"]')).toHaveCount(1);
  const downloaded = await downloadFromFrame(page, preview);
  expect(downloaded.suggestedFilename()).toBe('run.h5');
  expect(await readFile((await downloaded.path())!)).toEqual(bytes);
  // The state body offers the same original download, so it is never a dead end.
  const fromState = page.waitForEvent('download');
  await state.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await fromState).suggestedFilename()).toBe('run.h5');
  await page.screenshot({ path: testInfo.outputPath('unsupported-file-shared-toolbar.png') });
});
