import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { downloadFromFrame } from './file-viewer-setup';
import {
  agentCheckoutPath,
  apiJson,
  closeNotifications,
  conversationLog,
  newConversation,
  scriptModel,
  send,
  showWorkbenchList,
  registerRealStack,
} from './real-stack';

/*
 * The workbench, end to end: the agent changes a real file and the person reviews
 * the change, downloads a workspace file with its exact bytes, and exports the
 * conversation as one offline HTML file that opens again without CLIO, with the pages of its
 * plugins as they were.
 */

registerRealStack();

const SHOTS = process.env['WORKBENCH_SHOTS'];

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('review a change, download exact bytes, export and reopen offline HTML', async ({
  browser,
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Journey workbench', {
    approval_mode: 'bypass',
  });
  const notes = join(conversation.root, 'notes.txt');
  await scriptModel(request, [
    {
      name: 'edit',
      when: { user: 'notes', after_tool: 'fs_write_file' },
      reply: {
        calls: [
          {
            name: 'fs_edit_file',
            arguments: { path: notes, old_string: 'beta', new_string: 'gamma' },
          },
        ],
      },
    },
    {
      name: 'edited',
      when: { user: 'notes', after_tool: 'fs_edit_file' },
      reply: { text: 'Updated the station notes.' },
    },
    {
      name: 'write',
      when: { user: 'notes', step: 0 },
      reply: {
        calls: [{ name: 'fs_write_file', arguments: { path: notes, content: 'alpha\nbeta\n' } }],
      },
    },
  ]);
  const figure = join(conversation.root, 'figure.png');
  copyFileSync(new URL('../tests/fixtures/gallery-sample.png', import.meta.url), figure);

  await page.goto(conversation.url);
  const log = conversationLog(page);
  await send(page, 'update the station notes');
  await expect(log.getByText('Updated the station notes.')).toBeVisible({ timeout: 60_000 });
  expect(readFileSync(notes, 'utf8')).toBe('alpha\ngamma\n');
  await closeNotifications(page);

  // The change opens from the workbench's event list as a diff of the real edit.
  const activity = await showWorkbenchList(page, 'Activity');
  await activity.getByRole('button', { name: 'Activity views', exact: true }).click();
  await page
    .getByRole('menuitemradio', { name: 'Events' })
    .or(page.getByRole('menuitem', { name: 'Events' }))
    .first()
    .click();
  await activity
    .getByRole('button', { name: /Edited notes\.txt/u })
    .first()
    .click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const diff = canvas.locator('[data-slot="diff-view"]').first();
  await expect(diff).toBeVisible();
  await expect(diff).toContainText('gamma');
  await expect(diff).toContainText('beta');

  // A workspace file downloads with exactly the bytes on disk.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'figure.png', exact: true }).click();
  const toolbar = canvas.locator('[data-slot="frame-bar"]').first();
  await expect(toolbar).toBeVisible();
  const saved = await downloadFromFrame(page, toolbar);
  expect(saved.suggestedFilename()).toBe('figure.png');
  expect(sha256(readFileSync((await saved.path())!))).toBe(sha256(readFileSync(figure)));

  // The conversation exports as one HTML file.
  const archivePath = await exportHtml(page);
  expect(readFileSync(archivePath, 'utf8')).toContain('Updated the station notes.');

  // It reopens on its own: no CLIO, no network.
  const { close, fetched, reader } = await openOffline(browser, archivePath);
  // The review itself, and not the plain document that shows when it cannot start.
  const review = reader.locator('[data-slot="archive-conversation-pane"]');
  await expect(review.getByText('update the station notes')).toBeVisible();
  await expect(review.getByText('Updated the station notes.')).toBeVisible();
  expect(fetched).toEqual([]);
  await close();
});

test('an export keeps the plugin pages of its conversation, as they were left', async ({
  browser,
  page,
  request,
}) => {
  // Four views draw in the app, once more for the export, and again offline.
  test.setTimeout(240_000);
  const conversation = await newConversation(request, 'Bench review', { approval_mode: 'bypass' });
  const { marketplace } = await apiJson<{ marketplace: string }>(
    request,
    'POST',
    '/v1/plugins/marketplaces',
    { source: agentCheckoutPath('tests', 'fixtures', 'view_plugin', 'field-lab') },
  );
  await apiJson(request, 'POST', `/v1/plugins/marketplaces/${marketplace}/trust`, {});
  await apiJson(request, 'PATCH', `/v1/sessions/${conversation.sessionId}/agent`, {
    add: ['field-lab'],
  });
  for (const [kind, name] of [
    ['cad', 'bracket.step'],
    ['cad', 'plate.stl'],
    ['hdf5', 'run.h5'],
    ['hdf5', 'raw.h5'],
  ] as const)
    copyFileSync(join(import.meta.dirname, 'fixtures', kind, name), join(conversation.root, name));
  await scriptModel(request, [
    { when: { user: 'dune', after_tool: 'note_down' }, reply: { text: 'The note is kept.' } },
    {
      when: { user: 'dune' },
      reply: { calls: [{ name: 'note_down', arguments: { text: 'The dune is 4 m high.' } }] },
    },
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await send(page, 'note down what you see of the dune');
  await expect(conversationLog(page).getByText('The note is kept.')).toBeVisible();

  // What the person looked at: a part without its pin, a mesh, and a picture inside a file.
  const live = (title: string) =>
    page.frameLocator(`iframe[aria-label="${title}"]`).frameLocator('iframe');
  const open = async (name: string) => {
    await showWorkbenchList(page, 'Files');
    await page.getByRole('treeitem', { name, exact: true }).click();
  };
  await open('bracket.step');
  await expect(live('3D model').getByRole('application')).toBeVisible();
  await live('3D model').getByRole('checkbox', { name: 'Pin' }).click();
  await open('plate.stl');
  await expect(
    live('3D model').getByRole('application', { name: '3D view of plate.stl' }),
  ).toBeVisible();
  await open('run.h5');
  const data = live('Data arrays');
  await expect(data.getByRole('figure', { name: 'energy' })).toBeVisible();
  if (!(await data.getByRole('tree').isVisible()))
    await page.getByRole('button', { name: 'Explorer', exact: true }).click();
  await data.getByRole('treeitem', { name: 'image', exact: true }).click();
  await expect(data.getByRole('figure', { name: 'image' })).toBeVisible();
  const archivePath = await exportHtml(page);

  // Offline each is there again, over what it had read, and says that it is a copy.
  const { close, fetched, reader } = await openOffline(browser, archivePath);
  const errors: string[] = [];
  reader.on('pageerror', (error) => errors.push(error.message));
  const saved = (title: string) => reader.frameLocator(`iframe[aria-label="${title}"]`);
  const copy = reader.locator('[data-slot="saved-copy"]');
  const shot = async (name: string) => {
    if (SHOTS && existsSync(SHOTS)) await reader.screenshot({ path: join(SHOTS, `${name}.png`) });
  };
  await reader.getByRole('tab', { name: 'Field notes', exact: true }).click();
  await expect(saved('Field notes').getByRole('listitem')).toHaveText(['The dune is 4 m high.']);
  await expect(copy).toContainText('Saved copy from');
  await saved('Field notes').getByRole('button', { name: 'Keep it', exact: true }).click();
  await expect(saved('Field notes').locator('#said')).toContainText('saved copy');
  await shot('offline-tab');

  const reopen = async (name: string) => {
    await reader.getByRole('tab', { name: 'Files', exact: true }).click();
    await reader.getByRole('treeitem', { name, exact: true }).click();
  };
  await reopen('bracket.step');
  const part = saved('3D model');
  await expect(part.getByRole('application', { name: '3D view of bracket.step' })).toBeVisible();
  await expect(part.getByRole('checkbox', { name: 'Pin' })).not.toBeChecked();
  await shot('offline-step');
  await reopen('plate.stl');
  await expect(part.getByRole('application', { name: '3D view of plate.stl' })).toBeVisible();
  await reopen('run.h5');
  await expect(saved('Data arrays').getByRole('figure', { name: 'image' })).toBeVisible();
  await expect(copy).toBeVisible();
  await shot('offline-hdf5');
  expect(fetched).toEqual([]);
  expect(errors).toEqual([]);
  await close();
});

/** Export the open conversation as one HTML file, from its menu. */
async function exportHtml(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Conversation menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  const exported = page.waitForEvent('download', { timeout: 90_000 });
  await page.getByRole('menuitem', { name: 'Download HTML' }).click();
  const archive = await exported;
  expect(archive.suggestedFilename()).toMatch(/\.html$/u);
  // Under its own name: without `.html` a browser shows the file's text, not the page.
  const path = test.info().outputPath(archive.suggestedFilename());
  await archive.saveAs(path);
  return path;
}

/** Open an export where there is no network, and keep what it asks one for. */
async function openOffline(browser: Browser, path: string) {
  const offline = await browser.newContext({ offline: true });
  const reader = await offline.newPage();
  const fetched: string[] = [];
  reader.on('request', (sent) => {
    if (!/^(file|data|blob|about):/u.test(sent.url())) fetched.push(sent.url());
  });
  await reader.goto(pathToFileURL(path).href);
  return { close: () => offline.close(), fetched, reader };
}
