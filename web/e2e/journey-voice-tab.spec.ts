import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type FrameLocator,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  agentCheckoutPath,
  agentHeaders,
  agentUrl,
  apiJson,
  composerInput,
  conversationLog,
  decisionCard,
  newConversation,
  registerRealStack,
  scriptModel,
  temporaryFolder,
} from './real-stack';

/*
 * A plugin's tab that is a voice for CLIO: clio-agent's talking-tab fixture plays a tone by
 * itself, opens a live connection to itself, shows the answer as it is written, covers the
 * conversation, has CLIO listen, and hears the microphone. The browser's microphone is Chromium's
 * own fake device, and the dictation service is a socket answered here; the app's dictation, the
 * agent and its event stream are the shipped ones.
 */

registerRealStack();

const TALKING_TAB = agentCheckoutPath('tests', 'fixtures', 'view_plugin', 'talking-tab');
const SHOTS = process.env['PLUGIN_VIEW_SHOTS'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Install the plugin at `source`, trust it, and give it to the conversation's agent. */
async function carry(request: APIRequestContext, source: string, sessionId: string): Promise<void> {
  const { plugins } = await apiJson<{ plugins: { id: string; marketplace: string }[] }>(
    request,
    'GET',
    '/v1/plugins',
  );
  for (const { id, marketplace } of plugins)
    if (id === 'talking-tab')
      await request.delete(`${agentUrl}/v1/plugins/marketplaces/${marketplace}`, {
        headers: agentHeaders,
      });
  const { marketplace } = await apiJson<{ marketplace: string }>(
    request,
    'POST',
    '/v1/plugins/marketplaces',
    { source },
  );
  await apiJson(request, 'POST', `/v1/plugins/marketplaces/${marketplace}/trust`, {});
  await apiJson(request, 'PATCH', `/v1/sessions/${sessionId}/agent`, { add: ['talking-tab'] });
}

/** ElevenLabs as the app's dictation speaks with it: it hears `words` in whatever comes. */
async function doubleDictation(page: Page, words: string): Promise<void> {
  await page.route('**/v1/voice', (route) => route.fulfill({ json: { has_key: true } }));
  await page.route('**/v1/voice/token', (route) => route.fulfill({ json: { token: 'test' } }));
  await page.routeWebSocket(/api\.elevenlabs\.io/u, (socket) => {
    let said = false;
    socket.send(JSON.stringify({ message_type: 'session_started' }));
    socket.onMessage((data) => {
      const { commit } = JSON.parse(String(data)) as { commit?: boolean };
      if (commit) {
        socket.send(
          JSON.stringify({ message_type: 'committed_transcript', text: said ? '' : words }),
        );
        said = true;
      } else if (!said) {
        socket.send(JSON.stringify({ message_type: 'partial_transcript', text: words }));
      }
    });
  });
}

const canvasOf = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'Workspace canvas' });
const voiceOf = (page: Page): FrameLocator =>
  page.frameLocator('iframe[aria-label="Voice"]').frameLocator('iframe');

async function openVoice(page: Page): Promise<FrameLocator> {
  await page.getByRole('button', { name: 'Show the workbench', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Workbench lists', exact: true })
    .getByRole('button', { name: 'Voice', exact: true })
    .click();
  return voiceOf(page);
}

const ANSWER =
  'The dune is 4 m high. Its slope faces east, and the wind moved it by 12 m since spring. ' +
  'Its crest is sharp, so the sand is still on its way. The next picture is due in a week, and ' +
  'shows whether it slows down where the grass begins.';

test('a tab reads the answer as it is written, listens, and covers the conversation', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'A voice for CLIO', {
    approval_mode: 'bypass',
  });
  await carry(request, TALKING_TAB, conversation.sessionId);
  await scriptModel(request, [
    {
      when: { user: 'how high' },
      reply: { text: ANSWER, thinking: 'The notes have the height.', typing_s: 6 },
    },
  ]);
  await doubleDictation(page, 'how high is the dune');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const voice = await openVoice(page);
  const canvas = canvasOf(page);

  // Nobody pressed anything in the page: it sounds, and is connected.
  await expect(voice.locator('#sound')).toHaveText('played');
  await expect(voice.locator('#live')).toHaveText('open');

  // CLIO says above the page what it may use, and has a switch for each.
  const uses = canvas.getByRole('group', { name: 'What this view may use' });
  await expect(uses).toContainText('This view may use your microphone');
  await shot(page, 'voice-1440');
  await voice.getByRole('button', { name: 'Hear me', exact: true }).click();
  await expect(voice.locator('#level')).toHaveText('hears you');
  await expect(uses).toContainText('This view hears your microphone now');
  await uses.getByRole('switch', { name: /microphone/u }).click();
  await expect(uses).toContainText('Your microphone is off for this view');
  await expect(voice.locator('#level')).toHaveText('off');
  await voice.getByRole('button', { name: 'Hear me', exact: true }).click();
  await expect(voice.locator('#level')).toHaveText('NotAllowedError');
  await uses.getByRole('switch', { name: /microphone/u }).click();

  // The page asks for the whole view, and the person can take it back with Escape.
  await voice.getByRole('button', { name: 'Whole view', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-maximized', 'true');
  await expect(voice.getByRole('button', { name: 'Beside the conversation' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(canvas).not.toHaveAttribute('data-maximized', 'true');
  await voice.getByRole('button', { name: 'Whole view', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-maximized', 'true');

  // CLIO's own dictation hears the question, and sends it once the person stops talking.
  await voice.getByRole('button', { name: 'Talk', exact: true }).click();
  const listening = canvas.getByRole('group', { name: /is listening/u });
  await expect(listening).toContainText('What you say is sent when you stop.');
  await expect(listening.locator('[data-slot="voice-level-meter"]')).toBeVisible();
  await expect(voice.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
  await shot(page, 'voice-listening-1440');
  await expect(voice.locator('#heard')).toHaveText('sent');
  await expect(listening).toHaveCount(0);

  // The answer comes to the page while the agent still writes it.
  const says = voice.locator('#says');
  await expect(says).toHaveText(ANSWER);
  await expect(voice.locator('#thinks')).toHaveText('The notes have the height.');
  await expect(voice.locator('body')).toHaveAttribute('data-ended', 'true');
  const came = (await voice.locator('body').getAttribute('data-came')) ?? '';
  expect(JSON.parse(came).length, 'it came in pieces').toBeGreaterThan(3);
  await test.info().attach('came.json', {
    body: JSON.stringify({ session: conversation.sessionId, came: JSON.parse(came) }),
    contentType: 'application/json',
  });
  await shot(page, 'voice-answer-1440');

  // Turned off, what is said waits in the message box.
  await uses.getByRole('switch', { name: /What you say/u }).click();
  await expect(uses).toContainText('What you say here waits in the message box');
  await voice.getByRole('button', { name: 'Talk', exact: true }).click();
  await expect(listening).toContainText('What you say waits in the message box.');
  await expect(voice.locator('#heard')).toHaveText('drafted');
  await voice.getByRole('button', { name: 'Beside the conversation' }).click();
  await expect(canvas).not.toHaveAttribute('data-maximized', 'true');
  await expect(composerInput(page)).toHaveText('how high is the dune');

  // On a phone the same row and the same button.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(says).toBeVisible();
  await shot(page, 'voice-390');
  await voice.getByRole('button', { name: 'Whole view', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-maximized', 'true');
  await shot(page, 'voice-whole-390');
});

interface MyPlugins {
  folders: { personal: string };
  plugins: { ref: string; waiting: { version: string } | null }[];
}

test('in a new conversation the tab is there, and what is said to it is the first message', async ({
  page,
  request,
}) => {
  const { workspaceId } = await newConversation(request, 'A voice from the start', {
    approval_mode: 'bypass',
  });
  // No other copy of it: a conversation of an earlier journey had one by its own agent.
  const installed = await apiJson<{ plugins: { id: string; marketplace: string }[] }>(
    request,
    'GET',
    '/v1/plugins',
  );
  for (const { id, marketplace } of installed.plugins)
    if (id === 'talking-tab')
      await request.delete(`${agentUrl}/v1/plugins/marketplaces/${marketplace}`, {
        headers: agentHeaders,
      });
  // The person keeps the plugin in My plugins and accepts it: a new conversation has it.
  const { folders } = await apiJson<MyPlugins>(request, 'GET', '/v1/plugins/mine');
  const mine = join(folders.personal, 'talking-tab');
  cpSync(TALKING_TAB, mine, { recursive: true });
  let own = '';
  try {
    const { plugins } = await apiJson<MyPlugins>(request, 'GET', '/v1/plugins/mine');
    const { ref, waiting } = plugins.find((row) => row.ref.endsWith('/talking-tab'))!;
    own = ref;
    await apiJson(request, 'POST', '/v1/plugins/mine/accept', { ref, version: waiting!.version });
    await scriptModel(request, [
      { when: { user: 'how high' }, reply: { text: ANSWER, typing_s: 4 } },
    ]);
    await doubleDictation(page, 'how high is the dune');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/workspaces/${workspaceId}/new`);
    const voice = await openVoice(page);
    const canvas = canvasOf(page);

    // Before any message the page is there: it has nothing to follow yet, and it can listen.
    await expect(voice.locator('#says')).toHaveText('Ask something, by hand or aloud.');
    await expect(voice.locator('#sound')).toHaveText('played');
    await voice.getByRole('button', { name: 'Whole view', exact: true }).click();
    await expect(canvas).toHaveAttribute('data-maximized', 'true');
    await shot(page, 'voice-new-conversation-1440');

    // What the person says is the first message. It makes the conversation, the tab is the
    // conversation's from there, and it still covers it.
    await voice.getByRole('button', { name: 'Talk', exact: true }).click();
    await expect(page).toHaveURL(/\/sessions\//u, { timeout: 60_000 });
    const began = voiceOf(page);
    await expect(began.locator('#says')).toHaveText(ANSWER, { timeout: 60_000 });
    await expect(canvasOf(page)).toHaveAttribute('data-maximized', 'true');
    await shot(page, 'voice-first-message-1440');
    await began.getByRole('button', { name: 'Beside the conversation' }).click();
    await expect(conversationLog(page).getByText('how high is the dune')).toBeVisible();
  } finally {
    // One stack serves every journey: the next ones must not find this plugin in theirs.
    const removed = own
      ? await request.delete(`${agentUrl}/v1/plugins/mine?ref=${encodeURIComponent(own)}`, {
          headers: agentHeaders,
        })
      : undefined;
    rmSync(mine, { recursive: true, force: true });
    if (removed) expect(removed.ok(), await removed.text()).toBe(true);
  }
});

test('what a page needs and its plugin does not list is asked for', async ({ page, request }) => {
  const source = temporaryFolder();
  cpSync(TALKING_TAB, source, { recursive: true });
  const file = join(source, 'plugin.py');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(/ {8}Capability\.(?!answer|thinking).*\n/gu, ''),
  );
  const conversation = await newConversation(request, 'Not listed');
  await carry(request, source, conversation.sessionId);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const voice = await openVoice(page);

  // Its sound needs nobody's word. Its live connection does: once, and it opens after a reload.
  await expect(voice.locator('#sound')).toHaveText('played');
  const card = decisionCard(page, 'permission');
  await expect(card).toContainText('open live audio and video connections');
  await expect(card).toContainText('cannot limit where it goes');
  await shot(page, 'voice-asks-1440');
  await card.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(voice.locator('#live')).toHaveText('open');
  await expect(card).toHaveCount(0);

  await voice.getByRole('button', { name: 'Hear me', exact: true }).click();
  await expect(card).toContainText('use your microphone');
  await card.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(voice.locator('#level')).toHaveText('NotAllowedError');
});
