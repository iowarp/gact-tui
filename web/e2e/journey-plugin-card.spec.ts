import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  apiJson,
  conversationLog,
  decisionCard,
  modelJournal,
  newConversation,
  registerRealStack,
  removePluginFile,
  scriptModel,
  send,
  showWorkbenchList,
  type ScriptRule,
} from './real-stack';

/*
 * Trusting a plugin is decided on its card, and nothing about trust is shown after. A person
 * asks for a tab, reads what the plugin can do, has the agent read its code, and accepts: the
 * tab is there. A change shows only what it changes, and can be taken back. A behavior of a
 * plugin asks in its own words, and the agent reads the answer that was chosen.
 */

registerRealStack();
// Four or five turns each, and an agent that starts a plugin's process between them.
test.describe.configure({ timeout: 600_000 });
test.afterEach(({ request }) => removePluginFile(request, 'file_guard.py'));

const TURN = { timeout: 120_000 };
const SHOTS = process.env['PLUGIN_CARD_SHOTS'];
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const bench = (says: string, more = '', listed = '') => `\
from clio import Plugin, Tab, tool


@tool(read_only=True)
def count_runs(text: str) -> str:
    """Counts the runs in a text."""
    return f"${says} {text.count('run')}"
${more}

class Bench(Plugin):
    """Shows the runs of the bench."""

    title = "Bench"
    network = ["runs.example.org"]
    tabs = [Tab("runs", title="Bench runs", page="pages/runs.html")]
    tools = [count_runs${listed}]
`;
/** A tool server that is given the person's SSH agent and a key of its own. */
const RUNNER = `\
    mcp = [McpServer.stdio("runner", "runner-mcp", optional=True, env={
        "KEY": Secret.env("RUNNER_KEY"), "SSH_AUTH_SOCK": "\${CLIO_SSH_AGENT:-}"})]`;
const WIPE = `

@tool
def wipe_runs(text: str) -> str:
    """Forgets the runs."""
    return "wiped"

`;
const PAGE =
  '<!doctype html><html><head><title>Runs</title></head><body><p>No runs yet.</p></body></html>';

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

const make = (user: string, name: string, plugin: string, then: string, more = {}) =>
  toolTurn(
    user,
    'make_plugin',
    { name, files: { 'plugin.py': plugin, 'pages/runs.html': PAGE }, ask: true, ...more },
    then,
  );

/** A list of the Extensions page (Plugins, Marketplaces). */
const settingsList = (page: Page, name: string) =>
  page
    .getByRole('radio', { name, exact: true })
    .or(page.getByRole('button', { name, exact: true }))
    .first();

/** One heading of the card with what it holds. */
const row = (card: Locator, heading: string) =>
  card.locator('[data-slot="plugin-card-row"]').filter({ hasText: heading });

/** Longer than the card gives it room for. */
const REVIEW = [
  'It counts runs, and its tab only shows a line.',
  ...Array.from({ length: 30 }, (_, line) => `- plugin.py, line ${line + 1}: nothing to add.`),
  'That is all of it.',
].join('\n');

test('a plugin is read, reviewed and accepted on its card, changed, and taken back', async ({
  page,
  request,
}) => {
  await scriptModel(request, [
    // The review is a request of its own, on the same model.
    {
      when: { user: 'whether to use the plugin bench' },
      reply: { text: REVIEW, delay_s: 3 },
    },
    ...make('a tab for my runs', 'bench', bench('There are'), 'The tab is yours.', {
      use_in: 'workspace',
    }),
    ...make('forget the runs', 'bench', bench('There are', WIPE, ', wipe_runs'), 'It can now.'),
  ]);
  const conversation = await newConversation(request, 'A tab by asking', { approval_mode: 'ask' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const log = conversationLog(page);
  const card = decisionCard(page, 'permission');

  await send(page, 'Please make a tab for my runs.');
  await expect(card.getByRole('heading', { name: 'Use the plugin Bench?' })).toBeVisible(TURN);
  await expect(row(card, 'Runs without asking')).toContainText('count_runs, which can only read');
  await expect(row(card, 'Connects to')).toContainText('runs.example.org, on the internet');
  await expect(row(card, 'Shows you')).toContainText('Bench runs, a tab beside the conversation');
  await expect(row(card, 'Its page')).toContainText(/this card lists and the sites you approve/u);
  await expect(card).toContainText('Shows the runs of the bench.');
  // Where the agent proposes it is used is selected, and said to be its proposal.
  const place = card.getByRole('combobox', { name: 'Use it in:' });
  await expect(place).toHaveText('This workspace');
  await expect(card).toContainText('proposes “This workspace”; you choose.');
  await shot(page, 'new-1440');
  await place.click();
  await page.getByRole('option', { name: 'This conversation' }).click();
  await expect(card).toContainText('It is used in this conversation only');
  await expect(card).not.toContainText('you choose.');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card.getByRole('button', { name: 'Accept', exact: true })).toBeInViewport();
  await shot(page, 'new-390');
  await page.setViewportSize({ width: 1440, height: 900 });

  await card.getByRole('button', { name: 'See its code' }).click();
  const code = page.getByRole('dialog', { name: 'The code of Bench' });
  await expect(code).toContainText('What its code does by itself');
  // Its files in their folders, the plugin itself open first; another one opens beside them.
  await expect(code).toContainText('class Bench(Plugin)');
  await shot(page, 'code-1440');
  await code.getByRole('treeitem', { name: 'runs.html' }).click();
  await expect(code).toContainText('No runs yet.');
  await expect(code).not.toContainText('class Bench(Plugin)');
  await expect(code.getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
  await code.getByRole('button', { name: 'Close' }).click();

  // What the second yes does is told on it: to a pointer, a keyboard and a finger.
  const keep = card.getByRole('button', { name: 'Accept future edits too' });
  await expect(keep).toHaveAccessibleDescription(/later edits to its code without asking again/u);
  const told = page.getByRole('tooltip').filter({ hasText: 'You are still asked' });
  await keep.hover();
  await expect(told.first()).toBeVisible();
  await shot(page, 'keep-hint-1440');
  await page.mouse.move(0, 0);
  await expect(told).toHaveCount(0);

  const workbench = page.getByRole('button', { name: /^(?:Show|Hide) the workbench$/u });
  await expect(workbench).toHaveAttribute('aria-pressed', 'false');

  // The model's words, named as such; the question stays the person's.
  await card.getByRole('button', { name: /^Have .+ review it$/u }).click();
  await expect(card).toContainText(/You can decide without waiting\. \d+ s so far\./u);
  await shot(page, 'reviewing-1440');
  await expect(card).toContainText('It counts runs, and its tab only shows a line.', TURN);
  await expect(card).toContainText('The decision is yours.');
  await shot(page, 'reviewed-1440');

  // The whole of it in a window, where the question is answered too.
  const whole = page.getByRole('dialog', { name: /review of Bench$/u });
  await page.setViewportSize({ width: 390, height: 844 });
  await card.getByRole('button', { name: 'Open in a window' }).click();
  await expect(whole.getByRole('button', { name: 'Accept', exact: true })).toBeInViewport();
  await shot(page, 'review-window-390');
  await whole.getByRole('button', { name: 'Close' }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await card.getByRole('button', { name: 'Open in a window' }).click();
  await expect(whole).toContainText('The decision is yours.');
  await whole.getByRole('combobox', { name: 'Use it in:' }).click();
  await page.getByRole('option', { name: 'This workspace' }).click();
  await expect(whole).toContainText('Its file moves into the workspace’s folder');
  await shot(page, 'review-window-1440');
  await whole.getByText('That is all of it.').scrollIntoViewIfNeeded();
  await whole.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(whole).toHaveCount(0);
  await expect(card).toHaveCount(0);
  await expect(log.getByText('The tab is yours.')).toBeVisible(TURN);
  expect(existsSync(join(conversation.root, '.clio-agent/shared/plugins/bench/plugin.py'))).toBe(
    true,
  );

  // Its tab opens by itself, with nothing about trust on it.
  await expect(workbench).toHaveAttribute('aria-pressed', 'true', TURN);
  await expect(page.getByRole('tab', { name: /Bench runs/u })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const frame = page.getByRole('complementary', { name: 'Workspace canvas' });
  await expect(
    page
      .frameLocator('iframe[aria-label="Bench runs"]')
      .frameLocator('iframe')
      .getByText('No runs yet.'),
  ).toBeVisible(TURN);
  await expect(frame).not.toContainText(/trust|own access|contain/iu);
  await shot(page, 'tab-1440');

  // A change: what is new, and nothing else of the card.
  await send(page, 'Please let it forget the runs.');
  await expect(card.getByRole('heading', { name: 'Use the new version of Bench?' })).toBeVisible(
    TURN,
  );
  await expect(card).toContainText('New in this version');
  await expect(row(card, 'Adds')).toContainText('wipe_runs');
  await expect(row(card, 'Connects to')).toHaveCount(0);
  await shot(page, 'change-1440');
  await card.getByRole('button', { name: 'See what changed' }).click();
  const changes = page.getByRole('dialog', { name: 'What changed in Bench' });
  await expect(changes.getByRole('treeitem', { name: 'plugin.py, Changed' })).toBeVisible();
  await expect(changes).toContainText('def wipe_runs');
  await shot(page, 'changes-1440');
  await changes.getByRole('button', { name: 'Close' }).click();
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(log.getByText('It can now.')).toBeVisible(TURN);

  // The conversation takes the new version up and says so, with the way back.
  await send(page, 'Good.');
  const notice = page.getByRole('status', { name: 'Bench changed' });
  await expect(notice).toBeVisible(TURN);
  await shot(page, 'changed-1440');
  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect(notice).toHaveCount(0);
  const tools = async () => {
    const path = `/v1/sessions/${conversation.sessionId}/agent`;
    const agent = await apiJson<{ resolution: { tool_names: string[] } }>(request, 'GET', path);
    return agent.resolution.tool_names;
  };
  await send(page, 'And now?');
  await expect.poll(tools, TURN).not.toContain('wipe_runs');
  expect(await tools()).toContain('count_runs');

  // Later the person has it follow them, and then in this conversation alone, on its page.
  const mine = `/v1/plugins/mine?workspace_id=${conversation.workspaceId}`;
  const files = await apiJson<{ plugins: { ref: string; plugin: string }[] }>(request, 'GET', mine);
  const ref = files.plugins.find(({ plugin }) => plugin === 'bench')?.ref;
  await apiJson(request, 'PATCH', '/v1/plugins/mine', {
    ref,
    workspace_id: conversation.workspaceId,
    applies_to: 'every_conversation',
  });
  await page.goto('/settings/plugins');
  await settingsList(page, 'Plugins').click(TURN);
  await page
    .locator('[data-slot="item-row"]')
    .filter({ has: page.getByText(/^bench$/iu) })
    .first()
    .click(TURN);
  const scope = page.locator('[data-slot="plugin-scope"]');
  await expect(scope).toContainText('It is used in all your conversations.', TURN);
  await scope.getByRole('radio', { name: 'Only the conversations below' }).click();
  const users = scope.getByRole('list', { name: 'Conversations that use it' });
  await expect(users).toContainText('A tab by asking (made here)', TURN);
  await shot(page, 'scope-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500); // the window moves to its phone place
  await shot(page, 'scope-390');
});

test('a card that is open follows the plugin while the agent corrects it', async ({
  page,
  request,
}) => {
  const files = {
    'plugin.py': bench('There are').replaceAll('Bench', 'Draft'),
    'pages/runs.html': PAGE,
  };
  await scriptModel(request, [
    // It ends its turn before it asked: the person is asked then.
    ...toolTurn('a draft of a tab', 'make_plugin', { name: 'draft', files }, 'A draft is there.'),
    ...toolTurn(
      'also forget them',
      'make_plugin',
      {
        name: 'draft',
        changes: [
          { path: 'plugin.py', old_string: '\n\nclass Draft', new_string: `${WIPE}\nclass Draft` },
          { path: 'plugin.py', old_string: '[count_runs]', new_string: '[count_runs, wipe_runs]' },
        ],
      },
      'Changed.',
    ),
  ]);
  const conversation = await newConversation(request, 'A draft', { approval_mode: 'ask' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const log = conversationLog(page);
  const card = decisionCard(page, 'permission');
  const moved = page.locator('[data-slot="plugin-changed"]');

  await send(page, 'Please make a draft of a tab.');
  await expect(card.getByRole('heading', { name: 'Use the plugin Draft?' })).toBeVisible(TURN);
  await expect(card).not.toContainText('wipe_runs');
  await expect(moved).toHaveCount(0);

  await send(page, 'It should also forget them.');
  await expect(log.getByText('Changed.')).toBeVisible(TURN);
  await expect(moved).toContainText('Changed since you opened this.', TURN);
  await expect(card).toContainText('wipe_runs');
  await expect(card).toHaveCount(1);
  await shot(page, 'moved-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card.getByRole('button', { name: 'Accept', exact: true })).toBeInViewport();
  await expect(moved).toBeVisible();
  await shot(page, 'moved-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await card.getByRole('button', { name: 'See its code' }).click();
  const code = page.getByRole('dialog', { name: 'The code of Draft' });
  await expect(code).toContainText('def wipe_runs');
  await shot(page, 'moved-code-1440');
  await code.getByRole('button', { name: 'Close' }).click();
  await moved.first().getByRole('button', { name: 'Got it' }).click();
  await expect(moved).toHaveCount(0);
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(card).toHaveCount(0);
});

const SCAN = `\
from clio import Plugin, Viewer


class ScanPlot(Plugin):
    """Plots a scan."""

    title = "Scan plot"
    viewers = [Viewer("plot", title="Scan plot", files=["*.scan", "*.csv"], page="views/scan.html")]
`;
const SCAN_PAGE =
  '<!doctype html><html><head><title>Scan</title></head><body><p>The scan, drawn.</p></body></html>';

test('a viewer made for a type of file opens it, also where one is open already', async ({
  page,
  request,
}) => {
  const files = { 'plugin.py': SCAN, 'views/scan.html': SCAN_PAGE };
  await scriptModel(
    request,
    toolTurn(
      'like a plot',
      'make_plugin',
      { name: 'scan-plot', files, ask: true },
      'Done: {{tool_json:message}}',
    ),
  );
  const conversation = await newConversation(request, 'Scans', { approval_mode: 'ask' });
  writeFileSync(join(conversation.root, 'run-7.scan'), '0 1\n1 4\n');
  writeFileSync(join(conversation.root, 'table.csv'), 'a,b\n1,2\n');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'run-7.scan', exact: true }).click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  await expect(canvas.locator('[data-slot="file-viewer"]')).toBeVisible();
  const drawn = page
    .frameLocator('iframe[aria-label="Scan plot"]')
    .frameLocator('iframe')
    .getByText('The scan, drawn.');

  await send(page, 'I only get text for a .scan file, and would like a plot.');
  const card = decisionCard(page, 'permission');
  await expect(card).toContainText('Opens your .scan files, in place of plain text.', TURN);
  await expect(
    card.getByRole('checkbox', { name: /^Open \.csv files with it/u }),
  ).not.toBeChecked();
  await shot(page, 'viewer-1440');
  await expect(drawn).toHaveCount(0);
  await card.getByRole('button', { name: 'Accept', exact: true }).click();

  // The file that is open changes to it, and the agent says so.
  await expect(drawn).toBeVisible(TURN);
  await expect(conversationLog(page)).toContainText('.scan files open with its viewer now', TURN);
  await shot(page, 'viewer-opened-1440');

  // A table opens as it did, and the viewer is one of its choices.
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'table.csv', exact: true }).click();
  const viewer = canvas.locator('[data-slot="file-viewer"]');
  await viewer.getByRole('button', { name: 'Open options', exact: true }).click();
  await shot(page, 'open-options-1440');
  await page.getByRole('menuitem', { name: 'Open with…' }).click();
  const chooser = page.getByRole('dialog', { name: 'Open with' });
  await expect(chooser.getByRole('radio', { name: /^Table/u })).toBeChecked();
  await expect(chooser.getByRole('radio', { name: /^Scan plot/u })).toBeVisible();
});

const GUARD = `\
from clio import On, Plugin, Power, hook


@hook(On.tool_call, title="Ask before deleting files", tools="shell_bash", may=[Power.ask])
def asks(ev):
    """Asks before a command that deletes files."""
    if "rm " in ev.arguments["command"]:
        return hook.ask(
            "This deletes files. Run it?",
            options=["Delete", "Delete and list the rest", "Keep them"],
            approves=["Delete", "Delete and list the rest"],
        )


@hook(On.answer, title="Count the words", may=[Power.note])
def counts(ev):
    """Says how long the answer is."""
    return hook.note(f"{len(ev.answer.split())} words.")


class FileGuard(Plugin):
    """Asks before deleting files."""

    title = "File guard"
    hooks = [asks, counts]
`;

/** The person's own plugin file, accepted in their plugins before the conversation starts. */
async function ownPlugin(request: APIRequestContext, name: string, text: string): Promise<void> {
  const { folders } = await apiJson<{ folders: { personal: string } }>(
    request,
    'GET',
    '/v1/plugins/mine',
  );
  mkdirSync(folders.personal, { recursive: true });
  writeFileSync(join(folders.personal, `${name}.py`), text);
  const { plugins } = await apiJson<{
    plugins: { ref: string; path: string; waiting: { version: string } | null }[];
  }>(request, 'GET', '/v1/plugins/mine');
  const mine = plugins.find(({ path }) => path.endsWith(`${name}.py`));
  await apiJson(request, 'POST', '/v1/plugins/mine/accept', {
    ref: mine!.ref,
    version: mine!.waiting!.version,
  });
}

test('a behavior asks with its own answers, and the agent reads the chosen one', async ({
  page,
  request,
}) => {
  await ownPlugin(request, 'file_guard', GUARD);
  await scriptModel(request, [
    ...toolTurn('delete the old run', 'shell_bash', { command: 'rm -f old.h5' }, 'It is gone.'),
  ]);
  const conversation = await newConversation(request, 'A behavior asks', { approval_mode: 'ask' });
  writeFileSync(join(conversation.root, 'old.h5'), 'old');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);

  await send(page, 'Please delete the old run.');
  const card = decisionCard(page, 'permission');
  await expect(card.getByRole('heading', { name: 'This deletes files. Run it?' })).toBeVisible(
    TURN,
  );
  await expect(card).toContainText(
    'Ask before deleting files, a behavior of the plugin File guard',
  );
  await expect(card).toContainText('rm -f old.h5');
  await expect(card.getByRole('group', { name: 'Answers' }).getByRole('button')).toHaveText([
    /Delete$/u,
    /Delete and list the rest/u,
    /Keep them/u,
  ]);
  await shot(page, 'behavior-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'behavior-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await card.getByRole('button', { name: 'Add a comment' }).click();
  await card.getByRole('textbox', { name: 'Comment' }).fill('and tell me the size');
  await card.getByRole('button', { name: 'Delete and list the rest' }).click();
  await expect(card).toHaveCount(0);
  const log = conversationLog(page);
  await expect(log.getByText('It is gone.')).toBeVisible(TURN);
  expect(existsSync(join(conversation.root, 'old.h5'))).toBe(false);
  const read = (await modelJournal(request)).map(({ tool_result: result }) => result).join('\n');
  expect(read).toContain('Delete and list the rest');
  expect(read).toContain('and tell me the size');

  // What a behavior did with the answer names it by its title and its plugin.
  await expect(log.locator('[data-slot="answer-hook-notice"]')).toContainText(
    'Note from Count the words (File guard): 3 words.',
  );
  await shot(page, 'behavior-note-1440');
});

test('the trust of a marketplace and a plugin’s page show the same card', async ({
  page,
  request,
}) => {
  const folder = join(mkdtempSync(join(tmpdir(), 'clio-market-')), 'shelf-lab');
  mkdirSync(join(folder, 'pages'), { recursive: true });
  writeFileSync(join(folder, 'pages', 'runs.html'), PAGE);
  writeFileSync(
    join(folder, 'plugin.py'),
    bench('On the shelf:')
      .replace('class Bench', 'class ShelfLab')
      .replace('"Bench"', '"Shelf lab"')
      .replace('import Plugin,', 'import McpServer, Plugin, Secret,')
      .replace('    network =', `${RUNNER}\n    network =`),
  );
  const { marketplace } = await apiJson<{ marketplace: string }>(
    request,
    'POST',
    '/v1/plugins/marketplaces',
    { source: folder },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings/plugins');
  await settingsList(page, 'Marketplaces').click(TURN);
  await page
    .getByRole('button', { name: `Trust ${marketplace}`, exact: true })
    .first()
    .click(TURN);
  const dialog = page.getByRole('dialog', { name: `Trust ${marketplace}?` });
  await expect(row(dialog, 'Connects to')).toContainText('runs.example.org, on the internet', TURN);
  await expect(row(dialog, 'Shows you')).toContainText('Bench runs, a tab beside the conversation');
  await expect(dialog).not.toContainText(/hook|MCP/u);
  // What its tool server is given of the person's: their SSH agent, and a key they type here.
  await expect(row(dialog, 'Uses')).toContainText(
    'Your SSH keys, through your SSH agent: its tool server runner can sign in to other machines',
  );
  const secret = dialog.locator('[data-slot="plugin-sign-in"]');
  await expect(secret).toContainText('RUNNER_KEY, given to its program runner');
  await expect(dialog).toContainText('receives it and can read it. No other plugin gets it.');
  await expect(dialog).not.toContainText('never sees it');
  await secret.getByLabel('RUNNER_KEY').fill('a-key-of-mine');
  await secret.getByRole('button', { name: 'Save' }).click();
  await expect(secret.getByRole('button', { name: 'Remove' })).toBeVisible(TURN);
  await shot(page, 'marketplace-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500); // the dialog moves to its phone place
  await shot(page, 'marketplace-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await dialog.getByRole('button', { name: /^Trust marketplace/u }).click();
  await expect(dialog).toHaveCount(0, TURN);

  await settingsList(page, 'Plugins').click();
  await page
    .getByRole('searchbox', { name: /plugins/iu })
    .or(page.getByPlaceholder(/^Search plugins/u))
    .first()
    .fill('shelf');
  await page
    .locator('[data-slot="item-row"]')
    .filter({ hasText: /Shelf lab/iu })
    .first()
    .click(TURN);
  const pane = page.locator('[data-slot="plugin-card"]');
  await expect(row(pane, 'Connects to')).toContainText('runs.example.org, on the internet', TURN);
  // What a page could do is said where it is trusted, and nowhere after.
  await expect(row(pane, 'Its page')).toHaveCount(0);
  await shot(page, 'plugin-page-1440');
});
