import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  apiJson,
  closeNotifications,
  composerInput,
  conversationLog,
  modelJournal,
  newConversation,
  newSession,
  scriptModel,
  send,
  sessionPath,
  registerRealStack,
  type ScriptRule,
} from './real-stack';

/*
 * A person's conversation, end to end against the real agent: a streamed reply,
 * a stop that keeps the reply from ever landing, a rewind, a branch, a reload and
 * a switch between conversations. Only the model's words are scripted.
 */

registerRealStack();

const LATE = 'This late reply must never appear.';
const rules: ScriptRule[] = [
  { name: 'slow', when: { user: 'slow' }, reply: { text: LATE, delay_s: 8 } },
  { name: 'echo', when: { user: 'echo' }, reply: { text: 'Reply to {{user}}.' } },
];

/** A reply's own actions appear when a hover-capable pointer first rests on it. */
async function replyAction(page: Page, replyText: string, action: string): Promise<void> {
  const log = conversationLog(page);
  // Text blocks inside a row carry the message id too; the row is the outermost.
  const row = log
    .locator('[data-message-id]:not([data-message-id] [data-message-id])')
    .filter({ hasText: replyText })
    .last();
  await row.hover();
  await row.getByRole('button', { name: action, exact: true }).click();
}

test('stream, stop, rewind, branch, reload and switch conversations', async ({ page, request }) => {
  await scriptModel(request, rules);
  const first = await newConversation(request, 'Journey conversation');
  await page.goto(first.url);
  const log = conversationLog(page);

  await send(page, 'echo alpha');
  await expect(log.getByText('Reply to echo alpha.')).toBeVisible({ timeout: 60_000 });

  // Stop while the model is still answering: the turn says why it ended, and the
  // reply the model sends afterwards never reaches the transcript.
  await send(page, 'slow beta');
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeVisible();
  await expect
    .poll(async () => (await modelJournal(request)).some((entry) => entry.rule === 'slow'))
    .toBe(true);
  await stop.click();
  await expect(log.getByText('Reply cancelled', { exact: true })).toBeVisible();
  await page.waitForTimeout(10_000);
  await expect(log).not.toContainText(LATE);

  await send(page, 'echo gamma');
  await expect(log.getByText('Reply to echo gamma.')).toBeVisible({ timeout: 60_000 });
  await closeNotifications(page);

  // Rewind to the first reply: everything after it leaves the conversation.
  await replyAction(page, 'Reply to echo alpha.', 'Rewind to here');
  const dialog = page.getByRole('alertdialog', { name: 'Rewind this conversation?' });
  await dialog.getByRole('button', { name: 'Remove later messages', exact: true }).click();
  await expect(log.getByText('Reply to echo gamma.')).toHaveCount(0);
  await expect(log).not.toContainText('slow beta');
  await expect(log.getByText('Reply to echo alpha.')).toBeVisible();

  // Branch from the same reply into a new conversation that carries it.
  const forked = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/fork'),
  );
  await replyAction(page, 'Reply to echo alpha.', 'Fork into a new conversation');
  const branch = (await (await forked).json()) as { id: string };
  expect(branch.id).not.toBe(first.sessionId);
  await expect(page).toHaveURL(new RegExp(`/sessions/${branch.id}$`));
  await expect(
    page.getByRole('heading', { level: 1, name: 'Journey conversation (fork)' }),
  ).toBeVisible();
  await expect(log.getByText('Reply to echo alpha.')).toBeVisible();
  await send(page, 'echo delta');
  await expect(log.getByText('Reply to echo delta.')).toBeVisible({ timeout: 60_000 });

  // A reload restores the branch exactly as it was.
  await page.reload();
  await expect(log.getByText('Reply to echo alpha.')).toBeVisible();
  await expect(log.getByText('Reply to echo delta.')).toBeVisible();

  // Switching conversations shows each one's own messages.
  const other = await newSession(request, first.workspaceId, 'Journey other conversation');
  await page.goto(sessionPath(first.workspaceId, other));
  await send(page, 'echo epsilon');
  await expect(log.getByText('Reply to echo epsilon.')).toBeVisible({ timeout: 60_000 });
  await closeNotifications(page);

  await page.locator(`a[href$="/sessions/${first.sessionId}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${first.sessionId}$`));
  await expect(log.getByText('Reply to echo alpha.')).toBeVisible();
  await expect(log).not.toContainText('Reply to echo epsilon.');
  await expect(log).not.toContainText('Reply to echo delta.');

  await page.locator(`a[href$="/sessions/${other}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${other}$`));
  await expect(log.getByText('Reply to echo epsilon.')).toBeVisible();
  await expect(log).not.toContainText('Reply to echo alpha.');
});

/*
 * A person sees that a message they sent was wrong: they edit it in its place, are told once
 * what goes, and the conversation continues from the edited message, here and after a reload.
 * When the send fails after the rewind, their words are in the message box.
 */
test('edit a sent message and send it in its place', async ({ page, request }) => {
  await scriptModel(request, rules);
  const { url } = await newConversation(request, 'Journey editing');
  await page.goto(url);
  const log = conversationLog(page);
  for (const word of ['alpha', 'beta', 'gamma']) {
    await send(page, `echo ${word}`);
    await expect(log.getByText(`Reply to echo ${word}.`)).toBeVisible({ timeout: 60_000 });
  }

  const edit = async (sent: string, text: string) => {
    await log.getByText(sent, { exact: true }).hover();
    const row = log
      .locator('[data-message-id]:not([data-message-id] [data-message-id])')
      .filter({ has: page.getByText(sent, { exact: true }) });
    await row.getByRole('button', { name: 'Edit message', exact: true }).click();
    const editor = log.getByRole('textbox', { name: 'Edit message' });
    await expect(editor).toHaveValue(sent);
    await editor.fill(text);
    await editor.press('Enter');
    return editor;
  };
  const question = page.getByRole('alertdialog', { name: 'Send the edited message?' });

  // Declined, nothing changes: the question, then the editor, are left as they came.
  const editor = await edit('echo beta', 'echo delta');
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor.press('Escape');
  await expect(log.getByText('echo beta', { exact: true })).toBeVisible();
  await expect(log.getByText('Reply to echo gamma.')).toBeVisible();

  await edit('echo beta', 'echo delta');
  await question.getByRole('button', { name: 'Remove and send', exact: true }).click();
  await expect(log.getByText('Reply to echo delta.')).toBeVisible({ timeout: 60_000 });
  await page.reload();
  await expect(log.getByText('Reply to echo delta.')).toBeVisible();
  await expect(log.getByText('Reply to echo alpha.')).toBeVisible();
  await expect(log).not.toContainText('echo beta');
  await expect(log).not.toContainText('echo gamma');

  // The conversation is rewound and the service then refuses the message.
  await page.route('**/v1/sessions/*/messages', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue(),
  );
  await edit('echo delta', 'echo epsilon');
  await question.getByRole('button', { name: 'Remove and send', exact: true }).click();
  await expect(page.getByText('Message was not sent', { exact: true })).toBeVisible();
  await expect(composerInput(page)).toHaveText('echo epsilon');
  await page.unroute('**/v1/sessions/*/messages');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(log.getByText('Reply to echo epsilon.')).toBeVisible({ timeout: 60_000 });
  await expect(log).not.toContainText('echo delta');
});

/*
 * A long file is minutes of a model's time. The person sees it being written: the row names the
 * file as soon as the agent has, the text grows under it, reading back holds it still, and the
 * same row becomes the finished call.
 */
test('watch a file being written, and stop one', async ({ page, request }) => {
  const content = Array.from({ length: 300 }, (_, n) => `print("step ${n}")\n`).join('');
  const write = (path: string, typing_s: number) => ({
    text: 'Writing it.',
    calls: [{ name: 'fs_write_file', arguments: { path, content } }],
    typing_s,
  });
  await scriptModel(request, [
    { when: { user: 'the scan', step: 0 }, reply: write('scan.py', 20) },
    { when: { user: 'the scan' }, reply: { text: 'The scan is written.' } },
    { when: { user: 'another', step: 0 }, reply: write('another.py', 90) },
  ]);
  const { url, sessionId, root } = await newConversation(request, 'Journey writing');
  await apiJson(request, 'PATCH', `/v1/sessions/${sessionId}`, { approval_mode: 'bypass' });
  await page.goto(url);
  const log = conversationLog(page);
  await send(page, 'Write the scan.');

  const text = log.getByRole('region', { name: 'What the agent is writing' });
  await expect(text).toContainText('print("step 40")', { timeout: 60_000 });
  expect(existsSync(join(root, 'scan.py'))).toBe(false);
  const row = log.locator('[data-slot="tool-activity"]').last();
  await expect(row).toContainText('Write file');
  await expect(row).toContainText('scan.py');
  await expect(row.locator('[data-slot="tool-writing-extent"]')).toContainText(/\d+ lines/u);
  const id = await row.getAttribute('id');

  // It follows the end; scrolled up, it stays where the reader is while the text grows.
  await expect(text).toHaveAttribute('data-following', 'true');
  await text.hover();
  await page.mouse.wheel(0, -200);
  await expect(text).toHaveAttribute('data-following', 'false');
  const place = await text.evaluate((node) => node.scrollTop);
  await expect(text).toContainText('print("step 100")');
  expect(await text.evaluate((node) => node.scrollTop)).toBe(place);
  await page.getByRole('button', { name: 'Follow the end' }).click();
  await expect(text).toHaveAttribute('data-following', 'true');

  // The page is opened again while the agent writes: nothing of the text is missing.
  await page.reload();
  await expect(text).toContainText('print("step 0")');
  await expect(log.getByText('Writing it.')).toBeVisible();

  await expect(log.getByText('The scan is written.')).toBeVisible({ timeout: 60_000 });
  await expect(text).toHaveCount(0);
  expect(readFileSync(join(root, 'scan.py'), 'utf8')).toBe(content);
  await expect(log.locator(`[id="${id}"]`)).toHaveCount(1);

  await send(page, 'Write another.');
  await expect(text).toContainText('print("step 10")', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(row).toContainText('Stopped; not run');
  expect(existsSync(join(root, 'another.py'))).toBe(false);
});
