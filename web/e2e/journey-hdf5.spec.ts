import { cpSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Download, type FrameLocator, type Page } from '@playwright/test';
import { frameSettled, openFrameDownloadMenu } from './file-viewer-setup';
import {
  composerInput,
  decisionCard,
  newConversation,
  registerRealStack,
  scriptModel,
  showWorkbenchList,
} from './real-stack';

/*
 * An HDF5 file, as a person reads one: its tree, a dataset as a line, a picture and a table, one
 * slice of a stack, a table of records, attributes, a dataset in another file, what can be saved,
 * the view found again as it was left, and a dataset sent to the agent. `run.h5` is made by
 * `fixtures/hdf5/make_run.py`; each value of its stack says its slice, row and column.
 */

registerRealStack();

const FILES = join(import.meta.dirname, 'fixtures', 'hdf5');
const SHOTS = process.env['HDF5_SHOTS'];

/** The viewer's page. */
function viewerOf(page: Page): FrameLocator {
  return page.frameLocator('iframe[aria-label="Data arrays"]').frameLocator('iframe');
}

/** Show or hide the tree: the view's own button in the bar, or its row in the … menu. */
async function toggleTree(page: Page): Promise<void> {
  const frame = page.getByRole('toolbar', { name: 'File', exact: true });
  await frameSettled(frame);
  const button = frame.getByRole('button', { name: 'Explorer', exact: true });
  if (await button.isVisible()) return button.click();
  await frame.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Explorer' }).click();
}

/** Save the open dataset, or the slice of it that is shown, in one of the viewer's formats. */
async function save(page: Page, format: 'CSV' | 'NPY' | 'TIFF'): Promise<Download> {
  const download = page.waitForEvent('download');
  await openFrameDownloadMenu(page, page.getByRole('toolbar', { name: 'File', exact: true }));
  await page.getByRole('menuitem', { name: new RegExp(`^Export to ${format}`, 'u') }).click();
  return download;
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test('an HDF5 file is read, saved from, found again and sent to the agent', async ({
  context,
  page,
  request,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const conversation = await newConversation(request, 'Beam time', { approval_mode: 'bypass' });
  for (const name of ['run.h5', 'raw.h5']) cpSync(join(FILES, name), join(conversation.root, name));
  // The agent gets what the dataset is, not only its name.
  await scriptModel(
    request,
    [{ when: { user: '"dtype": "int32"' }, reply: { text: 'I see the stack.' } }],
    'Which one?',
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'run.h5', exact: true }).click();

  // It opens on the first dataset, as a line.
  const viewer = viewerOf(page);
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const frame = canvas.getByRole('toolbar', { name: 'File', exact: true });
  const mode = (name: string) => frame.getByRole('button', { name, exact: true });
  await expect(viewer.getByRole('figure', { name: 'energy' })).toBeVisible();
  await expect(mode('Plot')).toHaveAttribute('aria-pressed', 'true');
  await expect(frame).toContainText('/detector/energy');
  await shot(page, 'line-1440');

  // The tree, beside the data once there is room for both.
  const tree = viewer.getByRole('tree');
  const open = async (name: string) => {
    if (!(await tree.isVisible())) await toggleTree(page);
    await tree.getByRole('treeitem', { name, exact: true }).click();
  };
  await open('image');
  await expect(viewer.getByRole('figure', { name: 'image' })).toBeVisible();
  await expect(mode('Image')).toHaveAttribute('aria-pressed', 'true');
  await expect(frame).toContainText('24 × 32');
  await expect(frame).toContainText('float32');
  await shot(page, 'image-1440');

  // Narrower, the view's own button goes under More while Copy and Download stay in the bar.
  for (let width = 1800; width > 1100; width -= 20) {
    await page.setViewportSize({ width, height: 900 });
    await frameSettled(frame);
    if (!(await mode('Explorer').isVisible())) break;
    await expect(mode('Copy contents')).toBeVisible();
  }
  await expect(mode('Explorer')).toBeHidden();
  await expect(mode('Download')).toBeVisible();
  await shot(page, 'narrower');
  await mode('Copy contents').click();
  await expect
    .poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).split('\n')[1])
    .toBe(Array.from({ length: 32 }, (_, column) => 32 + column).join('\t'));
  await page.setViewportSize({ width: 1440, height: 900 });
  const tiff = await save(page, 'TIFF');
  expect(
    readFileSync(await tiff.path())
      .subarray(0, 2)
      .toString(),
  ).toMatch(/II|MM/u);

  // One slice of a stack: slice 3, row 1, column 2 holds 30102.
  await open('stack');
  await expect(viewer.getByRole('figure', { name: 'stack' })).toBeVisible();
  await mode('Table').click();
  await viewer.getByRole('slider', { name: 'D0' }).fill('3');
  const cells = viewer.getByRole('grid').first();
  await expect(cells.getByText('3.010e+4', { exact: true }).first()).toBeVisible();
  await viewer.getByRole('radio', { name: 'Exact' }).click();
  await expect(cells.getByText('30102', { exact: true })).toBeVisible();
  await shot(page, 'slice-1440');

  // What it saves of the slice: text, and what NumPy reads.
  const csv = await save(page, 'CSV');
  expect(csv.suggestedFilename()).toMatch(/\.csv$/u);
  const rows = readFileSync(await csv.path(), 'utf8')
    .trim()
    .split('\n');
  expect(rows).toHaveLength(24);
  expect(rows[1]!.split(',').map(Number)).toEqual(
    Array.from({ length: 32 }, (_, column) => 30_100 + column),
  );
  const npy = await save(page, 'NPY');
  expect(npy.suggestedFilename()).toMatch(/\.npy$/u);
  expect(readFileSync(await npy.path()).subarray(0, 6)).toEqual(Buffer.from('\x93NUMPY', 'latin1'));

  // The view is found as it was left: enlarged, and after its tab was closed.
  const restored = async () => {
    await expect(cells.getByText(/^(?:30102|3\.010e\+4)$/u).first()).toBeVisible();
    await expect(viewer.getByRole('slider', { name: 'D0' })).toHaveValue('3');
    await expect(mode('Table')).toHaveAttribute('aria-pressed', 'true');
  };
  await canvas.getByRole('button', { name: 'Maximize canvas', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-maximized', 'true');
  await expect(cells).toBeVisible();
  await shot(page, 'enlarged-1440');
  await canvas.getByRole('button', { name: 'Restore canvas beside conversation' }).click();
  await restored();
  await canvas.getByRole('tab', { name: 'run.h5', exact: true }).click({ button: 'middle' });
  await expect(canvas.getByRole('toolbar', { name: 'File', exact: true })).toHaveCount(0);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'run.h5', exact: true }).click();
  await restored();

  // A dataset found by its name.
  if (!(await tree.isVisible())) await toggleTree(page);
  await viewer.getByRole('tab', { name: 'Search', exact: true }).click();
  await viewer.getByRole('textbox').fill('energ');
  await expect(viewer.getByText('/detector/energy').first()).toBeVisible();
  await viewer.getByRole('tab', { name: 'Explorer', exact: true }).click();

  // Records, a text, attributes, and a dataset in the file beside it.
  await open('events');
  await expect(viewer.getByText('131.25').or(viewer.getByText('1.3125e+2'))).toBeVisible();
  await expect(viewer.getByText('noise')).toBeVisible();
  await open('note');
  await expect(viewer.getByText('Second run of the night')).toBeVisible();
  await open('linked');
  await expect(frame).toContainText('3 × 4');
  await open('energy');
  await mode('Attributes').click();
  await expect(viewer.getByRole('row', { name: /units/u })).toContainText('eV');
  await shot(page, 'attributes-1440');

  // A dataset sent to the agent.
  await mode('Plot').click();
  await open('stack');
  await expect(frame).toContainText('/detector/stack');
  await frame.getByRole('button', { name: 'Add to message', exact: true }).click();
  await expect(page.getByRole('main').getByText('run.h5 › /detector/stack')).toBeVisible();
  const input = composerInput(page);
  await input.press('End');
  await input.pressSequentially(' what is this?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('I see the stack.')).toBeVisible({ timeout: 60_000 });

  // On a phone the tree takes the place of the data, and gives it back.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(viewer.locator('body')).toBeVisible();
  await shot(page, 'phone-390');
});

test('an object inside an HDF5 file is picked in a message and opened from it', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Beam notes', { approval_mode: 'bypass' });
  for (const name of ['run.h5', 'raw.h5']) cpSync(join(FILES, name), join(conversation.root, name));
  await scriptModel(request, [], 'Seen.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const input = composerInput(page);
  await expect(input).toBeEditable({ timeout: 30_000 });
  await input.pressSequentially('look at @run.h5');
  const row = (name: RegExp) => page.getByRole('option', { name });
  await expect(row(/run\.h5/u).first()).toBeVisible();
  await input.press('Tab');
  await expect(row(/detector/u).first()).toBeVisible();
  await shot(page, 'mention-1440');
  await input.pressSequentially('detector/ima');
  await expect(row(/image.*24×32.*float32/u)).toBeVisible();
  await input.press('Enter');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Seen.')).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole('log', { name: 'Conversation' })
    .getByText('run.h5 › /detector/image')
    .click();
  await expect(viewerOf(page).getByRole('figure', { name: 'image' })).toBeVisible();
});

test('a link into a file elsewhere asks before it is followed', async ({ page, request }) => {
  // The run is in a project, and what it links to in a folder beside that.
  const folder = mkdtempSync(join(tmpdir(), 'clio-journey-'));
  const conversation = await newConversation(request, 'Shared raw data', {
    root: join(folder, 'project'),
  });
  cpSync(join(FILES, 'run.h5'), join(conversation.root, 'run.h5'));
  cpSync(join(FILES, 'raw.h5'), join(folder, 'shared', 'raw.h5'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'run.h5', exact: true }).click();
  const viewer = viewerOf(page);
  const frame = page.getByRole('toolbar', { name: 'File', exact: true });
  await expect(viewer.getByRole('figure', { name: 'energy' })).toBeVisible();
  await expect(decisionCard(page, 'permission')).toHaveCount(0);

  await toggleTree(page);
  await viewer.getByRole('treeitem', { name: 'shared', exact: true }).click();
  const card = decisionCard(page, 'permission');
  await expect(card).toContainText('outside this workspace');
  await expect(card).toContainText(join(folder, 'shared', 'raw.h5'));
  await shot(page, 'link-question-1440');
  await card.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(frame).toContainText('3 × 4');
  await expect(viewer.getByRole('figure', { name: 'shared' })).toBeVisible();
  await shot(page, 'link-followed-1440');
});
