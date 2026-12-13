import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { downloadFromFrame } from './file-viewer-setup';
import {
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
 * conversation as one offline HTML file that opens again without CLIO.
 */

registerRealStack();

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
  await page.getByRole('button', { name: 'Conversation menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  const exported = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Download HTML' }).click();
  const archive = await exported;
  expect(archive.suggestedFilename()).toMatch(/\.html$/u);
  const archivePath = (await archive.path())!;
  expect(readFileSync(archivePath, 'utf8')).toContain('Updated the station notes.');

  // It reopens on its own: no CLIO, no network.
  const offline = await browser.newContext({ offline: true });
  const reader = await offline.newPage();
  const fetched: string[] = [];
  reader.on('request', (sent) => {
    if (!/^(file|data|blob|about):/u.test(sent.url())) fetched.push(sent.url());
  });
  await reader.goto(pathToFileURL(archivePath).href);
  await expect(reader.getByText('update the station notes').first()).toBeVisible();
  await expect(reader.getByText('Updated the station notes.').first()).toBeVisible();
  expect(fetched).toEqual([]);
  await offline.close();
});
