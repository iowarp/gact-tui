import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type FrameLocator,
  type Locator,
  type Page,
} from '@playwright/test';
import { openFrameDownloadMenu } from './file-viewer-setup';
import {
  agentCheckoutPath,
  apiJson,
  composerInput,
  decisionCard,
  modelJournal,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
  showWorkbenchList,
  type Conversation,
} from './real-stack';

/*
 * A plugin's own page, end to end: clio-agent's field-lab fixture brings a tab and a file
 * viewer, both plain HTML pages that use the kit clio-agent serves. The tab follows a data
 * function while the agent works, the viewer reads its file by range, and both have their
 * controls in CLIO's frame. A page that loads again shows another number, so what must not
 * reload is seen from inside the page.
 */

registerRealStack();

const fixture = (id: string) => agentCheckoutPath('tests', 'fixtures', 'view_plugin', id);
const SHOTS = process.env['PLUGIN_VIEW_SHOTS'];

/** Install the plugin as a person does, and give it to the conversation's agent. */
async function carryPlugin(
  request: APIRequestContext,
  id: string,
  sessionId?: string,
): Promise<void> {
  const { plugins } = await apiJson<{ plugins: { id: string }[] }>(request, 'GET', '/v1/plugins');
  if (!plugins.some((plugin) => plugin.id === id)) {
    const { marketplace } = await apiJson<{ marketplace: string }>(
      request,
      'POST',
      '/v1/plugins/marketplaces',
      { source: fixture(id) },
    );
    await apiJson(request, 'POST', `/v1/plugins/marketplaces/${marketplace}/trust`, {});
  }
  if (sessionId)
    await apiJson(request, 'PATCH', `/v1/sessions/${sessionId}/agent`, { add: [id] });
}

const carryFieldLab = (request: APIRequestContext, sessionId?: string) =>
  carryPlugin(request, 'field-lab', sessionId);

/** Pick a plugin's viewer for a kind of file, as Open with does. */
async function pickViewer(
  request: APIRequestContext,
  { workspaceId }: Conversation,
  file_type: string,
  viewer: string,
) {
  await apiJson(request, 'PUT', `/v1/workspaces/${workspaceId}/views/viewers/choice`, {
    file_type,
    viewer,
  });
}

const pickTrackViewer = (request: APIRequestContext, conversation: Conversation) =>
  pickViewer(request, conversation, '.track', 'field-lab/track');

/** A wedge of 4 by 2 by 1, as an ASCII STL. */
const WEDGE = (() => {
  const [a, b, c, d, e, f] = ['0 0 0', '4 0 0', '4 2 0', '0 2 0', '0 0 1', '0 2 1'];
  const faces = [
    [a, c, b],
    [a, d, c],
    [a, b, e],
    [d, f, c],
    [b, c, f],
    [b, f, e],
    [a, e, f],
    [a, f, d],
  ];
  const facet = (corners: (string | undefined)[]) =>
    `facet normal 0 0 0\nouter loop\n${corners.map((at) => `vertex ${at}`).join('\n')}\nendloop\nendfacet`;
  return `solid wedge\n${faces.map(facet).join('\n')}\nendsolid wedge\n`;
})();

function writeTrack(path: string, heights: number[]): void {
  const bytes = Buffer.alloc(heights.length * 4);
  heights.forEach((height, index) => bytes.writeFloatLE(height, index * 4));
  writeFileSync(path, bytes);
}

/** The plugin's page: a frame in CLIO's outer document, which is a frame in the app. */
function pageOf(page: Page, title: string): FrameLocator {
  return page.frameLocator(`iframe[aria-label="${title}"]`).frameLocator('iframe');
}

function canvasOf(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Workspace canvas' });
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test('a tab of a plugin follows its data, and its controls are CLIO’s', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Field work', { approval_mode: 'bypass' });
  await carryFieldLab(request, conversation.sessionId);
  await scriptModel(request, [
    {
      when: { user: 'dune', after_tool: 'note_down' },
      reply: { text: 'Both notes are kept.' },
    },
    {
      when: { user: 'dune' },
      reply: {
        calls: [
          { name: 'note_down', arguments: { text: 'The dune is 4 m high.' } },
          { name: 'note_down', arguments: { text: 'Its slope faces east.' } },
        ],
      },
    },
  ]);
  await page.addInitScript(() => {
    if (window === window.top)
      localStorage.setItem('clio.appearance.v1', JSON.stringify({ theme: 'system' }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);

  await page.getByRole('button', { name: 'Show the workbench', exact: true }).click();
  const strip = page.getByRole('toolbar', { name: 'Workbench lists', exact: true });
  await strip.getByRole('button', { name: 'Field notes', exact: true }).click();
  const canvas = canvasOf(page);
  const notes = pageOf(page, 'Field notes');
  await expect(notes.getByText('Nothing has been noted yet.')).toBeVisible();
  await expect(notes.locator('#loaded')).not.toBeEmpty();
  const loaded = await notes.locator('#loaded').textContent();
  await expect(canvas.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0);

  // The agent notes two things down; the page hears of it by itself.
  await send(page, 'note down what you see of the dune');
  const items = notes.getByRole('listitem');
  await expect(items).toHaveCount(2);
  // Made in one step, the calls may end in either order.
  const kept = await items.allTextContents();
  expect([...kept].sort()).toEqual(['Its slope faces east.', 'The dune is 4 m high.']);
  const frame = canvas.getByRole('region', { name: 'Field notes', exact: true });
  await expect(frame.getByText('2 notes', { exact: true })).toBeVisible();
  await shot(page, 'tab-1440');

  // The page's button is in CLIO's toolbar, and its press reaches the page.
  const order = frame.getByRole('button', { name: 'Newest first', exact: true });
  await order.click();
  await expect(items).toHaveText([...kept].reverse());
  await expect(order).toHaveAttribute('aria-pressed', 'true');

  // Maximised, restored, left and found again: the same page all the while.
  await canvas.getByRole('button', { name: 'Maximize canvas', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-maximized', 'true');
  await expect(notes.locator('#loaded')).toHaveText(loaded!);
  await shot(page, 'tab-maximised-1440');
  await canvas
    .getByRole('button', { name: 'Restore canvas beside conversation', exact: true })
    .click();
  await showWorkbenchList(page, 'Files');
  await strip.getByRole('button', { name: 'Field notes', exact: true }).click();
  await expect(notes.locator('#loaded')).toHaveText(loaded!);

  // The page has the keyboard to itself; Escape gives it back.
  await notes.getByText('Its slope faces east.').click();
  const focused = () => page.evaluate(() => document.activeElement?.tagName);
  expect(await focused()).toBe('IFRAME');
  await page.keyboard.press('Escape');
  await expect.poll(focused).not.toBe('IFRAME');

  // Loaded again on request, the page is another and has its settings back.
  await frame.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Reload view' }).click();
  await expect(items).toHaveText([...kept].reverse());
  await expect(notes.locator('#loaded')).not.toHaveText(loaded!);

  // The page follows CLIO's theme.
  await expect(notes.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(notes.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(items.first()).toBeVisible();
  await shot(page, 'tab-390-dark');
});

test('a button of a page runs the plugin’s tool, and the agent sees the tab', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Field work by hand');
  await carryFieldLab(request, conversation.sessionId);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await scriptModel(request, [], 'Ready.');
  await send(page, 'good morning');
  await expect(page.getByText('Ready.')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Show the workbench', exact: true }).click();
  const strip = page.getByRole('toolbar', { name: 'Workbench lists', exact: true });
  await strip.getByRole('button', { name: 'Field notes', exact: true }).click();
  const notes = pageOf(page, 'Field notes');
  await expect(notes.getByText('Nothing has been noted yet.')).toBeVisible();

  // The page has the result, and hears of the call as it hears of the agent's.
  await notes.getByRole('textbox', { name: 'New note' }).fill('The dune moved.');
  await notes.getByRole('button', { name: 'Keep it', exact: true }).click();
  await expect(notes.locator('#said')).toHaveText('Kept');
  await expect(notes.getByRole('listitem')).toHaveText(['The dune moved.']);

  // Where the tool asks, the card says which page asked. A no is the page's to show.
  const card = decisionCard(page, 'permission');
  await notes.getByRole('button', { name: 'Sign off', exact: true }).click();
  await expect(card).toContainText('Sign the notes off');
  await expect(card).toContainText('The page Field notes of the plugin Field lab');
  await shot(page, 'page-tool-card-1440');
  await card.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(notes.locator('#said')).toContainText('refused:');
  // On a phone the tab covers the conversation, so the card is above the page.
  await page.setViewportSize({ width: 390, height: 844 });
  await notes.getByRole('button', { name: 'Sign off', exact: true }).click();
  const above = canvasOf(page).locator('[data-interaction-kind="permission"]');
  await expect(above).toBeVisible();
  await shot(page, 'page-tool-card-390');
  await above.getByRole('button', { name: 'Approve once', exact: true }).click();
  await expect(notes.locator('#said')).toHaveText('Signed by Ada');
  await expect(card).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  // The conversation has the calls, and says who made them.
  const log = page.getByRole('log', { name: 'Conversation' });
  await log.getByRole('button', { name: /Called 3 tools/u }).click();
  await expect(log).toContainText('Note down');
  await log
    .getByRole('button', { name: /Note down/u })
    .first()
    .click();
  await log.getByRole('button', { name: /Technical details for Note down/u }).click();
  await expect(page.getByRole('dialog')).toContainText(
    'You, on the page Field notes of the plugin Field lab',
  );
  await shot(page, 'page-tool-details-1440');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await shot(page, 'page-tool-conversation-1440');

  // What the tab shows is beside the person's next message, and the agent can look at it.
  await scriptModel(
    request,
    [
      { when: { after_tool: 'search_tools' }, reply: { calls: [{ name: 'look_at_view' }] } },
      {
        when: { user: 'how does the tab look' },
        reply: { calls: [{ name: 'search_tools', arguments: { query: 'select:look_at_view' } }] },
      },
    ],
    'The tab lists one note.',
  );
  await send(page, 'how does the tab look');
  await expect(page.getByText('The tab lists one note.')).toBeVisible({ timeout: 60_000 });
  const journal = JSON.stringify(await modelJournal(request));
  expect(journal).toContain('has the tab Field notes open on screen');
  expect(journal).toContain('Field notes: 1');
  expect(journal).toContain('This image is what the view');
  expect(journal).not.toContain('snapshot_failed');
  await shot(page, 'tab-looked-at-1440');
});

test('a page made of CLIO’s own parts works and looks as the app does', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Samples');
  await carryPlugin(request, 'sample-bench', conversation.sessionId);
  const faults: string[] = [];
  page.on('console', (message) => {
    // Chromium says so of every plugin page: its policy names a directive only others know.
    if (message.type() === 'error' && !message.text().includes("directive 'webrtc'"))
      faults.push(message.text());
  });
  page.on('pageerror', (error) => faults.push(error.message));
  await page.addInitScript(() => {
    if (window === window.top)
      localStorage.setItem('clio.appearance.v1', JSON.stringify({ theme: 'system' }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await page.getByRole('button', { name: 'Show the workbench', exact: true }).click();
  const strip = page.getByRole('toolbar', { name: 'Workbench lists', exact: true });
  await strip.getByRole('button', { name: 'Samples', exact: true }).click();
  const bench = pageOf(page, 'Samples');
  const table = bench.getByRole('grid', { name: 'Samples' });
  await expect(table).toHaveAttribute('aria-rowcount', '401');
  // The table draws the rows in view, not all of them.
  await expect(table.getByText('S-001', { exact: true })).toBeVisible();
  await expect(table.getByText('S-400', { exact: true })).toHaveCount(0);
  await shot(page, 'parts-1440-light');

  // A menu opens over the page, and the choice reaches the page's own state.
  await bench.getByRole('button', { name: 'Every site' }).click();
  await expect(bench.getByRole('menuitem')).toHaveText(['Dune', 'Terrace', 'Fan']);
  await shot(page, 'parts-menu-1440-light');
  await bench.getByRole('menuitem', { name: 'Fan', exact: true }).click();
  await expect(table).toHaveAttribute('aria-rowcount', '134');
  await expect(table.getByText('S-001', { exact: true })).toHaveCount(0);

  // The slider is one for the keyboard, and what is left out gives an empty state.
  const least = bench.getByRole('slider', { name: 'Least depth' });
  await least.focus();
  await least.press('End');
  await expect(bench.getByText('No sample is that deep')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(bench.locator('html')).toHaveAttribute('data-theme', 'dark');
  await shot(page, 'parts-empty-1440-dark');
  await bench.getByRole('button', { name: 'Start over' }).last().click();
  await expect(table).toHaveAttribute('aria-rowcount', '401');
  // A control's colour is the app's own, in the theme in use.
  const primary = () => getComputedStyle(document.documentElement).getPropertyValue('--primary');
  expect(await bench.locator('html').evaluate(primary)).toBe(await page.evaluate(primary));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table).toBeVisible();
  await shot(page, 'parts-390-dark');

  // Its viewer draws a mesh with CLIO's own viewport: a drag turns it, a button turns it back.
  await page.setViewportSize({ width: 1440, height: 900 });
  await pickViewer(request, conversation, '.scan', 'sample-bench/solid');
  writeFileSync(join(conversation.root, 'wedge.scan'), WEDGE);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'wedge.scan', exact: true }).click();
  const solid = pageOf(page, 'Solid');
  await expect(solid.getByRole('status')).toHaveText('8 triangles, 4 x 2 x 1');
  await shot(page, 'solid-1440-dark');
  const canvas = solid.locator('canvas');
  await canvas.hover();
  await page.mouse.down();
  await page.mouse.move(1180, 420, { steps: 6 });
  await page.mouse.up();
  await expect(solid.getByRole('status')).toHaveText('Turned');
  await shot(page, 'solid-turned-1440-dark');
  await canvasOf(page).getByRole('button', { name: 'Reset view', exact: true }).click();
  await expect(solid.getByRole('status')).toHaveText('From the start');
  expect(faults).toEqual([]);
});

test('a surface in a page is drawn by CLIO’s own renderer, and its button runs the tool', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Dives');
  await carryPlugin(request, 'dive-log', conversation.sessionId);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await page.getByRole('button', { name: 'Show the workbench', exact: true }).click();
  const strip = page.getByRole('toolbar', { name: 'Workbench lists', exact: true });
  await strip.getByRole('button', { name: 'Dives', exact: true }).click();
  const dives = pageOf(page, 'Dives');
  await expect(dives.getByText('5 dives, 0 checked')).toBeVisible();
  await expect(dives.locator('[data-slot="a2ui-chart"] canvas')).toBeVisible();
  await expect(dives.getByRole('cell', { name: 'D-04' })).toBeVisible();
  await shot(page, 'a2ui-1440');

  // The button runs the plugin's tool; the surface follows, and the typed text stays.
  const which = dives.getByLabel('Dive', { exact: true });
  const check = dives.getByRole('button', { name: 'Mark checked', exact: true });
  await which.fill('D-04');
  await check.click();
  await expect(dives.getByText('5 dives, 1 checked')).toBeVisible();
  await expect(which).toHaveValue('D-04');
  // The tool's own failure is said where the person pressed.
  await which.fill('D-99');
  await check.click();
  await expect(dives.getByText('There is no dive D-99.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(which).toBeVisible();
  await shot(page, 'a2ui-390');
  await expect(page.getByRole('button', { name: /Called 2 tools/u })).toHaveCount(1);
});

test('a viewer of a plugin reads its file by range and follows it', async ({ page, request }) => {
  const conversation = await newConversation(request, 'Tracks');
  await carryFieldLab(request);
  await pickTrackViewer(request, conversation);
  const track = join(conversation.root, 'walk.track');
  writeTrack(track, [1, 4, 2.5, 3]);
  writeFileSync(join(conversation.root, 'walk.marks'), 'start');
  const ranges: string[] = [];
  page.on('request', (sent) => {
    if (/\/views\/openings\/[^/]+\/file\?/u.test(sent.url()))
      ranges.push(sent.headers()['range'] ?? '');
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);

  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  const canvas = canvasOf(page);
  const viewer = canvas.locator('[data-slot="file-viewer"]');
  const view = pageOf(page, 'Track');
  const readout = view.getByRole('status');
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end, with walk.marks');
  expect(ranges.slice(0, 2)).toEqual(['bytes=0-3', 'bytes=12-15']);
  await expect(viewer.getByText('4 points', { exact: true })).toBeVisible();
  await shot(page, 'viewer-1440');

  // Its button, its bytes from a data function, and its format beside the download.
  await viewer.getByRole('button', { name: 'Turn around', exact: true }).click();
  await expect(readout).toHaveText('4 points, 1 to 4 m, end to start, with walk.marks');
  await viewer.getByRole('button', { name: 'Turn around', exact: true }).click();
  await expect(readout).toContainText('start to end');
  await openFrameDownloadMenu(page, viewer.locator('[data-slot="frame-bar"]'));
  const exported = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /CSV/u }).click();
  const saved = await exported;
  expect(saved.suggestedFilename()).toBe('walk.track.csv');
  expect(readFileSync((await saved.path())!, 'utf8')).toBe('height\n1\n4\n2.5\n3\n');

  // What the person picks in the page goes into their message, and so does its question.
  await view.locator('canvas').click({ position: { x: 16, y: 100 } });
  await viewer.getByRole('button', { name: 'Add selection to message: Point 1' }).click();
  await expect(page.getByRole('main')).toContainText('Point 1');
  await viewer.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Ask about this track' }).click();
  await expect(composerInput(page)).toContainText('What stands out in walk.track?');
  await shot(page, 'viewer-message-1440');

  // The agent looks at the page, and its question carries what is on screen.
  await scriptModel(
    request,
    [
      { when: { after_tool: 'search_tools' }, reply: { calls: [{ name: 'look_at_view' }] } },
      {
        when: { user: 'stands out' },
        reply: { calls: [{ name: 'search_tools', arguments: { query: 'select:look_at_view' } }] },
      },
    ],
    'Four points, and one stands out.',
  );
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Four points, and one stands out.')).toBeVisible({
    timeout: 60_000,
  });
  const journal = JSON.stringify(await modelJournal(request));
  expect(journal).toContain('Point 1 of the track is 1 m high.');
  expect(journal).toContain('Track of 4 points, 1 to 4 m');
  expect(journal).not.toContain('snapshot_failed');

  // The file changes on disk, and the page is told.
  writeTrack(track, [1, 4, 2.5, 3, 9]);
  await expect(readout).toHaveText('5 points, 1 to 9 m, start to end, with walk.marks');

  // A link is shown whole and waits for the person.
  await viewer.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'How to read a track' }).click();
  const link = viewer.getByRole('group', { name: 'Field lab wants to open a link' });
  await expect(link).toContainText('https://example.org/reading-a-track');
  await shot(page, 'viewer-link-1440');
  await link.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(link).toHaveCount(0);

  // In a conversation, a host the plugin does not list is asked about as any permission is.
  await viewer.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Compare with the reference' }).click();
  await expect(readout).toHaveText('The reference could not be reached.');
  const card = decisionCard(page, 'permission');
  await expect(card).toContainText('reference.example.net');
  await expect(card).toContainText('It is on the internet.');
  await shot(page, 'host-permission-1440');
  await card.getByRole('button', { name: 'Decline' }).click();
  await expect(card).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(readout).toBeVisible();
  await shot(page, 'viewer-390');

  // A file the page opens is a tab of CLIO's, like any other.
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewer.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open the marks' }).click();
  await expect(canvas.getByRole('tab', { name: 'walk.marks' })).toBeVisible();
});

test('with no conversation open, what a view asks is above it', async ({ page, request }) => {
  const conversation = await newConversation(request, 'Tracks alone');
  await carryFieldLab(request);
  await pickTrackViewer(request, conversation);
  writeTrack(join(conversation.root, 'walk.track'), [2, 1, 3]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/workspaces/${conversation.workspaceId}/new`);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  const viewer = canvasOf(page).locator('[data-slot="file-viewer"]');
  const readout = pageOf(page, 'Track').getByRole('status');
  await expect(readout).toHaveText('3 points, 1 to 3 m, start to end');

  await viewer.getByRole('button', { name: 'File actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Compare with the reference' }).click();
  const question = viewer.getByRole('group', {
    name: 'Let Field lab connect to reference.example.net?',
  });
  await expect(question).toContainText('It is on the internet.');
  await expect(readout).toHaveText('The reference could not be reached.');
  await shot(page, 'host-question-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(question).toBeVisible();
  await shot(page, 'host-question-390');
  // A yes loads the page again, now with that host in what it may reach.
  await question.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(readout).toHaveText('3 points, 1 to 3 m, start to end');

  // The plugin's page in the left bar is framed the same way, in a context of its own.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/plugins/field-lab/bench');
  await expect(pageOf(page, 'Bench').getByText('Nothing has been noted yet.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Bench', exact: true })).toBeVisible();
  await shot(page, 'left-bar-page-1440');

  // No conversation shows what its tool asks, so the page's frame does.
  const bench = pageOf(page, 'Bench');
  await bench.getByRole('button', { name: 'Sign off', exact: true }).click();
  const card = decisionCard(page, 'permission');
  await expect(card).toContainText('The page Bench of the plugin Field lab');
  await shot(page, 'left-bar-tool-card-1440');
  await card.getByRole('button', { name: 'Approve once', exact: true }).click();
  await expect(bench.locator('#said')).toHaveText('Signed by Ada');
  await expect(card).toHaveCount(0);
});

test('what the agent looks at and opens never takes the place of what the person reads', async ({
  page,
  request,
}) => {
  // The agent's own browser may be on its way when the first look asks for it.
  test.setTimeout(300_000);
  const conversation = await newConversation(request, 'Tracks beside a reader');
  await carryFieldLab(request);
  await pickTrackViewer(request, conversation);
  for (const [name, heights] of [
    ['walk.track', [1, 4, 2.5, 3]],
    ['ridge.track', [7, 9, 8]],
    ['shore.track', [0, 2]],
  ] as const)
    writeTrack(join(conversation.root, name), [...heights]);
  // Four faces, which only the app draws.
  const corners = ['0 0 0', '10 0 0', '0 10 0', '0 0 10'];
  const faces = corners.map((left) =>
    ['facet normal 0 0 0', 'outer loop']
      .concat(corners.filter((at) => at !== left).map((at) => `vertex ${at}`))
      .concat('endloop', 'endfacet')
      .join('\n'),
  );
  writeFileSync(
    join(conversation.root, 'cairn.stl'),
    `solid cairn\n${faces.join('\n')}\nendsolid cairn\n`,
  );
  const looks = (view: string) => ({ name: 'look_at_view', arguments: { view } });
  const opens = (path: string) => ({ name: 'show_in_workbench', arguments: { path } });
  // A picture is a message of its own, so what follows the look is the reply to anything else.
  const seen = 'The ridge is 9 m high.';
  await scriptModel(
    request,
    [
      {
        when: { user: 'highest point', step: 0 },
        reply: { calls: [{ name: 'search_tools', arguments: { query: 'select:look_at_view' } }] },
      },
      {
        when: { user: 'highest point', after_tool: 'search_tools' },
        reply: { calls: [looks('ridge.track'), looks('cairn.stl')] },
      },
      { when: { user: 'show me the ridge', step: 0 }, reply: { calls: [opens('ridge.track')] } },
      { when: { user: 'show me the ridge' }, reply: { text: 'The ridge has a tab.' } },
      {
        when: { user: 'and the shore', step: 0 },
        reply: { calls: [opens('shore.track')], delay_s: 4 },
      },
      { when: { user: 'and the shore' }, reply: { text: 'The shore has a tab.' } },
    ],
    seen,
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);

  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  const canvas = canvasOf(page);
  const readout = pageOf(page, 'Track').getByRole('status');
  await expect(readout).toContainText('4 points, 1 to 4 m');
  const row = canvas.locator('[data-slot="canvas-header"]');
  const tabs = row.getByRole('tab');
  const front = row.getByRole('tab', { selected: true });
  await expect(front).toHaveAccessibleName('walk.track');
  const before = await tabs.allTextContents();
  const log = page.getByRole('log', { name: 'Conversation' });

  // The agent looks at another file: CLIO shows it to itself, and nothing here changes.
  await send(page, 'which track has the highest point');
  await expect(log.getByText(seen)).toBeVisible({ timeout: 120_000 });
  const journal = JSON.stringify(await modelJournal(request));
  expect(journal).toContain('nothing they have open changed');
  expect(journal).toContain('Track of 3 points, 7 to 9 m');
  expect(journal).toContain('This image is cairn.stl');
  expect(journal).toContain('It was drawn off screen');
  await expect(page.locator('[data-slot="background-file-look"]')).toHaveCount(0);
  expect(await tabs.allTextContents()).toEqual(before);
  await expect(front).toHaveAccessibleName('walk.track');
  await expect(readout).toContainText('4 points, 1 to 4 m');
  await log.getByRole('button', { name: /Called 2 tools/u }).click();
  await expect(log).toContainText(/ridge\.track in the background/u);
  await expect(log).toContainText(/cairn\.stl in the background/u);
  await shot(page, 'looked-behind-1440');

  // What it opens for the person comes behind the file they are in, and says whose it is.
  await send(page, 'show me the ridge');
  await expect(log.getByText('The ridge has a tab.')).toBeVisible({ timeout: 60_000 });
  await expect(composerInput(page)).toBeFocused();
  const ridge = row.getByRole('tab', { name: /^ridge\.track\s*, opened by /u });
  await expect(ridge).toHaveAttribute('aria-selected', 'false');
  await expect(front).toHaveAccessibleName('walk.track');
  await expect(log).toContainText(/Opened\s*ridge\.track for you/u);
  await shot(page, 'opened-behind-1440');
  await ridge.click();
  await expect(readout).toContainText('3 points, 7 to 9 m');

  // Typing in one of the panel's lists is using it too.
  const files = await showWorkbenchList(page, 'Files');
  const search = files.getByRole('textbox');
  // They are typing there before their message is even taken: the composer leaves them the caret.
  let take = () => {};
  const typing = new Promise<void>((resolve) => (take = resolve));
  await page.route('**/v1/sessions/*/messages', async (route) => {
    if (route.request().method() === 'POST') await typing;
    await route.continue();
  });
  await send(page, 'and the shore');
  await files.getByRole('button', { name: 'Search files', exact: true }).click();
  await expect(search).toBeFocused();
  await page.keyboard.type('sh');
  take();
  await expect(log.getByText('The shore has a tab.')).toBeVisible({ timeout: 60_000 });
  await expect(row.getByRole('tab', { name: /^shore\.track\s*, opened by /u })).toHaveAttribute(
    'aria-selected',
    'false',
  );
  await expect(search).toBeFocused();
  await page.keyboard.type('ore');
  await expect(search).toHaveValue('shore');
  await shot(page, 'opened-while-typing-1440');

  // With the panel closed there is nothing to take the place of: it opens in front.
  await row.getByRole('tab', { name: /^shore\.track/u }).press('Delete');
  await page.getByRole('button', { name: 'Hide the workbench', exact: true }).click();
  await expect(canvas).toBeHidden();
  await send(page, 'and the shore, once more');
  await expect(front).toHaveAccessibleName(/^shore\.track\s*, opened by /u);
  await expect(readout).toContainText('2 points, 0 to 2 m');
  await shot(page, 'opened-in-front-1440');
});
