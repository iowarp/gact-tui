import { expect, test } from '@playwright/test';
import { installSearchFixture } from './search-fixture.mjs';

const endpoint = `http://127.0.0.1:${process.env['CLIO_FIXTURE_PORT'] ?? '18799'}`;
test('Tab enters the dedicated assistant, Enter submits, and a scoped citation opens the correct file', async ({
  page,
}) => {
  const fixture = await installSearchFixture(page, endpoint);
  await page.goto(`/workspaces/${fixture.workspace.id}/sessions/${fixture.session.id}`);
  await expect(page.getByText('Review the study protocol.', { exact: true })).toBeAttached();
  await page.keyboard.press('ControlOrMeta+KeyK');
  await page
    .getByPlaceholder('Search work, files, artifacts, or actions…')
    .fill('Where is the reviewer handoff?');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: /^Ask .+ Search$/u })).toBeFocused();
  expect(fixture.state.created).toBe(0);
  await page.getByRole('textbox', { name: /^Ask .+ Search$/u }).press('Enter');
  await expect(page.getByRole('link', { name: 'Read the archived notes' })).toBeVisible();
  await page.getByRole('link', { name: 'Read the archived notes' }).click();
  await expect(page.getByLabel('Matching file passage').locator('mark')).toHaveText(fixture.phrase);
  await expect.poll(() => fixture.state.deleted).toEqual(['sess_search_fixture']);
  expect(fixture.state.submitted).toHaveLength(1);
  expect(fixture.state.submitted[0].parts[0].text).toBe('Where is the reviewer handoff?');
});
