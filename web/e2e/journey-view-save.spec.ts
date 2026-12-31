import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  agentCheckoutPath,
  apiJson,
  modelJournal,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
  showWorkbenchList,
} from './real-stack';

/*
 * A file edited in a plugin's page and saved by the person: clio-agent's sample-bench fixture has
 * a viewer that edits tables. The page offers, CLIO shows what would change, and the click writes.
 * The agent, in the middle of its work, reads what was saved before its next step. Then the file
 * changes underneath the page, and the person keeps both versions, and later their own.
 */

registerRealStack();

const SHOTS = process.env['PLUGIN_VIEW_SHOTS'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test('what a page edits is saved by the person alone, and the agent hears of it', async ({
  page,
  request,
}) => {
  // Everything the agent asks is approved here. A page's edits are still the person's to save.
  const conversation = await newConversation(request, 'Survey', { approval_mode: 'bypass' });
  const { marketplace } = await apiJson<{ marketplace: string }>(
    request,
    'POST',
    '/v1/plugins/marketplaces',
    { source: agentCheckoutPath('tests', 'fixtures', 'view_plugin', 'sample-bench') },
  );
  await apiJson(request, 'POST', `/v1/plugins/marketplaces/${marketplace}/trust`, {});
  await apiJson(request, 'PUT', `/v1/workspaces/${conversation.workspaceId}/views/viewers/choice`, {
    file_type: '.cells',
    viewer: 'sample-bench/cells',
  });
  const file = join(conversation.root, 'run.cells');
  const onDisk = () => readFileSync(file, 'utf8');
  writeFileSync(file, 'depth,site\n1,Dune\n2,Terrace\n');
  const look = { calls: [{ name: 'fs_list_directory', arguments: { path: '.' } }] };
  await scriptModel(
    request,
    [
      { when: { user: 'watch the survey', step: 0 }, reply: look },
      // Long enough for the person to edit and save while the agent works.
      { when: { user: 'watch the survey', step: 1 }, reply: { ...look, delay_s: 12 } },
      { when: { user: 'watch the survey' }, reply: { text: 'I see your edit.' } },
    ],
    'Ready.',
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'run.cells', exact: true }).click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const cells = page.frameLocator('iframe[aria-label="Cells"]').frameLocator('iframe');
  const cell = cells.getByRole('textbox', { name: 'Row 2, column 1' });
  const said = cells.locator('#said');
  const offer = canvas.getByRole('button', { name: 'Save the table', exact: true });
  const question = canvas.getByRole('group', { name: 'Save run.cells?' });
  await expect(cell).toHaveValue('1');
  await expect(offer).toBeDisabled();

  // Offered while the agent works: what would change is above the page, and nothing is written.
  await send(page, 'watch the survey');
  await expect.poll(async () => (await modelJournal(request)).length).toBeGreaterThan(1);
  await cell.fill('3');
  await offer.click();
  await expect(question).toContainText('From Cells: 1 cell changed');
  await expect(question.getByRole('region', { name: 'Changed lines' })).toContainText('1,Dune');
  await expect(question.getByRole('region', { name: 'Changed lines' })).toContainText('3,Dune');
  await shot(page, 'save-1440');
  expect(onDisk()).toContain('1,Dune');
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(said).toHaveText('saved run.cells');
  expect(onDisk()).toBe('depth,site\n3,Dune\n2,Terrace\n');

  // The version from before is kept, and the change is the person's.
  const { changes } = await apiJson<{ changes: { made_by: string; undo_available: boolean }[] }>(
    request,
    'GET',
    `/v1/sessions/${conversation.sessionId}/diffs`,
  );
  expect(changes).toEqual([expect.objectContaining({ made_by: 'person', undo_available: true })]);

  // In the same turn, at its next step.
  await expect(page.getByText('I see your edit.')).toBeVisible({ timeout: 60_000 });
  const told = 'The person saved run.cells from the Cells view: 1 cell changed';
  const steps = (await modelJournal(request)).map((step) => JSON.stringify(step));
  const watching = steps.filter((step) => step.includes('watch the survey'));
  expect(watching.map((step) => step.includes(told)).filter(Boolean)).toHaveLength(1);
  expect(watching.at(-1)).toContain(told);
  await shot(page, 'save-told-1440');

  // Not saved: the page keeps what was typed, and the file is as it was.
  await cell.fill('4');
  await offer.click();
  await question.getByRole('button', { name: "Don't save", exact: true }).click();
  await expect(said).toHaveText('discarded');
  await expect(cell).toHaveValue('4');
  expect(onDisk()).toContain('3,Dune');

  // The file changes underneath, with an edit that is not saved.
  writeFileSync(file, 'depth,site\n9,Dune\n2,Terrace\n');
  await offer.click();
  await expect(said).toHaveText('The file changed meanwhile.');
  await expect(question).toContainText('run.cells changed since the view read it.');
  await question.getByRole('button', { name: 'Choose a version', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'run.cells changed while you edited it' });
  await expect(dialog.getByRole('region', { name: 'Changed lines' })).toContainText('9,Dune');
  await expect(dialog.getByRole('region', { name: 'Changed lines' })).toContainText('4,Dune');
  await shot(page, 'conflict-1440');
  await dialog.getByRole('button', { name: 'Decide later', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(question).toBeVisible();
  await shot(page, 'save-390');
  await question.getByRole('button', { name: 'Choose a version', exact: true }).click();
  await expect(dialog).toBeVisible();
  await shot(page, 'conflict-390');
  await dialog.getByRole('button', { name: 'Keep both', exact: true }).click();
  await expect(said).toHaveText('saved run (2).cells');
  expect(onDisk()).toContain('9,Dune');
  expect(readFileSync(join(conversation.root, 'run (2).cells'), 'utf8')).toContain('4,Dune');
  await page.setViewportSize({ width: 1440, height: 900 });

  // It changes between the look and the click: the click saves nothing unseen.
  await expect(cell).toHaveValue('9');
  await cell.fill('5');
  await offer.click();
  await expect(question.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  writeFileSync(file, 'depth,site\n8,Dune\n2,Terrace\n');
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Changed lines' })).toContainText('8,Dune');
  expect(onDisk()).toContain('8,Dune');
  await dialog.getByRole('button', { name: 'Keep mine', exact: true }).click();
  await expect(said).toHaveText('saved run.cells');
  expect(onDisk()).toBe('depth,site\n5,Dune\n2,Terrace\n');
  expect(
    readdirSync(conversation.root)
      .filter((name) => name.includes('cells'))
      .sort(),
  ).toEqual(['run (2).cells', 'run.cells']);

  // Closing the tab with an edit nobody saved asks. Behind another tab the edit stays.
  await cell.fill('6');
  const tab = canvas.getByRole('tab', { name: 'run.cells', exact: true });
  await showWorkbenchList(page, 'Files');
  await tab.click();
  await expect(cell).toHaveValue('6');
  await tab.click({ button: 'middle' });
  const asked = page.getByRole('alertdialog', { name: 'Close without saving?' });
  await expect(asked).toContainText('Your changes to run.cells are not saved.');
  await shot(page, 'close-unsaved-1440');
  await asked.getByRole('button', { name: 'Keep editing' }).click();
  await expect(cell).toHaveValue('6');
  await tab.click({ button: 'middle' });
  await asked.getByRole('button', { name: 'Close without saving' }).click();
  await expect(tab).toHaveCount(0);
  expect(onDisk()).toContain('5,Dune');

  // A result in Artifacts is one version. Saving from an earlier one is behind the file, so the
  // person decides; the tab then goes to the version they made, and from that the next is saved.
  const results = await showWorkbenchList(page, 'Artifacts');
  await shot(page, 'artifacts-1440');
  await results.getByRole('button', { name: /run\.cells/u }).first().click();
  await expect(cell).toHaveValue('1');
  await cell.fill('7');
  await offer.click();
  await question.getByRole('button', { name: 'Choose a version', exact: true }).click();
  await dialog.getByRole('button', { name: 'Keep mine', exact: true }).click();
  await expect(cell).toHaveValue('7');
  await expect(offer).toBeDisabled();
  await expect(tab).toHaveCount(1);
  expect(onDisk()).toContain('7,Dune');
  await cell.fill('8');
  await offer.click();
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(offer).toBeDisabled();
  await expect(cell).toHaveValue('8');
  expect(onDisk()).toBe('depth,site\n8,Dune\n2,Terrace\n');
});
