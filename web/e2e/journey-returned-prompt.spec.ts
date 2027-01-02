import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  apiJson,
  composerInput,
  conversationLog,
  newConversation,
  newSession,
  registerRealStack,
  scriptModel,
  sessionPath,
  showWorkbenchList,
} from './real-stack';

/*
 * A person attaches a picture and a comment on a document, leaves before sending, and finds
 * both when they come back, after the page was started again. The message they then send
 * holds both.
 */

registerRealStack();

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const WORDS = 'Compare the map with the notes';

test('a picture and a comment wait with the prompt and are sent with it', async ({
  page,
  request,
}) => {
  await scriptModel(request, [], 'Compared.');
  const { root, sessionId, url, workspaceId } = await newConversation(request, 'Returned prompt');
  writeFileSync(join(root, 'notes.md'), '# Notes\n\nThe buoy drifted north on Tuesday.\n');
  const other = await newSession(request, workspaceId, 'Another conversation');
  await page.goto(url);

  const files = await showWorkbenchList(page, 'Files');
  await files.getByText('notes.md').first().click();
  // Three clicks take the whole paragraph, the document's last one.
  await page.getByText('The buoy drifted north').last().click({ clickCount: 3 });
  await page
    .getByRole('toolbar', { name: 'Selection actions' })
    .getByRole('button', { name: /^Add to message/u })
    .click();
  await page
    .locator('input[type="file"][aria-label="Upload files"]')
    .setInputFiles({ buffer: PIXEL, mimeType: 'image/png', name: 'map.png' });
  await composerInput(page).fill(WORDS);

  await page.goto(sessionPath(workspaceId, other));
  await expect(composerInput(page)).toBeEditable({ timeout: 30_000 });
  await expect(page.getByText(WORDS)).toHaveCount(0);
  await page.goBack();
  await expect(composerInput(page)).toContainText(WORDS, { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Open map.png' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Attached comments' })).toContainText(
    'The buoy drifted north',
  );

  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(conversationLog(page).getByText(WORDS)).toBeVisible();
  const { messages } = await apiJson<{ messages: { id: string; role: string }[] }>(
    request,
    'GET',
    `/v1/sessions/${sessionId}/messages`,
  );
  const sent = await apiJson<{
    parts: { type: string; name?: string; metadata?: Record<string, { kind?: string }> }[];
  }>(
    request,
    'GET',
    `/v1/sessions/${sessionId}/messages/${messages.find(({ role }) => role === 'user')!.id}`,
  );
  expect(sent.parts.find(({ type }) => type === 'resource_ref')?.name).toBe('map.png');
  expect(
    sent.parts.find(({ type }) => type === 'comment_session')?.metadata?.comment_session?.kind,
  ).toBe('file-passage');
});
