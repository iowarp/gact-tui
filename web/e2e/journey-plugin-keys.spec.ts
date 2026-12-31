import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  agentHeaders,
  agentUrl,
  apiJson,
  conversationLog,
  decisionCard,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
  temporaryFolder,
  type ScriptRule,
} from './real-stack';

/*
 * A key a plugin needs is asked for where the person is. One plugin is offered, and the person
 * gives its key as they add it. The agent makes another, whose key they leave for later: it is
 * asked for in the conversation when its tool needs it, and above its tab when that does. Each
 * goes on with the key, or says that none was given. The page and the agent never have it. What
 * the tab would send is asked about in both places, and a no reads as one on its page.
 */

registerRealStack();
test.describe.configure({ timeout: 600_000 });

const TURN = { timeout: 120_000 };
const FRONT = 'front-desk-k3y';
const BACK = 'back-desk-k3y';
const SHOTS = process.env['PLUGIN_KEYS_SHOTS'];
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
/** The same at the width of a phone, and back. */
async function shots(page: Page, name: string): Promise<void> {
  await shot(page, `${name}-1440`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await shot(page, `${name}-390`);
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** A service that lists its items for who has a key, and keeps each key it was sent. */
class Desk {
  readonly keys: string[] = [];
  private readonly server: Server = createServer((request, response) => {
    const key = request.headers.authorization ?? '';
    this.keys.push(key);
    const allowed = [`Bearer ${FRONT}`, `Bearer ${BACK}`].includes(key);
    response.writeHead(allowed ? 200 : 401, { 'content-type': 'application/json' });
    response.end(JSON.stringify(allowed ? ['a lamp', 'a book'] : []));
  });

  get host(): string {
    return `127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async open(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
  }
  close(): void {
    this.server.close();
  }
}

const desk = (name: 'Front' | 'Back', host: string) => `\
from clio import Capability, Plugin, PluginHost, SignIn, Tab, tool, view_data


async def _items(host: PluginHost) -> list:
    return (await host.web.request("http://${host}/items", sign_in="desk")).json()


@view_data("items")
async def items(request: dict, host: PluginHost) -> list:
    """What is on the desk."""
    return await _items(host)


@view_data("keep")
async def keep(request: dict, host: PluginHost) -> int:
    """Puts something on the desk, which a data function does not do by itself."""
    return (await host.web.request("http://${host}/items", method="POST", body="{}")).status


@tool(read_only=True)
async def ${name.toLowerCase()}_desk_items(host: PluginHost) -> str:
    """Lists what is on the desk."""
    return ", ".join(await _items(host))


class ${name}Desk(Plugin):
    """Shows what lies there."""

    title = "${name} desk"
    tabs = [Tab("desk", title="${name} desk", page="pages/desk.html")]
    data = [items, keep]
    tools = [${name.toLowerCase()}_desk_items]
    sign_ins = [
        SignIn(
            "desk",
            title="${name} desk key",
            description="From your account at desk.example.org.",
            hosts=["${host}"],
        )
    ]
    capabilities = [Capability.web]
`;
const PAGE = `<!doctype html>
<html lang="en"><head><title>Desk</title><link rel="stylesheet" href="@clio/view-kit.css"></head>
<body><button id="start" type="button">Start</button> <button id="keep" type="button">Keep</button> <output id="said">Not started.</output>
<script type="module" src="desk.js"></script></body></html>
`;
const SCRIPT = `\
import { connect } from './@clio/view-kit.js';
const view = await connect();
const said = document.querySelector('#said');
document.querySelector('#start').onclick = async () => {
  said.textContent = 'Asking…';
  try { said.textContent = (await view.data('items', {})).value.join(', '); }
  catch (error) { said.textContent = error.message; }
};
document.querySelector('#keep').onclick = async () => {
  said.textContent = 'Keeping…';
  try { said.textContent = 'Kept: ' + (await view.data('keep', {})).value; }
  catch (error) { said.textContent = error.message; }
};
`;

/** A turn that runs one tool as a model must: a deferred one is loaded first. */
function toolTurn(user: string, name: string, args: Record<string, unknown>, then: string) {
  const call = { name, arguments: args };
  return [
    { when: { user, step: 0 }, reply: { calls: [call] } },
    {
      when: { user, step: 0 },
      reply: { calls: [{ name: 'search_tools', arguments: { query: `+${name} ${name}` } }] },
    },
    { when: { user, after_tool: 'search_tools' }, reply: { calls: [call] } },
    { when: { user, after_tool: name }, reply: { text: then } },
  ] satisfies ScriptRule[];
}

/** A list of the Extensions page (Plugins, Marketplaces). */
const settingsList = (page: Page, name: string) =>
  page
    .getByRole('radio', { name, exact: true })
    .or(page.getByRole('button', { name, exact: true }))
    .first();

/** One heading of a plugin's card with what it holds. */
const line = (card: Locator, heading: string) =>
  card.locator('[data-slot="plugin-card-row"]').filter({ hasText: heading });

test('a key is given as a plugin is added, or where its code first needs it', async ({
  page,
  request,
}) => {
  const service = new Desk();
  await service.open();
  const folder = join(temporaryFolder(), 'front-desk');
  mkdirSync(join(folder, 'pages'), { recursive: true });
  writeFileSync(join(folder, 'plugin.py'), desk('Front', service.host));
  writeFileSync(join(folder, 'pages', 'desk.html'), PAGE);
  writeFileSync(join(folder, 'pages', 'desk.js'), SCRIPT);
  const { marketplace } = await apiJson<{ marketplace: string }>(
    request,
    'POST',
    '/v1/plugins/marketplaces',
    { source: folder },
  );
  try {
    // A marketplace is trusted on the cards of its plugins, which have the field too.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/settings/plugins');
    await settingsList(page, 'Marketplaces').click(TURN);
    await page
      .getByRole('button', { name: `Trust ${marketplace}`, exact: true })
      .first()
      .click(TURN);
    const dialog = page.getByRole('dialog', { name: `Trust ${marketplace}?` });
    await expect(line(dialog, 'Shows you')).toContainText(
      'Front desk, a tab beside the conversation',
      TURN,
    );
    const may = /this card lists and the sites you approve/u;
    await expect(dialog).toContainText(may);
    await expect(dialog.locator('[data-slot="plugin-sign-in"]')).toContainText('Front desk key');
    await expect(dialog).not.toContainText(/hook|MCP/u);
    await shots(page, 'marketplace');
    await dialog.getByRole('button', { name: /^Trust marketplace/u }).click();
    await expect(dialog).toHaveCount(0, TURN);
    await scriptModel(request, [
      ...toolTurn(
        'the front desk',
        'offer_plugin',
        { plugin: 'front-desk', reason: 'It shows the front desk.', required: true },
        'It is here.',
      ),
      ...toolTurn('what lies in front', 'front_desk_items', {}, 'Front: {{tool_result}}'),
      ...toolTurn(
        'the back desk',
        'make_plugin',
        {
          name: 'back-desk',
          files: {
            'plugin.py': desk('Back', service.host),
            'pages/desk.html': PAGE,
            'pages/desk.js': SCRIPT,
          },
          ask: true,
        },
        'The tab is yours.',
      ),
      ...toolTurn('what lies behind', 'back_desk_items', {}, 'Back: {{tool_result}}'),
    ]);
    const conversation = await newConversation(request, 'Two desks', { approval_mode: 'ask' });
    await page.goto(conversation.url);
    const log = conversationLog(page);
    const card = decisionCard(page, 'permission');

    // The offer asks for the key it lacks; adding it saves what was typed.
    await send(page, 'Add the front desk.');
    const offer = page.locator('[data-slot="ask-card"][data-intent="add_plugin"]');
    const key = (name: string) => page.getByLabel(name, { exact: true });
    await expect(offer).toContainText('Add Front desk to this conversation?', TURN);
    await expect(offer).toContainText('From your account at desk.example.org.');
    await expect(offer).toContainText('Later is fine');
    await shots(page, 'offer');
    await key('Front desk key').fill(FRONT);
    await offer.getByRole('button', { name: /Add/u }).first().click();
    await expect(log.getByText('It is here.')).toBeVisible(TURN);
    await send(page, 'Now, what lies in front?');
    await expect(log.getByText('Front: a lamp, a book')).toBeVisible(TURN);
    expect(service.keys).toEqual([`Bearer ${FRONT}`]);

    // The card of a plugin the agent made has the field too. Left empty, it is accepted.
    await send(page, 'Make the back desk.');
    await expect(card.getByRole('heading', { name: 'Use the plugin Back desk?' })).toBeVisible(
      TURN,
    );
    await card.getByRole('button', { name: 'Show the field' }).click();
    await expect(key('Back desk key')).toBeFocused();
    await shots(page, 'made');
    await card.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(log.getByText('The tab is yours.')).toBeVisible(TURN);

    // Its tool needs the key: asked for in the conversation. "Not now" is what the agent reads.
    await send(page, 'Now, what lies behind?');
    await expect(
      card.getByRole('heading', { name: 'Give Back desk your Back desk key?' }),
    ).toBeVisible(TURN);
    await expect(card).toContainText(`sent to ${service.host} only`);
    await shots(page, 'conversation');
    await card.getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(log.getByText(/Back: .*no key was given/u)).toBeVisible(TURN);

    // Its tab needs it: asked for above it, and the page's request waits.
    await expect(page.getByRole('tab', { name: /Back desk/u })).toBeVisible(TURN);
    await page.getByRole('tab', { name: /Back desk/u }).click();
    const back = page.frameLocator('iframe[aria-label="Back desk"]').frameLocator('iframe');
    const start = back.getByRole('button', { name: 'Start' });
    const said = back.locator('#said');
    const ask = page.getByRole('group', { name: 'Give Back desk your Back desk key?' });
    await start.click();
    await expect(ask).toBeVisible();
    await expect(said).toHaveText('Asking…');
    await shots(page, 'view');
    await ask.getByRole('button', { name: 'Not now' }).click();
    await expect(said).toContainText('no key was given');
    // It is not asked again and again. The way to give it stays above the view.
    const lacks = page.getByRole('group', { name: 'Back desk does not have your Back desk key' });
    await start.click();
    await expect(said).toContainText('no key was given');
    await expect(lacks).toBeVisible();
    await shots(page, 'later');

    // From there to the plugin's page. A search in Installed finds a plugin by its name.
    await lacks.getByRole('link', { name: "Open the plugin's page" }).click();
    await expect(key('Back desk key')).toBeVisible();
    // It shows the same card. What a page could do is said where it is trusted, and nowhere after.
    const shown = page.locator('[data-slot="plugin-card"]');
    await expect(line(shown, 'Shows you')).toContainText('Back desk', TURN);
    await expect(shown).not.toContainText(may);
    await shot(page, 'page-1440');
    await page.goto('/settings/plugins');
    const search = page
      .getByRole('searchbox')
      .or(page.getByPlaceholder(/Search/u))
      .last();
    await search.fill('Front desk');
    const library = page.locator('[data-slot="extension-library"]');
    await expect(library.getByText('Front desk', { exact: true })).toBeVisible();
    await shot(page, 'search-1440');

    // Opened again, the tab asks again, and goes on with the key.
    await page.goto(conversation.url);
    await page.getByRole('tab', { name: /Back desk/u }).click();
    await start.click();
    await expect(ask).toBeVisible();
    await key('Back desk key').fill(BACK);
    await ask.getByRole('button', { name: 'Save and continue' }).click();
    await expect(said).toHaveText('a lamp, a book');
    await expect(ask).toHaveCount(0);
    expect(service.keys).toEqual([`Bearer ${FRONT}`, `Bearer ${BACK}`]);

    // What it would send is asked about above it, where the person looks, and in the conversation.
    const keep = back.getByRole('button', { name: 'Keep' });
    const sends = page.getByRole('group', { name: `Let Back desk send data to ${service.host}?` });
    await keep.click();
    await expect(sends).toBeVisible();
    await expect(card).toContainText(`Let Back desk send data to ${service.host}`);
    await shots(page, 'send');
    await sends.getByRole('button', { name: "Don't allow" }).click();
    await expect(said).toHaveText(`You did not allow Back desk to send data to ${service.host}.`);
    await expect(card).toHaveCount(0);
    await expect(sends).toHaveCount(0);

    // Neither key is in the conversation, its questions, or what the app shows.
    const kept = await Promise.all(
      ['messages', 'agent'].map(async (part) =>
        (
          await request.get(`${agentUrl}/v1/sessions/${conversation.sessionId}/${part}`, {
            headers: agentHeaders,
          })
        ).text(),
      ),
    );
    const asked = await request.get(
      `${agentUrl}/v1/permissions?session_id=${conversation.sessionId}`,
      { headers: agentHeaders },
    );
    for (const text of [...kept, await asked.text(), await page.content()])
      expect(text).not.toMatch(new RegExp(`${FRONT}|${BACK}`, 'u'));
  } finally {
    service.close();
    await request.delete(`${agentUrl}/v1/plugins/marketplaces/${marketplace}`, {
      headers: agentHeaders,
    });
    await request.delete(`${agentUrl}/v1/plugins/mine?ref=private-local/back-desk`, {
      headers: agentHeaders,
    });
  }
});
