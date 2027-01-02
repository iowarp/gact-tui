import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  agentHeaders,
  agentUrl,
  apiJson,
  composerInput,
  newConversation,
  newSession,
  registerRealStack,
  scriptModel,
  sessionPath,
  showWorkbenchList,
} from './real-stack';

/*
 * What a person attached comes back with the prompt: a picture, a file and a passage they
 * marked in a document are there after the page is started again, go along with the saved
 * prompt to another conversation, and are what the agent is sent. A file deleted meanwhile
 * is named, and the rest can still be sent.
 */

registerRealStack();

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const WORDS = 'Compare the map with the cast';

async function attached(page: Page): Promise<void> {
  const box = page.locator('[data-slot="clio-composer"]');
  await expect(box.getByRole('button', { name: 'Open map.png' })).toBeVisible({ timeout: 30_000 });
  await expect(box.getByRole('button', { name: 'Remove cast.csv' })).toBeVisible();
  await expect(box.getByRole('list', { name: 'Attached comments' })).toContainText(
    'The buoy drifted north',
  );
  await expect(composerInput(page)).toContainText(WORDS);
}

async function takeSaved(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Your prompts', exact: true }).click();
  const row = page.getByRole('option', { name: new RegExp(WORDS, 'u') }).first();
  await expect(row).toContainText('1 picture, 1 file, and 1 comment');
  await row.click();
}

test('a prompt that comes back brings what was attached to it', async ({ page, request }) => {
  // The app is opened four times over.
  test.setTimeout(240_000);
  await scriptModel(request, [], 'Compared.');
  const conversation = await newConversation(request, 'Journey returned prompt');
  writeFileSync(
    join(conversation.root, 'notes.md'),
    '# Notes\n\nThe buoy drifted north on Tuesday.\n\nSalinity stayed flat.\n',
  );
  const other = await newSession(request, conversation.workspaceId, 'Another conversation');
  await page.goto(conversation.url);
  await expect(composerInput(page)).toBeEditable({ timeout: 30_000 });

  await page.locator('input[type="file"][aria-label="Upload files"]').setInputFiles([
    { buffer: PIXEL, mimeType: 'image/png', name: 'map.png' },
    { buffer: Buffer.from('depth,temp\n1,12\n'), mimeType: 'text/csv', name: 'cast.csv' },
  ]);
  const files = await showWorkbenchList(page, 'Files');
  await files.getByText('notes.md').first().click();
  const passage = page.getByText('The buoy drifted north').last();
  await expect(passage).toBeVisible();
  await passage.click({ clickCount: 3 });
  await page
    .getByRole('toolbar', { name: 'Selection actions' })
    .getByRole('button', { name: /^Add to message/u })
    .click();
  await composerInput(page).fill(WORDS);
  await attached(page);

  // CLIO is closed and opened again.
  await page.reload();
  await attached(page);

  // Saved here, taken back in another conversation.
  await composerInput(page).press('Control+s');
  await expect(page.getByRole('list', { name: 'Attached comments' })).toHaveCount(0);
  await page.goto(sessionPath(conversation.workspaceId, other));
  await expect(composerInput(page)).toBeEditable({ timeout: 30_000 });
  await takeSaved(page);
  await attached(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('log', { name: 'Conversation' })).toContainText(WORDS);
  const sent = await apiJson<{ messages: { id: string; role: string }[] }>(
    request,
    'GET',
    `/v1/sessions/${other}/messages`,
  );
  const message = await apiJson<{ parts: { type: string; name?: string }[] }>(
    request,
    'GET',
    `/v1/sessions/${other}/messages/${sent.messages.find(({ role }) => role === 'user')!.id}`,
  );
  expect(message.parts.map(({ name, type }) => name || type)).toEqual(
    expect.arrayContaining(['comment_session', 'map.png', 'cast.csv']),
  );

  // What is gone by then is named; the rest is still there to send.
  const { resources } = await apiJson<{ resources: { id: string; name: string }[] }>(
    request,
    'GET',
    `/v1/workspaces/${conversation.workspaceId}/resources`,
  );
  const cast = resources.find(({ name }) => name === 'cast.csv')!;
  await page.goto(conversation.url);
  await expect(composerInput(page)).toBeEditable({ timeout: 30_000 });
  const removed = await request.delete(
    `${agentUrl}/v1/workspaces/${conversation.workspaceId}/resources/${cast.id}`,
    { headers: agentHeaders },
  );
  expect(removed.ok()).toBe(true);
  await takeSaved(page);
  await expect(page.getByText('cast.csv was deleted from the workspace.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open map.png' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
});
