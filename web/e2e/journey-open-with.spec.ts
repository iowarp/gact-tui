import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type FrameLocator,
  type Locator,
  type Page,
} from '@playwright/test';
import { openFrameOpenMenu } from './file-viewer-setup';
import {
  agentCheckoutPath,
  apiJson,
  composerInput,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
  showWorkbenchList,
} from './real-stack';

/*
 * Which viewer opens a file, and a plugin that arrives while a conversation is open. Two
 * plugins of clio-agent's fixtures have a viewer for `.track` files: field-lab from a
 * marketplace, and track-book, which the person saves in My plugins and accepts.
 */

registerRealStack();

const SHOTS = process.env['PLUGIN_VIEW_SHOTS'];
const FIXTURES = ['tests', 'fixtures', 'view_plugin'] as const;

function pageOf(page: Page, title: string): FrameLocator {
  return page.frameLocator(`iframe[aria-label="${title}"]`).frameLocator('iframe');
}

function canvasOf(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Workspace canvas' });
}

function track(heights: number[]): Buffer {
  const bytes = Buffer.alloc(heights.length * 4);
  heights.forEach((height, index) => bytes.writeFloatLE(height, index * 4));
  return bytes;
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Install field-lab as a person does. */
async function installFieldLab(request: APIRequestContext): Promise<void> {
  const { plugins } = await apiJson<{ plugins: { id: string }[] }>(request, 'GET', '/v1/plugins');
  if (plugins.some(({ id }) => id === 'field-lab')) return;
  const { marketplace } = await apiJson<{ marketplace: string }>(
    request,
    'POST',
    '/v1/plugins/marketplaces',
    { source: agentCheckoutPath(...FIXTURES, 'field-lab') },
  );
  await apiJson(request, 'POST', `/v1/plugins/marketplaces/${marketplace}/trust`, {});
}

interface MyPlugins {
  folders: { personal: string };
  plugins: { ref: string; waiting: { version: string } | null }[];
}

async function openWith(page: Page): Promise<Locator> {
  const viewer = canvasOf(page).locator('[data-slot="file-viewer"]');
  await openFrameOpenMenu(page, viewer.locator('[data-slot="frame-bar"]'));
  await page.getByRole('menuitem', { name: 'Open with…' }).click();
  const chooser = page.getByRole('dialog', { name: 'Open with' });
  await expect(chooser).toBeVisible();
  return chooser;
}

/** Open the shown file with a viewer, and for every file of its type when `always`. */
async function pick(page: Page, name: RegExp, always?: boolean): Promise<void> {
  const chooser = await openWith(page);
  await chooser.getByRole('radio', { name }).click();
  if (always !== undefined)
    await chooser.getByRole('checkbox', { name: /^Always open/u }).setChecked(always);
  await chooser.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(chooser).toHaveCount(0);
}

test('a viewer opens a file wherever it is, and the person picks which', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Tracks', { approval_mode: 'bypass' });
  await installFieldLab(request);
  const walk = track([1, 4, 2.5, 3]);
  writeFileSync(join(conversation.root, 'walk.track'), walk);
  writeFileSync(join(conversation.root, 'notes.md'), '# Dune notes\n\nA **steep** slope.\n');
  await apiJson(request, 'POST', `/v1/sessions/${conversation.sessionId}/artifacts/pin`, {
    path: 'walk.track',
  });
  await apiJson(request, 'PUT', `/v1/workspaces/${conversation.workspaceId}/views/viewers/choice`, {
    file_type: '.track',
    viewer: null,
  });
  await scriptModel(request, [], 'Seen.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);

  // Nothing of someone else's marketplace opens a file by itself.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  const canvas = canvasOf(page);
  await expect(canvas.getByText('No viewer for .track yet')).toBeVisible();
  const chooser = await openWith(page);
  await expect(chooser.getByRole('radio')).toHaveCount(2);
  await expect(chooser.getByRole('radio', { name: /Plain text/u })).toBeChecked();
  await shot(page, 'open-with-1440');
  await page.keyboard.press('Escape');
  await pick(page, /^Track Field lab/u, true);
  const readout = pageOf(page, 'Track').getByRole('status');
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');
  await shot(page, 'workspace-file-1440');

  // For this file alone: its bytes as text, and back.
  await pick(page, /^Plain text/u, false);
  await expect(page.locator('iframe[aria-label="Track"]')).toHaveCount(0);
  await expect(canvas.getByRole('tabpanel', { name: 'Source' }).first()).toBeVisible();
  await pick(page, /^Track Field lab/u, true);
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');

  // Kept by the service: loaded again, the file opens with it.
  await page.reload();
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');

  // A version of an artifact.
  await showWorkbenchList(page, 'Artifacts');
  await page
    .getByRole('region', { name: 'Artifacts list', exact: true })
    .getByText('walk.track')
    .first()
    .click();
  await expect(canvas.locator('[data-slot="file-viewer"]')).toBeVisible();
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');
  await shot(page, 'artifact-1440');

  // A file attached to a message.
  await page.getByLabel('Upload files', { exact: true }).setInputFiles({
    name: 'run.track',
    mimeType: 'application/octet-stream',
    buffer: track([5, 6, 7]),
  });
  await expect(page.getByRole('main').getByText('run.track').first()).toBeVisible();
  await send(page, 'here is my run');
  await expect(page.getByText('Seen.')).toBeVisible({ timeout: 60_000 });
  await showWorkbenchList(page, 'Sources');
  await page
    .getByRole('region', { name: 'Sources list', exact: true })
    .getByText('run.track')
    .first()
    .click();
  await expect(readout).toHaveText('3 points, 5 to 7 m, start to end');
  await shot(page, 'attached-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(readout).toBeVisible();
  await openWith(page);
  await shot(page, 'open-with-390');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });

  // CLIO's own viewers are in the same list.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'notes.md', exact: true }).click();
  await expect(canvas.getByRole('heading', { name: 'Dune notes' })).toBeVisible();
  await pick(page, /^Plain text/u);
  await expect(canvas.getByRole('heading', { name: 'Dune notes' })).toHaveCount(0);
  await expect(canvas.getByText('# Dune notes')).toBeVisible();
  await (await openWith(page)).getByRole('button', { name: 'Back to the default' }).click();
  await expect(canvas.getByRole('heading', { name: 'Dune notes' })).toBeVisible();

  // Back to the default for the type of file, where text is all there is.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');
  await (await openWith(page)).getByRole('button', { name: 'Back to the default' }).click();
  await expect(canvas.getByText('No viewer for .track yet')).toBeVisible();
});

/** Keep the word that plugins changed from the app's global stream once `missPlugins` is set. */
async function canMissPluginEvents(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const ask = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const answer = await ask(input, init);
      const address = new URL(input instanceof Request ? input.url : input, location.href);
      if (address.pathname !== '/v1/events' || !answer.body) return answer;
      let held = '';
      const frames = new TransformStream<string, string>({
        transform(text, out) {
          const parts = (held + text).split(/(?<=\r?\n\r?\n)/u);
          held = /\r?\n\r?\n$/u.test(parts.at(-1)!) ? '' : parts.pop()!;
          for (const frame of parts)
            if (!('missPlugins' in window && frame.includes('plugins.updated'))) out.enqueue(frame);
        },
      });
      const body = answer.body
        .pipeThrough(new TextDecoderStream())
        .pipeThrough(frames)
        .pipeThrough(new TextEncoderStream());
      return new Response(body, answer);
    };
  });
}

const TRACK_GUIDE = `\
from clio import Capability, Plugin, Tab


class TrackGuide(Plugin):
    """Says what the agent writes about a track."""

    title = "Track guide"
    tabs = [Tab("guide", title="Track guide", icon="list", page="views/book.html")]
    capabilities = [Capability.answer]
`;

test('an accepted plugin brings its tab, its page and its viewer, and takes them away', async ({
  page,
  request,
}) => {
  // The person decides here: a conversation that accepts everything answers about a saved plugin
  // by itself, as soon as it is open.
  const conversation = await newConversation(request, 'Track book', { approval_mode: 'ask' });
  await installFieldLab(request);
  writeFileSync(join(conversation.root, 'walk.track'), track([1, 4, 2.5, 3]));
  writeFileSync(join(conversation.root, 'cut.track'), track([1, 2]).subarray(0, 7));
  await apiJson(request, 'PUT', `/v1/workspaces/${conversation.workspaceId}/views/viewers/choice`, {
    file_type: '.track',
    viewer: 'field-lab/track',
  });
  await scriptModel(request, [], 'Ready to read tracks.');
  await canMissPluginEvents(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  const strip = page.getByRole('toolbar', { name: 'Workbench lists', exact: true });
  const readout = pageOf(page, 'Track').getByRole('status');
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');
  const launcher = strip.getByRole('button', { name: 'Track book', exact: true });
  const leftBar = page.getByRole('button', { name: 'Track shelf', exact: true });
  await expect(launcher).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));

  // The person saves the plugin in My plugins and accepts it, and one that follows the answer.
  const { folders } = await apiJson<MyPlugins>(request, 'GET', '/v1/plugins/mine');
  const mine = join(folders.personal, 'track-book');
  cpSync(agentCheckoutPath(...FIXTURES, 'track-book'), mine, { recursive: true });
  const guide = join(folders.personal, 'track-guide');
  cpSync(mine, guide, { recursive: true });
  writeFileSync(join(guide, 'plugin.py'), TRACK_GUIDE);
  const { plugins } = await apiJson<MyPlugins>(request, 'GET', '/v1/plugins/mine');
  await expect(launcher).toHaveCount(0);
  for (const name of ['track-book', 'track-guide']) {
    const { ref, waiting } = plugins.find((row) => row.ref.endsWith(`/${name}`))!;
    await apiJson(request, 'POST', '/v1/plugins/mine/accept', { ref, version: waiting!.version });
  }
  // Its page in the left bar needs no conversation, and its viewer none either.
  await expect(leftBar).toBeVisible();
  const book = pageOf(page, 'Track book');

  // Nor does its tab, nor one that follows the answer: there is none to follow yet. Both are
  // the conversation's own once the first message has made it.
  // The address changes before the page does: until the new conversation asks for its own tabs,
  // the strip is the one of the conversation before.
  const ownTabs = page.waitForResponse(
    (answer) => answer.url().includes('/v1/plugin-tabs?') && answer.request().method() === 'GET',
  );
  await page.getByRole('button', { name: 'New conversation in Track book', exact: true }).click();
  await expect(page).toHaveURL(/\/new$/u);
  await ownTabs;
  await launcher.click();
  await expect(book.getByRole('heading', { name: 'Track book' })).toBeVisible();
  await strip.getByRole('button', { name: 'Track guide', exact: true }).click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const guidePage = pageOf(page, 'Track guide').getByRole('heading', { name: 'Track book' });
  await expect(guidePage).toBeVisible();
  await shot(page, 'new-conversation-1440');
  await send(page, 'a new walk');
  await expect(page).toHaveURL(/\/sessions\//u, { timeout: 60_000 });
  await expect(guidePage).toBeVisible({ timeout: 60_000 });
  await page.getByRole('tab', { name: /Track book/u }).click();
  await expect(book.getByRole('heading', { name: 'Track book' })).toBeVisible();
  await shot(page, 'conversation-began-1440');
  await page.goBack();
  await expect(page).toHaveURL(conversation.url);

  // The open conversation takes the plugin up at its next message.
  await send(page, 'what can you do with tracks?');
  await expect(launcher).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Ready to read tracks.')).toBeVisible({ timeout: 60_000 });
  await launcher.click();
  await expect(book.getByRole('heading', { name: 'Track book' })).toBeVisible();
  await expect(book.locator('#loaded')).not.toBeEmpty();
  const loaded = await book.locator('#loaded').textContent();
  await shot(page, 'accepted-tab-1440');

  // A second viewer for the same files is offered, and takes over nothing.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');
  await pick(page, /^Track list Track book/u);
  const list = pageOf(page, 'Track list');
  await expect(list.getByRole('listitem')).toHaveText(['1 m', '4 m', '2.5 m', '3 m']);

  // One it cannot show goes to the next viewer, and the person reads why, once.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'cut.track', exact: true }).click();
  await expect(page.locator('iframe[aria-label="Track"]')).toBeVisible();
  await pick(page, /^Track list Track book/u);
  await expect(page.getByText('Track list cannot show this file')).toHaveCount(1);
  await expect(page.locator('iframe[aria-label="Track"]')).toBeVisible();
  await expect((await openWith(page)).getByRole('radio', { name: /Track list/u })).toHaveCount(0);
  await shot(page, 'declined-1440');
  await page.keyboard.press('Escape');

  // The tab kept its page all the while.
  await launcher.click();
  await expect(book.locator('#loaded')).toHaveText(loaded!);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(book.getByRole('heading', { name: 'Track book' })).toBeVisible();
  await shot(page, 'accepted-tab-390');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Removed, its page and viewer go, also without a reload, and what is open of it says so. They
  // follow one list, so they do even when the app misses the word that plugins changed.
  await page.evaluate(() => Object.assign(window, { missPlugins: true }));
  rmSync(mine, { recursive: true });
  rmSync(guide, { recursive: true });
  await apiJson<MyPlugins>(request, 'GET', '/v1/plugins/mine');
  await expect(launcher).toHaveCount(0);
  await expect(page.locator('iframe[aria-label="Track book"]')).toHaveCount(0);
  await expect(leftBar).toHaveCount(0);
  await expect(canvas.getByText('Track book is not available')).toBeVisible();
  await shot(page, 'removed-tab-1440');
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'walk.track', exact: true }).click();
  await expect(canvas.getByText('Track list is not available')).toBeVisible();
  await canvas.getByRole('button', { name: 'Open without it' }).last().click();
  await expect(readout).toHaveText('4 points, 1 to 4 m, start to end');
  expect(await page.evaluate(() => 'notReloaded' in window)).toBe(true);
  await expect(composerInput(page)).toBeVisible();
});
