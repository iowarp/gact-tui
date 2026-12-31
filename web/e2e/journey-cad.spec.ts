import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Download, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { openFrameDownloadMenu } from './file-viewer-setup';
import {
  composerInput,
  modelJournal,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
  showWorkbenchList,
} from './real-stack';

/*
 * A 3D file, as a person reads one: turned, moved, zoomed and put back, its parts hidden and
 * picked, cut, measured, taken apart, saved in other formats, found as it was left, commented on,
 * and looked at by the agent. `fixtures/cad/make_parts.py` makes the files with CadQuery: a plate
 * of 60 x 40 x 8 mm with a hole of 12 mm, and a pin of 30 mm standing in it.
 */

registerRealStack();
// Software WebGL, and every picture waits until the model holds still.
test.setTimeout(240_000);

const FILES = join(import.meta.dirname, 'fixtures', 'cad');
const SHOTS = process.env['CAD_SHOTS'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const canvasOf = (page: Page) => page.getByRole('complementary', { name: 'Workspace canvas' });
const frameOf = (page: Page) =>
  canvasOf(page).getByRole('toolbar', { name: 'File', exact: true });

/** The viewer's page: what it draws, and what lies over it. */
const viewOf = (page: Page): FrameLocator =>
  page.frameLocator('iframe[aria-label="3D model"]').frameLocator('iframe');
/** The row of the viewer's own buttons: Measure, Section, Explode, Fit to view. */
const toolsOf = (page: Page) =>
  canvasOf(page).getByRole('toolbar', { name: 'Controls of this view' });

async function open(page: Page, name: string): Promise<Locator> {
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name, exact: true }).click();
  const model = viewOf(page).getByRole('application', { name: `3D view of ${name}` });
  await expect(model).toBeVisible();
  return model;
}

/** One row of the file's … menu. */
async function more(page: Page, name: string): Promise<void> {
  await frameOf(page).getByRole('button', { name: 'File actions', exact: true }).click();
  await page
    .getByRole('menuitemcheckbox', { name })
    .or(page.getByRole('menuitem', { name }))
    .first()
    .click();
}

async function lookFrom(page: Page, name: string): Promise<void> {
  await viewOf(page).getByRole('button', { name: 'Standard views', exact: true }).click();
  await viewOf(page).getByRole('menuitem', { name, exact: true }).click();
}

async function save(page: Page, format: RegExp): Promise<Download> {
  const download = page.waitForEvent('download');
  await openFrameDownloadMenu(page, frameOf(page));
  await page.getByRole('menuitem', { name: format }).click();
  return download;
}

/** The picture of the model once it holds still. The menu's button over it may have the focus. */
async function picture(model: Locator): Promise<string> {
  const mask = [viewOf(model.page()).getByRole('button', { name: 'Standard views', exact: true })];
  let last = '';
  await expect
    .poll(
      async () => {
        const now = (await model.screenshot({ mask })).toString('base64');
        const still = now === last;
        last = now;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
  return last;
}

async function drag(page: Page, model: Locator, button: 'left' | 'right'): Promise<void> {
  const box = (await model.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.75];
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
  await page.mouse.move(x + 90, y - 40, { steps: 6 });
  await page.mouse.up({ button });
}

/** A plate with a grid of `side` by `side` bumps, as a binary STL of 100 bytes a cell. */
function bumps(side: number): Buffer {
  const bytes = Buffer.alloc(84 + side * side * 100);
  bytes.writeUInt32LE(side * side * 2, 80);
  const height = (x: number, y: number) => 3 * Math.sin(x / 9) * Math.cos(y / 9);
  let at = 84;
  const facet = (corners: [number, number][]) => {
    at += 12;
    for (const [x, y] of corners)
      for (const value of [x, y, height(x, y)]) at = bytes.writeFloatLE(value, at);
    at += 2;
  };
  for (let x = 0; x < side; x += 1)
    for (let y = 0; y < side; y += 1) {
      facet([[x, y], [x + 1, y], [x + 1, y + 1]]);
      facet([[x, y], [x + 1, y + 1], [x, y + 1]]);
    }
  return bytes;
}

test('a 3D model is turned, cut, measured, saved from and found as it was left', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Bracket', { approval_mode: 'bypass' });
  cpSync(join(FILES, 'bracket.step'), join(conversation.root, 'bracket.step'));
  await scriptModel(request, [], 'Seen.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const model = await open(page, 'bracket.step');
  const view = viewOf(page);
  const tools = toolsOf(page);
  const tool = (name: string) => tools.getByRole('button', { name, exact: true });
  await expect(frameOf(page)).toContainText('60.0 × 40.0 × 30.0 mm');
  await expect(frameOf(page)).toContainText('2 parts');
  await shot(page, 'open-1440');

  // A drag turns it, a drag with the right button moves it, the wheel zooms; Fit brings it back.
  await lookFrom(page, 'Front');
  const front = await picture(model);
  await drag(page, model, 'left');
  expect(await picture(model)).not.toBe(front);
  await lookFrom(page, 'Front');
  expect(await picture(model)).toBe(front);
  await drag(page, model, 'right');
  const moved = await picture(model);
  expect(moved).not.toBe(front);
  await page.mouse.wheel(0, -400);
  expect(await picture(model)).not.toBe(moved);
  await tool('Fit to view').click();
  await page.mouse.move(2, 2);
  expect(await picture(model)).toBe(front);
  await view.getByRole('button', { name: 'View from +Z', exact: true }).click();
  expect(await picture(model)).not.toBe(front);

  // Its parts: one hidden changes the size that is said, one picked says its own.
  const parts = view.getByRole('region', { name: 'Parts', exact: true });
  await parts.getByRole('button', { name: 'Pin', exact: true }).click();
  const picked = view.getByRole('region', { name: 'Selected part', exact: true });
  await expect(picked).toContainText('10.0 × 10.0 × 30.0 mm');
  await picked.getByRole('radio', { name: 'Isolate' }).click();
  await shot(page, 'isolated-1440');
  await picked.getByRole('button', { name: 'Close Selected part' }).click();
  await parts.getByRole('checkbox', { name: 'Hide Pin' }).click();
  await expect(parts).toContainText('Hidden');
  await expect(frameOf(page)).toContainText('60.0 × 40.0 × 8.0 mm');

  // Units: STEP says its own.
  await more(page, 'Inches');
  await expect(frameOf(page)).toContainText('2.36 × 1.57 × 0.31 in');
  await more(page, 'Inches');

  // The rim of the hole, from above: found by going out from its centre until the edge snaps.
  await lookFrom(page, 'Top');
  await tool('Measure').click();
  const measure = view.getByRole('region', { name: 'Measure', exact: true });
  await measure.getByRole('radio', { name: 'Radius' }).click();
  const box = (await model.boundingBox())!;
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const snap = view.locator('.snap');
  await expect(async () => {
    for (let out = 8; out < 200; out += 4) {
      await page.mouse.move(cx + out, cy + 3);
      await page.waitForTimeout(40);
      if (/Edge|Vertex/u.test((await snap.allTextContents()).join(''))) {
        await page.mouse.down();
        await page.mouse.up();
        return;
      }
    }
    throw new Error('The rim was not found.');
  }).toPass({ timeout: 30_000 });
  await expect(measure).toContainText('Ø 12.00 mm, radius 6.00 mm');
  // Two points of the top face lie at one height.
  await measure.getByRole('radio', { name: 'Distance' }).click();
  await page.mouse.click(cx - 120, cy + 60);
  await page.mouse.click(cx + 120, cy + 60);
  await expect(measure).toContainText('ΔZ 0.00');
  await shot(page, 'measured-1440');
  await measure.getByRole('button', { name: 'Clear all 2 measurements' }).click();
  await measure.getByRole('button', { name: 'Close Measure' }).click();

  // Cut across, and moved with the slider's keys.
  await parts.getByRole('button', { name: 'Show all', exact: true }).click();
  await lookFrom(page, 'Isometric');
  await tool('Section').click();
  const section = view.getByRole('region', { name: 'Section', exact: true });
  await expect(section).toContainText('Plane at Y = 0.0 mm');
  await section.getByRole('radio', { name: 'Cut across Z' }).click();
  await expect(section).toContainText('Plane at Z = 15.0 mm');
  await section.getByRole('slider', { name: 'Section position' }).press('Home');
  await expect(section).toContainText('Plane at Z = 0.0 mm');
  await section.getByRole('radio', { name: 'Cut across X' }).click();
  await section.getByRole('button', { name: 'Flip', exact: true }).click();
  await expect(section).toContainText(/Plane at X = 0\.0 mm, keeping the side (?:above|below)/u);
  await shot(page, 'section-1440');

  // Taken apart and put together again.
  await tool('Explode').click();
  const explode = view.getByRole('region', { name: 'Exploded view', exact: true });
  await expect(explode).toContainText('35 %');
  await shot(page, 'exploded-1440');
  await explode.getByRole('button', { name: 'Put the parts back together' }).click();
  await expect(explode).toContainText('0 %');
  await tool('Explode').click();
  await expect(explode).toHaveCount(0);

  // What it saves: triangles for a slicer, the parts for another viewer, and the picture.
  const stl = await save(page, /STL \(binary\)/u);
  expect(stl.suggestedFilename()).toBe('bracket.stl');
  const triangles = readFileSync(await stl.path());
  expect(triangles.length).toBe(84 + 50 * triangles.readUInt32LE(80));
  const glb = await save(page, /GLB/u);
  expect(glb.suggestedFilename()).toBe('bracket.glb');
  const scene = readFileSync(await glb.path());
  expect(scene.toString('latin1')).toMatch(/^glTF[\s\S]*"name":"Plate"[\s\S]*"name":"Pin"/u);
  const png = await save(page, /PNG image of this view/u);
  expect(png.suggestedFilename()).toBe('bracket.png');
  expect(readFileSync(await png.path()).subarray(1, 4).toString()).toBe('PNG');

  // The view is found as it was left when it is enlarged and put back.
  await more(page, 'Orthographic');
  await more(page, 'Show edges');
  await parts.getByRole('checkbox', { name: 'Hide Plate' }).click();
  await lookFrom(page, 'Right');
  await page.mouse.move(2, 2);
  const left = await picture(model);
  const canvas = canvasOf(page);
  await canvas.getByRole('button', { name: 'Maximize canvas', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-maximized', 'true');
  await expect(section).toContainText('Plane at X = 0.0 mm');
  await shot(page, 'enlarged-1440');
  await canvas.getByRole('button', { name: 'Restore canvas beside conversation' }).click();
  await expect(section).toContainText('Plane at X = 0.0 mm');
  await expect(parts.getByRole('checkbox', { name: 'Show Plate' })).toBeVisible();
  await tool('Fit to view').click();
  await page.mouse.move(2, 2);
  expect(await picture(model)).toBe(left);

  // And when its tab was closed.
  await canvas.getByRole('tab', { name: 'bracket.step', exact: true }).click({ button: 'middle' });
  await expect(frameOf(page)).toHaveCount(0);
  await open(page, 'bracket.step');
  await expect(section).toContainText('Plane at X = 0.0 mm');
  await expect(parts.getByRole('checkbox', { name: 'Show Plate' })).toBeVisible();
  await page.mouse.move(2, 2);
  expect(await picture(model)).toBe(left);

  // A region of it, commented on, goes to the agent with what the view shows.
  await frameOf(page).getByRole('button', { name: 'Comments', exact: true }).click();
  const mark = (await model.boundingBox())!;
  await page.mouse.move(mark.x + mark.width / 2 - 60, mark.y + mark.height / 2 - 60);
  await page.mouse.down();
  await page.mouse.move(mark.x + mark.width / 2 + 60, mark.y + mark.height / 2 + 60, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('textbox', { name: 'Comment for S1' }).fill('Is the pin too long?');
  await shot(page, 'comment-1440');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Add 1 mark to message', exact: true }).click();
  await scriptModel(
    request,
    [{ when: { user: 'Section: plane across X' }, reply: { text: 'I see what you marked.' } }],
    'Which one?',
  );
  await send(page, 'please answer my comment');
  await expect(page.getByText('I see what you marked.')).toBeVisible({ timeout: 60_000 });

  // The file goes into a message, and so does the part that is picked.
  await frameOf(page).getByRole('button', { name: 'Add to message', exact: true }).click();
  await expect(composerInput(page)).toContainText('bracket.step');
  await parts.getByRole('button', { name: 'Pin', exact: true }).click();
  await frameOf(page).getByRole('button', { name: 'Add selection to message: Pin' }).click();
  await expect(page.getByRole('main')).toContainText('Pin');
  await shot(page, 'picked-for-message-1440');
  await picked.getByRole('button', { name: 'Close Selected part' }).click();

  // On a phone its tools lie along the bottom.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(section).toBeVisible();
  await shot(page, 'phone-390');
});

test('every 3D format opens, a large one asks first, and the agent looks at one nobody opened', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Models', { approval_mode: 'bypass' });
  const at = (name: string) => join(conversation.root, name);
  for (const name of ['plate.stl', 'plate.3mf', 'bracket.step'])
    cpSync(join(FILES, name), at(name));
  writeFileSync(at('flat.obj'), 'v 0 0 0\nv 4 0 0\nv 4 2 0\nv 0 2 1\nf 1 2 3\nf 1 3 4\n');
  writeFileSync(
    at('flat.ply'),
    'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\n' +
      'property float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n' +
      '0 0 0\n4 0 0\n4 2 1\n3 0 1 2\n',
  );
  writeFileSync(at('broken.step'), 'ISO-10303-21;\nnothing of a model\n');
  writeFileSync(at('terrain.stl'), bumps(320));
  const seen = 'It is a flat plate.';
  await scriptModel(
    request,
    [
      {
        when: { user: 'what is the plate', step: 0 },
        reply: { calls: [{ name: 'search_tools', arguments: { query: 'select:look_at_view' } }] },
      },
      {
        when: { user: 'what is the plate', after_tool: 'search_tools' },
        reply: {
          calls: [
            { name: 'look_at_view', arguments: { view: 'plate.stl' } },
            { name: 'look_at_view', arguments: { view: 'bracket.step' } },
          ],
        },
      },
    ],
    seen,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const facts = frameOf(page);

  // An STL says no unit, and none is made up. A 3MF does.
  await open(page, 'plate.stl');
  await expect(facts).toContainText(/60\.0 × 40\.0 × 8\.0(?! mm)/u);
  await expect(viewOf(page).getByRole('region', { name: 'Parts', exact: true })).toHaveCount(0);
  await shot(page, 'stl-1440');
  await open(page, 'plate.3mf');
  await expect(facts).toContainText('60.0 × 40.0 × 8.0 mm');
  await open(page, 'flat.obj');
  await expect(facts).toContainText('4.0 × 2.0 × 1.0');
  await open(page, 'flat.ply');
  await expect(facts).toContainText('4.0 × 2.0 × 1.0');
  // What it saved, it opens.
  await open(page, 'bracket.step');
  await expect(facts).toContainText('2 parts');
  await (await save(page, /GLB/u)).saveAs(at('saved.glb'));
  await open(page, 'saved.glb');
  await expect(facts).toContainText('2 parts');

  // A file that is no model says so.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'broken.step', exact: true }).click();
  await expect(viewOf(page).getByText('The STEP file could not be read.')).toBeVisible();
  await shot(page, 'broken-1440');

  // A large one is read when the person says so.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'terrain.stl', exact: true }).click();
  const anyway = viewOf(page).getByRole('button', { name: 'Show it anyway' });
  await expect(anyway).toBeVisible();
  await expect(viewOf(page).getByRole('application')).toHaveCount(0);
  await shot(page, 'large-1440');
  await anyway.click();
  await expect(facts).toContainText('320.0 × 320.0 ×');
  await shot(page, 'large-shown-1440');

  // The agent looks at two that are not on screen. Nothing the person has open changes.
  const tabs = await canvasOf(page).getByRole('tab').allTextContents();
  await send(page, 'what is the plate');
  await expect(
    page.getByRole('log', { name: 'Conversation' }).getByText(seen),
  ).toBeVisible({ timeout: 120_000 });
  const journal = JSON.stringify(await modelJournal(request));
  expect(journal).toContain('Model: plate.stl, one part');
  expect(journal).toContain('60.0 × 40.0 × 8.0');
  expect(journal).toContain('Model: bracket.step, 2 parts (Plate, Pin)');
  expect(await canvasOf(page).getByRole('tab').allTextContents()).toEqual(tabs);
});
