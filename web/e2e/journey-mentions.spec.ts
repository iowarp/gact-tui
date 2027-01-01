import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  agentHeaders,
  agentUrl,
  apiJson,
  composerInput,
  conversationLog,
  newConversation,
  registerRealStack,
  scriptModel,
} from './real-stack';

/*
 * What the message box can name: a flow, which asks for it to be started and says afterwards
 * whether it was; what a plugin adds, also when it cannot list it; and a command's draft.
 */

registerRealStack();
test.describe.configure({ timeout: 300_000 });

const TURN = { timeout: 90_000 };
const SHOTS = process.env['MENTION_SHOTS'];
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const BENCH = `\
from clio import Mention, Plugin, PluginHost, command, view_data


@view_data("find-runs")
async def find_runs(request: dict, host: PluginHost) -> list[dict]:
    """The runs of the bench."""
    if request["text"] == "locked":
        raise ValueError("the run list is locked")
    return [{"id": "r7", "title": "run-seven", "detail": "annealed at 700 K"}]


@view_data("describe-run")
async def describe_run(request: dict, host: PluginHost) -> dict:
    """What a run is."""
    return {"title": "run-seven", "text": "Run seven was annealed at 700 K."}


@command("ask-run", title="Ask about a run", arguments="<run>")
async def ask_run(args: str, host: PluginHost):
    """Writes a question about a run for you to change."""
    return command.draft(f"Compare run {args} with the last one.")


class BenchRuns(Plugin):
    """Names the runs of the bench."""

    mentions = [Mention("run", title="Runs", find=find_runs, describe=describe_run)]
    data = [find_runs, describe_run]
    commands = [ask_run]
`;

/** The person's own plugin file, accepted. Gives its reference. */
async function accepted(request: APIRequestContext): Promise<string> {
  interface Row {
    ref: string;
    path: string;
    waiting: { version: string } | null;
  }
  const { path, ref } = await apiJson<Row>(request, 'POST', '/v1/plugins/mine', {
    name: 'bench-runs',
    example: 'behavior',
  });
  writeFileSync(path, BENCH);
  const { plugins } = await apiJson<{ plugins: Row[] }>(request, 'GET', '/v1/plugins/mine');
  const version = plugins.find((row) => row.ref === ref)?.waiting?.version;
  await apiJson(request, 'POST', '/v1/plugins/mine/accept', { ref, version });
  return ref;
}

let mine = '';
// The journeys share one CLIO, and the next one starts with no plugin of the person's own.
test.afterEach(async ({ request }) => {
  if (mine)
    await request.delete(`${agentUrl}/v1/plugins/mine?ref=${encodeURIComponent(mine)}`, {
      headers: agentHeaders,
    });
});

test('a flow and a run are named with @, and a command writes a draft', async ({
  page,
  request,
}) => {
  mine = await accepted(request);
  const conversation = await newConversation(request, 'Two opinions', { approval_mode: 'bypass' });
  // The model starts the flow only when it was told the person asked for it, with its steps.
  const asked = { user: 'about @run-seven' };
  const council = { name: 'run_flow', arguments: { flow: 'council', input: 'Is it sound?' } };
  await scriptModel(request, [
    { when: { ...asked, step: 0, history: 'terminal("synthesis")' }, reply: { calls: [council] } },
    { when: { ...asked, after_tool: 'run_flow' }, reply: { text: 'Read: {{user}}' } },
  ]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  const input = composerInput(page);
  await expect(input).toBeEditable(TURN);

  // Every group a plugin adds stands with CLIO's own.
  await input.pressSequentially('ask the @');
  const group = (name: string) => page.getByRole('group', { name, exact: true });
  await expect(group('Flows')).toBeVisible(TURN);
  await expect(group('Runs')).toBeVisible(TURN);
  await shot(page, 'groups-1440');
  await input.pressSequentially('counc');
  const row = page.getByRole('option', { name: /^council/u });
  await expect(row).toBeVisible();
  await shot(page, 'flow-1440');
  await input.press('Enter');
  // A name typed in full is one too.
  await input.pressSequentially('about @run-seven');
  await expect(page.getByRole('option', { name: /^run-seven/u })).toBeVisible();
  await input.pressSequentially(' please');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const log = conversationLog(page);
  await expect(log).toContainText('annealed at 700 K.', TURN);
  await expect(log.getByText('You asked for the flow council on this message')).toBeVisible();
  await expect(log.getByText('Started the flow council as you asked')).toBeVisible(TURN);
  await expect(log.getByRole('button', { name: 'Referenced Runs run-seven' })).toBeVisible();
  await shot(page, 'sent-1440');

  // Asked for and not started: the answer says so.
  await input.pressSequentially('and later the @council');
  await expect(row.first()).toBeVisible();
  await input.press('Enter');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(log.getByText('The flow council was not started', { exact: true })).toBeVisible(
    TURN,
  );
  await shot(page, 'not-started-1440');

  // Where a rule denies it, the message is refused as it is sent, and is still in the box.
  const rule = await apiJson<{ policy: { id: string } }>(request, 'POST', '/v1/policies', {
    scope: 'workspace',
    scope_id: conversation.workspaceId,
    tool_name_pattern: 'run_flow',
    action: 'deny',
  });
  await input.pressSequentially('now the @council');
  await expect(row.first()).toBeVisible();
  await input.press('Enter');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText(/denies run_flow in this conversation/u).first()).toBeVisible(TURN);
  await expect(input).toContainText('now the');
  await shot(page, 'denied-1440');
  await request.delete(`${agentUrl}/v1/policies/${encodeURIComponent(rule.policy.id)}`, {
    headers: agentHeaders,
  });
  await input.fill('');

  // A plugin that cannot list says why, and the rest of the menu is there.
  await input.pressSequentially('@locked');
  await expect(
    page.getByText('Bench Runs could not list Runs: the run list is locked'),
  ).toBeVisible();
  await shot(page, 'problem-1440');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'problem-390');
  await page.setViewportSize({ width: 1440, height: 900 });
  await input.press('Escape');
  await input.fill('');

  // What a command answers as a draft is in the box, to change and send.
  await input.fill('/ask-run 7');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(input).toHaveText('Compare run 7 with the last one.', TURN);
  await expect(input).toBeFocused();
  await page.keyboard.type(' Briefly.');
  await expect(input).toHaveText('Compare run 7 with the last one. Briefly.');
  await shot(page, 'draft-1440');
});
