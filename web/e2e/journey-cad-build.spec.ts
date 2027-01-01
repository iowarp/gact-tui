import { cpSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  agentHeaders,
  agentUrl,
  apiJson,
  closeNotifications,
  modelJournal,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
  showWorkbenchList,
} from './real-stack';

/*
 * A part a script makes, from the script to the person's change: the agent builds it with
 * cad_build, the person opens it, makes the plate thicker in the view, sees it, and saves the
 * script and the part together, which the agent hears. A dimension the part cannot have says
 * which line of the script failed. CadQuery is installed for it, as at a person's first use.
 */

registerRealStack();
test.setTimeout(900_000);

/** What the agent reads of the save, before it answers. */
const SAVED = 'from the 3D model view: Wall (WALL) from 2 mm to 3 mm';
const SHOTS = process.env['CAD_SHOTS'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test('a part is built from its script, made thicker in the view, and saved with it', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Bracket', { approval_mode: 'bypass' });
  // CLIO's own marketplace may still be on its way in a server that just started.
  const agent = `${agentUrl}/v1/sessions/${conversation.sessionId}/agent`;
  await expect
    .poll(
      async () =>
        (
          await request.patch(agent, { headers: agentHeaders, data: { add: ['clio/cad'] } })
        ).status(),
      { timeout: 120_000 },
    )
    .toBe(200);
  const at = (name: string) => join(conversation.root, name);
  cpSync(join(import.meta.dirname, 'fixtures', 'cad', 'bracket.py'), at('bracket.py'));
  const made = { name: 'cad_build', arguments: { path: 'bracket.py' } };
  await scriptModel(
    request,
    [
      {
        when: { user: 'build the bracket', step: 0 },
        reply: { calls: [{ name: 'search_tools', arguments: { query: 'select:cad_build' } }] },
      },
      {
        when: { user: 'build the bracket', after_tool: 'search_tools' },
        reply: { calls: [made] },
      },
      { when: { user: 'build the bracket' }, reply: { text: 'The bracket is built.' } },
      { when: { user: 'how thick', system: SAVED }, reply: { text: 'You made it 3 mm.' } },
    ],
    'Nobody told me.',
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);

  // The first use installs CadQuery, and the tool's row says so while it does.
  await send(page, 'build the bracket');
  const log = page.getByRole('log', { name: 'Conversation' });
  await expect(log).toContainText('Python packages', { timeout: 120_000 });
  await shot(page, 'build-first-use-1440');
  await expect(log.getByText('The bracket is built.')).toBeVisible({ timeout: 600_000 });
  const result = (await modelJournal(request)).find((step) => step.after_tool === 'cad_build');
  expect(result?.tool_result).toContain('60 x 40 x 2');
  const parts = () =>
    (JSON.parse(readFileSync(at('bracket.parts.json'), 'utf8')) as { parts: { size: number[] }[] })
      .parts;
  expect(parts()[0]!.size).toEqual([60, 40, 2]);
  await shot(page, 'built-1440');

  // Opened, it has the dimensions of its script.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'bracket.step', exact: true }).click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const frame = canvas.getByRole('toolbar', { name: 'File', exact: true });
  const view = page.frameLocator('iframe[aria-label="3D model"]').frameLocator('iframe');
  const tools = canvas.getByRole('toolbar', { name: 'Controls of this view' });
  await expect(frame).toContainText('60.0 × 40.0 × 20.0 mm');
  await tools.getByRole('button', { name: 'Dimensions', exact: true }).click();
  const panel = view.getByRole('region', { name: 'Dimensions', exact: true });
  const wall = panel.getByRole('spinbutton', { name: 'Wall', exact: true });
  await expect(wall).toHaveValue('2');
  await expect(panel).toContainText('thickness of the plate, 1 mm to 10 mm');
  await expect(frame).not.toContainText('Not saved');
  await shot(page, 'dimensions-1440');

  // A number outside what the script says is no dimension, and nothing is built.
  await wall.fill('40');
  await expect(panel.getByRole('alert')).toHaveText('Wall is 1 mm to 10 mm in the script.');
  await wall.press('Escape');
  await expect(wall).toHaveValue('2');

  // Another one builds the part again, beside the saved one. The files are as they were.
  const step = readFileSync(at('bracket.step'));
  const script = readFileSync(at('bracket.py'), 'utf8');
  const partsList = view.getByRole('region', { name: 'Parts', exact: true });
  const picked = view.getByRole('region', { name: 'Selected part', exact: true });
  await partsList.getByRole('button', { name: 'Plate', exact: true }).click();
  await expect(picked).toContainText('60.0 × 40.0 × 2.0 mm');
  await wall.fill('3');
  await wall.press('Enter');
  // CadQuery is installed by now, and this process loads it for the first time: the view waits
  // 50 s for a build. It then has the part, or says why not.
  const failure = panel.getByRole('alert');
  await expect(panel.getByRole('radio', { name: 'New part' }).or(failure)).toBeVisible({
    timeout: 60_000,
  });
  await expect(failure).toHaveCount(0);
  await expect(picked).toContainText('60.0 × 40.0 × 3.0 mm');
  await expect(panel).toContainText('Was 2 mm');
  await expect(frame).toContainText('Not saved');
  await panel.getByRole('radio', { name: 'Saved part' }).click();
  await expect(picked).toContainText('60.0 × 40.0 × 2.0 mm');
  await panel.getByRole('radio', { name: 'New part' }).click();
  await shot(page, 'thicker-1440');
  expect(readFileSync(at('bracket.step')).equals(step)).toBe(true);
  expect(readFileSync(at('bracket.py'), 'utf8')).toBe(script);

  // Saved, the script and the part are the new ones, and what they were is kept.
  await panel.getByRole('button', { name: 'Save the part', exact: true }).click();
  const question = canvas.getByRole('group', { name: 'Save 4 files?' });
  await expect(question).toContainText('Wall (WALL) from 2 mm to 3 mm');
  await shot(page, 'save-1440');
  expect(readFileSync(at('bracket.py'), 'utf8')).toBe(script);
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(frame).not.toContainText('Not saved');
  await expect(wall).toHaveValue('3');
  expect(readFileSync(at('bracket.py'), 'utf8')).toBe(
    script.replace('WALL = 2.0  #', 'WALL = 3.0  #'),
  );
  expect(readFileSync(at('bracket.step')).equals(step)).toBe(false);
  expect(parts()[0]!.size).toEqual([60, 40, 3]);
  await expect(panel).toContainText('From bracket.py.');
  await expect(panel).not.toContainText('was changed since');
  const { changes } = await apiJson<{ changes: { path: string; made_by: string }[] }>(
    request,
    'GET',
    `/v1/sessions/${conversation.sessionId}/diffs`,
  );
  const saved = changes.filter((row) => row.made_by === 'person').map((row) => row.path);
  expect(saved.map((path) => path.split('/').at(-1)).sort()).toEqual([
    'bracket.parts.json',
    'bracket.py',
    'bracket.step',
    'bracket.stl',
  ]);
  await closeNotifications(page);
  await send(page, 'how thick is the plate now?');
  await expect(log.getByText('You made it 3 mm.')).toBeVisible({ timeout: 60_000 });

  // Corners rounder than the plate is wide cannot be made: the view says which line that is.
  const round = panel.getByRole('spinbutton', { name: 'Round', exact: true });
  await round.fill('25');
  await round.press('Enter');
  await expect(failure).toContainText('The part could not be built.');
  await expect(failure).toContainText(
    'bracket.py, line 11 (plate = plate.edges("|Z").fillet(ROUND))',
  );
  await expect(panel.getByRole('button', { name: 'Save the part' })).toBeDisabled();
  await shot(page, 'failed-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(failure).toBeVisible();
  await shot(page, 'failed-390');

  // Closing it with that on screen asks first.
  await canvas.getByRole('tab', { name: 'bracket.step', exact: true }).click({ button: 'middle' });
  const unsaved = page.getByRole('alertdialog', { name: 'Close without saving?' });
  await expect(unsaved).toContainText('bracket.step');
  await unsaved.getByRole('button', { name: 'Keep editing' }).click();
  await round.fill('5');
  await round.press('Enter');
  await expect(failure).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Save the part' })).toBeEnabled();
  await shot(page, 'dimensions-390');
  await panel.getByRole('button', { name: 'Undo changes' }).click();
  await expect(frame).not.toContainText('Not saved');

  // Among the results it is one version of the part, with the same script beside it. What is saved
  // from there is the next version, and the tab goes to that.
  await page.setViewportSize({ width: 1440, height: 900 });
  await canvas.getByRole('tab', { name: 'bracket.step', exact: true }).click({ button: 'middle' });
  const results = await showWorkbenchList(page, 'Artifacts');
  await results
    .getByRole('button', { name: /bracket\.step/u })
    .last()
    .click();
  await tools.getByRole('button', { name: 'Dimensions', exact: true }).click();
  await expect(wall).toHaveValue('3');
  await wall.fill('4');
  await wall.press('Enter');
  await panel.getByRole('button', { name: 'Save the part', exact: true }).click();
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect.poll(() => parts()[0]!.size).toEqual([60, 40, 4]);
  await expect(wall).toHaveValue('4');
  await expect(frame).not.toContainText('Not saved');
  await shot(page, 'version-1440');
});
