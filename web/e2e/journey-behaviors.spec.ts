import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  agentHeaders,
  agentUrl,
  apiJson,
  composerInput,
  conversationLog,
  decisionCard,
  modelJournal,
  newConversation,
  registerRealStack,
  removePluginFile,
  scriptModel,
  send,
  type ScriptRule,
} from './real-stack';
import { REAL_STACK } from './real-stack-ports.mjs';

/*
 * A plugin of the person's own, from its file to what it does: started from an example in
 * Settings, read and accepted there, changed in its file; its behavior asks in a conversation,
 * changes and stops a message, is set to Watch, and Plugin activity tells what it did.
 */

registerRealStack();
test.describe.configure({ timeout: 600_000 });
test.afterEach(({ request }) => removePluginFile(request, 'run_guard.py'));

const TURN = { timeout: 120_000 };
const SHOTS = process.env['BEHAVIOR_SHOTS'];
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
/** The same place on a wide window and on a phone. */
async function both(page: Page, name: string): Promise<void> {
  await shot(page, `${name}-1440`);
  if (!SHOTS) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await shot(page, `${name}-390`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(500);
}

const GUARD = `\
"""Guards the runs."""

from clio import On, Plugin, Power, Role, Setting, hook


@hook(On.tool_call, title="Ask before deleting files", tools="shell_bash", may=[Power.ask])
def asks(ev):
    """Asks before a command that deletes files."""
    if "rm " in ev.arguments["command"]:
        return hook.ask(
            "This deletes files. Run it?",
            options=["Delete", "Delete and list the rest", "Keep them"],
            approves=["Delete", "Delete and list the rest"],
        )


@hook(On.tool_result, title="Say the units", tools="shell_bash", may=[Power.add])
def units(ev):
    """Says which unit the runs have."""
    return hook.add("Energies are in keV.")


@hook(On.answer, title="Count the words", may=[Power.note])
def counts(ev):
    """Says how long the answer is."""
    return hook.note(f"{len(ev.answer.split())} words.")


@hook(On.prompt_submit, title="Mind the message", may=[Power.change, Power.deny])
def message(ev):
    """Hides run ids, and stops what the lab does not ask."""
    if "forbidden" in ev.text:
        return hook.deny("The lab does not ask that.")
    if "P123" in ev.text:
        return hook.change(text=ev.text.replace("P123", "[id]"))


class RunGuard(Plugin):
    """Guards the runs of the bench."""

    title = "Run guard"
    hooks = [asks, units, counts, message]
    settings = [Setting("limit", "Most rows", 20, description="How many runs a list shows.")]
    roles = {"summary": Role("Says in a line what a run is about.", title="Summary")}
`;

const deletes = (user: string, file: string, then: string): ScriptRule[] => [
  {
    when: { user, step: 0 },
    reply: { calls: [{ name: 'shell_bash', arguments: { command: `rm -f ${file}` } }] },
  },
  { when: { user, after_tool: 'shell_bash' }, reply: { text: then } },
];

async function activity(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Conversation menu' }).click();
  await page.getByRole('menuitem', { name: 'Plugin activity' }).click();
  return page.getByRole('dialog', { name: 'Plugin activity' });
}

test('a behavior is started, accepted, asks, is watched, and its activity is told', async ({
  page,
  request,
}) => {
  // The model server is one a person added, so its model can be chosen.
  await apiJson(request, 'POST', '/v1/providers/servers', {
    address: `${REAL_STACK.modelUrl}/v1`,
    preset_id: 'lm_studio',
  });
  await request.get(`${agentUrl}/v1/provider-catalog?provider=lm_studio&refresh=true`, {
    headers: agentHeaders,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/settings/plugins');
  await page.getByRole('radio', { name: 'My plugins', exact: true }).click(TURN);
  await expect(page.getByText('You have no plugins of your own yet')).toBeVisible(TURN);
  await both(page, 'mine-empty');

  // From an example to a file that waits, read before a line of it runs.
  await page.getByRole('button', { name: 'Start from an example…' }).click();
  const start = page.getByRole('dialog', { name: 'Start a plugin from an example' });
  await start.getByRole('radio', { name: /^A behavior/u }).click();
  await start.getByLabel('Its name').fill('Run guard');
  await expect(start).toContainText('Saved as run-guard.');
  await both(page, 'start');
  await start.getByRole('button', { name: 'Create it' }).click();
  const pane = page.locator('[data-slot="my-plugin"]');
  await expect(pane).toContainText('No line of it runs until you accept it.', TURN);
  await pane.getByRole('button', { name: 'See its code' }).click();
  const code = page.getByRole('dialog', { name: /^The code of/u });
  await expect(code).toContainText('def confirm_delete');
  await code.getByRole('button', { name: 'Accept', exact: true }).click();
  await code.getByRole('button', { name: 'Close' }).click();
  await expect(pane).toContainText('In use', TURN);

  // The person writes their own into the file: a change that waits, then a mistake.
  const path = await pane.getByText(/run_guard\.py$/u).innerText();
  writeFileSync(path, GUARD.replace('hooks =', 'hoks ='));
  await page.reload();
  await page.getByRole('radio', { name: 'My plugins', exact: true }).click(TURN);
  const row = page.locator('[data-slot="my-plugins"] [data-slot="item-row"]').first();
  await expect(row).toContainText('Has a problem', TURN);
  await expect(row).toContainText(/line \d+/u);
  await row.click();
  await expect(pane.locator('[data-slot="my-plugin-problems"]')).toContainText('hoks');
  await both(page, 'problem');
  writeFileSync(path, GUARD);
  await page.reload();
  await page.getByRole('radio', { name: 'My plugins', exact: true }).click(TURN);
  await expect(row).toContainText('A change waits', TURN);
  await row.click();
  await both(page, 'change');
  await pane.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(pane.locator('[data-slot="my-plugin-waiting"]')).toHaveCount(0, TURN);

  // What the author lets the person set.
  const setting = pane.locator('[data-slot="plugin-setting"]');
  await setting.getByRole('textbox', { name: 'Most rows' }).fill('5');
  await setting.getByRole('button', { name: 'Save Most rows' }).click();
  await expect(setting.getByRole('button', { name: 'Use the default for Most rows' })).toBeVisible(
    TURN,
  );
  // The model of a job the plugin has: the conversation's until the person chooses.
  const role = pane.locator('[data-slot="plugin-role"]');
  await expect(role).toContainText("The conversation's model");
  await role.getByRole('button', { name: 'Summary', exact: true }).click();
  const models = page.getByRole('dialog', { name: 'Choose the model for Summary' });
  await models.getByPlaceholder('Search providers and models').fill('clio-scripted');
  await models
    .getByRole('option', { name: /clio-scripted/u })
    .first()
    .click(TURN);
  await expect(role).toContainText('clio-scripted', TURN);
  await role.scrollIntoViewIfNeeded();
  await both(page, 'in-use');
  await role.getByRole('button', { name: 'Use the default for Summary' }).click();
  await expect(role).toContainText("The conversation's model", TURN);

  await scriptModel(request, [
    ...deletes('delete the old run', 'old.h5', 'It is gone.'),
    ...deletes('delete the new run', 'new.h5', 'That one too.'),
    { when: { user: 'about [id]' }, reply: { text: 'Noted.' } },
  ]);
  const conversation = await newConversation(request, 'A guarded bench', { approval_mode: 'ask' });
  for (const name of ['old.h5', 'new.h5']) writeFileSync(join(conversation.root, name), 'run');
  await page.goto(conversation.url);
  const log = conversationLog(page);
  const card = decisionCard(page, 'permission');

  await send(page, 'Please delete the old run.');
  await expect(card.getByRole('heading', { name: 'This deletes files. Run it?' })).toBeVisible(
    TURN,
  );
  // It asks in its own words, with its own answers, and the agent reads the one chosen.
  await expect(card).toContainText('Ask before deleting files, a behavior of the plugin Run guard');
  await expect(card).toContainText('rm -f old.h5');
  await expect(card.getByRole('group', { name: 'Answers' }).getByRole('button')).toHaveText([
    /Delete$/u,
    /Delete and list the rest/u,
    /Keep them/u,
  ]);
  await both(page, 'asks');
  await card.getByRole('button', { name: 'Add a comment' }).click();
  await card.getByRole('textbox', { name: 'Comment' }).fill('and tell me the size');
  await card.getByRole('button', { name: 'Delete and list the rest' }).click();
  await expect(log.getByText('It is gone.')).toBeVisible(TURN);
  expect(existsSync(join(conversation.root, 'old.h5'))).toBe(false);
  const read = (await modelJournal(request)).map(({ tool_result: result }) => result).join('\n');
  expect(read).toContain('Delete and list the rest');
  expect(read).toContain('and tell me the size');
  // What a behavior did with the answer names it by its title and its plugin.
  await expect(log.locator('[data-slot="answer-hook-notice"]')).toContainText(
    'Note from Count the words (Run guard): 3 words.',
  );
  // The text a behavior gave the agent says whose it is.
  await log.getByRole('button', { name: /^Expand Called 1 tool/u }).click();
  await expect(log.getByText('Added by Say the units (Run guard)')).toBeVisible();

  // A message it changed says so, with what was typed one click away.
  await send(page, 'Tell me about P123.');
  await expect(log.getByText('Noted.')).toBeVisible(TURN);
  const note = log.locator('[data-slot="changed-message-note"]');
  await expect(note).toContainText('Mind the message changed this before it was sent.');
  await expect(note).not.toContainText('P123');
  await note.getByRole('button', { name: 'What you typed' }).click();
  await expect(note).toContainText('Tell me about P123.');
  await both(page, 'changed');

  // One it stopped is no failure, and is still there to be written another way.
  await send(page, 'Something forbidden.');
  await expect(page.getByText('Mind the message stopped this')).toBeVisible(TURN);
  await expect(page.getByText(/The lab does not ask that\./u)).toBeVisible();
  await expect(composerInput(page)).toContainText('Something forbidden.');
  await shot(page, 'stopped-1440');
  await composerInput(page).fill('');

  // What it did, and Watch: it runs, asks nobody, and says what it would have done.
  let told = await activity(page);
  const acts = told.locator('[data-slot="behavior-act"]');
  await expect(acts.first()).toContainText('Stopped a message', TURN);
  await expect(
    acts.filter({ hasText: 'Ask before deleting files (Run guard)' }).first(),
  ).toContainText(/Asked about a call of shell_bash.*You answered: Delete and list the rest/su);
  const changed = acts.filter({ hasText: 'Changed a message' });
  await changed.getByRole('button', { name: 'Before and after' }).click();
  await expect(changed).toContainText('Tell me about P123.');
  await shot(page, 'activity-1440');
  await told
    .getByRole('radiogroup', { name: 'Mode of Ask before deleting files' })
    .getByRole('radio', { name: 'Watch' })
    .click();
  await expect(
    told
      .getByRole('radiogroup', { name: 'Mode of Ask before deleting files' })
      .getByRole('radio', { name: 'Watch' }),
  ).toBeChecked(TURN);
  await told.getByRole('button', { name: 'Close' }).click();

  await send(page, 'Now delete the new run.');
  // CLIO's own question about the command stays; the behavior's is not asked.
  await expect(card).toBeVisible(TURN);
  await expect(card).not.toContainText('This deletes files. Run it?');
  await card.getByRole('button', { name: /Approve once/u }).click();
  await expect(log.getByText('That one too.')).toBeVisible(TURN);
  told = await activity(page);
  await expect(
    told.locator('[data-slot="behavior-act"]').filter({ hasText: 'Would have asked' }),
  ).toContainText('This deletes files. Run it?', TURN);

  // All of them on Watch: the header says so for as long as it holds.
  await told
    .getByRole('radiogroup', { name: 'Mode of All of them' })
    .getByRole('radio', { name: 'Watch' })
    .click();
  await told.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Behaviors only watched' })).toBeVisible(TURN);
  await both(page, 'watched');
  if (SHOTS) {
    // The window belongs to the layout it was opened in.
    await page.setViewportSize({ width: 390, height: 844 });
    await activity(page);
    await page.waitForTimeout(800);
    await shot(page, 'activity-390');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // Where the time of the finished turn went.
  const reply = log.locator('[data-slot="message-reply-meta"]').last();
  await reply.focus();
  await page.getByRole('button', { name: 'Where the time went' }).click(TURN);
  const timeline = page.getByRole('dialog', { name: 'Where the time went' });
  await expect(timeline).toContainText('Step by step', TURN);
  await expect(timeline).toContainText('shell_bash');
  await shot(page, 'timeline-1440');
});
