import { expect, test } from '@playwright/test';
import { agentUrl, apiJson, attachJournalOnFailure, newConversation } from './real-stack';

/**
 * The service answers only with its access key. `clio web` opens the app with a one-use link;
 * a browser opened by hand at the address is told how to get one.
 */
attachJournalOnFailure();

async function link(request: Parameters<typeof apiJson>[0]): Promise<string> {
  const { code } = await apiJson<{ code: string }>(request, 'POST', '/v1/sign-in/codes');
  return `${agentUrl}/#sign-in=${code}`;
}

test('the app opened by its link works, keeps its key and hands it to another tab', async ({
  context,
  page,
  request,
}) => {
  const { url } = await newConversation(request, 'Beam notes');
  const signedIn = await link(request);
  await page.goto(signedIn);
  await expect(page.getByText('Beam notes').first()).toBeVisible();
  expect(page.url()).not.toContain('sign-in');
  await page.reload();
  await expect(page.getByText('Beam notes').first()).toBeVisible();

  const second = await context.newPage();
  await second.goto(`${agentUrl}${url}`);
  await expect(second.getByRole('combobox', { name: /^Ask / })).toBeVisible();
  await expect(second.getByRole('dialog', { name: 'This page needs its link' })).toHaveCount(0);
});

test('a browser opened by hand asks once for the link', async ({ page, request }, testInfo) => {
  await newConversation(request, 'Vacuum log');
  await page.goto(agentUrl);
  const question = page.getByRole('dialog', { name: 'This page needs its link' });
  await expect(question).toBeVisible();
  await testInfo.attach('asked.png', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  const field = question.getByRole('textbox', { name: 'Link or access key' });
  await field.fill('not-the-key');
  await question.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(question.getByRole('alert')).toContainText('not the access key');
  await field.fill(await link(request));
  await question.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText('Vacuum log').first()).toBeVisible();
});
