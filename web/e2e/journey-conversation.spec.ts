import { expect, test, type Page } from '@playwright/test';
import {
  closeNotifications,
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
