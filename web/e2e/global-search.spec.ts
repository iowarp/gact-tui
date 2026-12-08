import { expect, test } from '@playwright/test';
import { installSearchFixture } from './search-fixture.mjs';

const endpoint = `http://127.0.0.1:${process.env['CLIO_FIXTURE_PORT'] ?? '18799'}`;
const placeholder = 'Search work, files, artifacts, or actions…';

test('home search uses the default backend without selecting a connection, workspace or conversation', async ({
  page,
}) => {
  const fixture = await installSearchFixture(page, endpoint);
  await page.goto('/?intent=connect');
  await expect(page.locator('#connect-form')).toBeVisible();
  // The connect page has no search button (spec); the shortcut opens search.
  await page.keyboard.press('ControlOrMeta+KeyK');
  const input = page.getByPlaceholder(placeholder);
  await expect(input).toBeFocused();
  await input.fill('Find the reviewer handoff');
  await expect(page.getByRole('button', { name: /^Ask .+ Tab$/u })).toBeEnabled();
  await input.press('Tab');
  const assistant = page.getByRole('textbox', { name: /^Ask .+ Search$/u });
  await expect(assistant).toBeFocused();
  await assistant.press('Enter');
  await expect(page.getByRole('link', { name: 'Read the archived notes' })).toBeVisible();
  expect(fixture.state.searchRequests).toEqual([{ workspace_id: fixture.workspace.id }]);
  expect(fixture.state.created).toBe(1);
  await expect(page).toHaveURL(/\/?\?intent=connect$/u);
});
