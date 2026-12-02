import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { frameSettled } from './file-viewer-setup';
import { showWorkbenchList } from './workspace-setup';

const endpoint = `http://127.0.0.1:${process.env['CLIO_FIXTURE_PORT'] ?? '18799'}`;
const draftRoute = '/workspaces/ws_flat_ndp/new';
const h5Path = 'results/water.h5';

const __dirname = dirname(fileURLToPath(import.meta.url));

type Recording = Record<string, { status: number; contentType: string; body: string }>;

/** h5grove responses from the HDF Group data route; see fixtures/hdf5/record_h5grove.py. */
const recorded = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/hdf5/water-h5grove.json'), 'utf8'),
) as Recording;

/** The recorder's key: endpoint, then sorted parameters without `file`. */
function recordingKey(url: URL): string {
  const name = url.pathname.split('/').at(-1) ?? '';
  const params = [...url.searchParams.entries()]
    .filter(([param]) => param !== 'file')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${name}?${new URLSearchParams(params).toString()}`;
}

/**
 * Serve water.h5 from the fixture workspace: advertise the HDF5 data route,
 * list the file among the workspace files and answer the h5grove route from
 * the recording.
 */
async function serveHdf5(page: Page) {
  const calls: string[] = [];
  const problems: string[] = [];
  await page.route(`${endpoint}/v1/capabilities`, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { capabilities: Record<string, unknown> };
    body.capabilities.x_clio_hdf5_viewer = true;
    await route.fulfill({ response, json: body });
  });
  await page.route(`${endpoint}/v1/workspaces/ws_flat_ndp/files*`, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { entries: unknown[] };
    body.entries.push({ path: h5Path, type: 'file', size: 40_960 });
    await route.fulfill({ response, json: body });
  });
  await page.route(`${endpoint}/v1/workspaces/ws_flat_ndp/h5grove/**`, async (route) => {
    const url = new URL(route.request().url());
    const key = recordingKey(url);
    calls.push(key);
    if (url.searchParams.get('file') !== h5Path) problems.push(`wrong file for ${key}`);
    const hit = recorded[key];
    if (!hit) {
      problems.push(`no recording for ${key}`);
      await route.fulfill({ status: 404, json: { message: `no recording for ${key}` } });
      return;
    }
    await route.fulfill({
      status: hit.status,
      contentType: hit.contentType,
      body: Buffer.from(hit.body, 'base64'),
    });
  });
  return { calls, problems };
}

async function openWaterH5(page: Page) {
  await page.goto(draftRoute);
  await showWorkbenchList(page, 'Files');
  // Maximize first: the viewer then mounts once, at full width. h5web starts
  // with its sidebar collapsed in a narrow pane.
  await page.getByRole('button', { name: 'Maximize canvas' }).click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const file = canvas.getByText('water.h5', { exact: true });
  const folder = canvas.getByText('results', { exact: true }).first();
  // Wait for the listing before deciding whether the folder needs expanding.
  await expect(file.or(folder).first()).toBeVisible();
  if (!(await file.isVisible())) await folder.click();
  await file.click();
  // h5web's chunk is large; the frame mounts once it has loaded.
  await expect(page.locator(`iframe[data-hdf5-viewer="${h5Path}"]`)).toBeVisible({
    timeout: 15_000,
  });
  return page.frameLocator(`iframe[data-hdf5-viewer="${h5Path}"]`);
}

test.beforeEach(async ({ page }) => {
  expect((await page.request.post(`${endpoint}/__test/reset`)).ok()).toBe(true);
});

test('opens an HDF5 file in h5web, reading only slices through the app', async ({ page }) => {
  await page.addInitScript((connection) => {
    localStorage.setItem('clio.recent-connections', JSON.stringify([connection]));
  }, endpoint);
  const { calls, problems } = await serveHdf5(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The viewer frame loads its own page and assets; any other request from it
  // would bypass the app's authenticated transport.
  const frameRequests: string[] = [];
  page.on('request', (request) => {
    if (request.frame() !== page.mainFrame()) frameRequests.push(request.url());
  });

  const viewer = await openWaterH5(page);

  // NeXus defaults: the file opens at /entry/results as a line plot of I
  // against q, with units from the file.
  // The frame's Format shows h5web's visualizations as modes; a NeXus line is a plot.
  const modes = page.getByRole('group', { name: 'Show as' });
  await expect(modes.getByRole('button', { name: 'Plot', pressed: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(viewer.getByText('I (counts)').first()).toBeVisible();
  await expect(viewer.getByText('q (1/nm)')).toBeVisible();
  await expect(viewer.locator('canvas').first()).toBeVisible();
  expect(calls).toContain('data?dtype=safe&format=bin&path=%2Fentry%2Fresults%2FI');

  // The default plot opens without expanding the tree to it.
  const entry = viewer.locator('[role="treeitem"][data-path="/entry"]');
  const explorer = page.getByRole('button', { name: 'Explorer' });
  if (!(await entry.isVisible())) await explorer.click();
  await expect(explorer).toHaveAttribute('aria-pressed', 'true');
  await entry.click();
  await viewer.locator('[role="treeitem"][data-path="/entry/image"]').click();
  await expect(modes.getByRole('button', { name: 'Image', pressed: true })).toBeVisible();
  // The frame bar folds the file's facts first when it runs out of room; the
  // file has the maximized canvas to itself, so its shape shows.
  await expect(page.getByText('48 × 48')).toBeVisible();
  await expect.poll(() => calls).toContain('data?dtype=safe&format=bin&path=%2Fentry%2Fimage');

  // Files opens as its tab again; picking the file there returns to its tab,
  // where the user was, not the file root.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('button', { name: 'Restore canvas beside conversation' }).click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const frameElement = page.locator(`iframe[data-hdf5-viewer="${h5Path}"]`);
  const file = canvas.getByText('water.h5', { exact: true });
  await expect(frameElement.or(file).first()).toBeVisible();
  if (!(await frameElement.isVisible())) {
    if (!(await file.isVisible()))
      await canvas.getByText('results', { exact: true }).first().click();
    await file.click();
  }
  await expect(frameElement).toBeVisible({ timeout: 15_000 });
  // Beside the conversation the canvas widens for the file, so the bar may
  // keep the modes; at its narrowest fold they are a checked list in its … menu.
  const toolbar = canvas.getByRole('toolbar', { name: 'File' });
  const actions = toolbar.getByRole('button', { name: 'File actions' });
  await frameSettled(toolbar);
  const shownImage = toolbar
    .getByRole('group', { name: 'Show as' })
    .getByRole('button', { name: 'Image', pressed: true });
  // The canvas can still be widening after the fold settles, moving the modes
  // between the bar and the menu, so each attempt looks in both places.
  await expect(async () => {
    if (await shownImage.isVisible()) return;
    await page.keyboard.press('Escape');
    await actions.click();
    await expect(page.getByRole('menuitemradio', { name: 'Image' })).toHaveAttribute(
      'aria-checked',
      'true',
      { timeout: 1_000 },
    );
  }).toPass({ timeout: 15_000 });
  if ((await actions.getAttribute('aria-expanded')) === 'true') await page.keyboard.press('Escape');

  expect(problems).toEqual([]);
  expect(errors).toEqual([]);
  const origin = new URL(page.url()).origin;
  expect(frameRequests.filter((url) => !url.startsWith(`${origin}/hdf5-viewer/`))).toEqual([]);
});
