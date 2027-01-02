import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  agentCheckoutPath,
  apiJson,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
  showWorkbenchList,
  temporaryFolder,
} from './real-stack';

/*
 * A file that is saved as the person types, in clio-agent's log-book fixture: a text area that
 * calls `view.save` at each pause. The agent writes to the same file while they go on typing, and
 * both stay. Then the person turns saving by itself off, and saves themselves.
 */

registerRealStack();

const SHOTS = process.env['PLUGIN_VIEW_SHOTS'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test('a page saves as the person types, and keeps what the agent writes meanwhile', async ({
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Night', { approval_mode: 'bypass' });
  const plugin = join(temporaryFolder(), 'log-book');
  cpSync(agentCheckoutPath('tests', 'fixtures', 'view_plugin', 'log-book'), plugin, {
    recursive: true,
  });
  const markets = '/v1/plugins/marketplaces';
  const { marketplace } = await apiJson<{ marketplace: string }>(request, 'POST', markets, {
    source: plugin,
  });
  await apiJson(request, 'POST', `${markets}/${marketplace}/trust`, {});
  await apiJson(request, 'PUT', `/v1/workspaces/${conversation.workspaceId}/views/viewers/choice`, {
    file_type: '.night',
    viewer: 'log-book/log',
  });
  const file = join(conversation.root, 'dome.night');
  const onDisk = () => readFileSync(file, 'utf8');
  writeFileSync(file, 'Seeing: poor\n\nNotes: \n');
  const edit = { path: 'dome.night', old_string: 'poor', new_string: '1.2 arcsec' };
  await scriptModel(
    request,
    [
      {
        when: { user: 'put in the seeing', step: 0 },
        reply: { calls: [{ name: 'fs_edit_file', arguments: edit }] },
      },
      { when: { user: 'put in the seeing' }, reply: { text: 'The seeing is in.' } },
      {
        when: {
          user: 'what did I write',
          history: 'The person saved dome.night from the Night log view',
        },
        reply: { text: 'You wrote in the log.' },
      },
    ],
    'Nobody told me.',
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await showWorkbenchList(page, 'Files');
  await page.getByRole('treeitem', { name: 'dome.night', exact: true }).click();
  const canvas = page.getByRole('complementary', { name: 'Workspace canvas' });
  const log = page.frameLocator('iframe[aria-label="Night log"]').frameLocator('iframe');
  const text = log.getByRole('textbox', { name: 'Log' });
  await expect(text).toHaveValue(/Seeing: poor/u);

  // Nobody presses Save, and the version is the person's.
  const uses = canvas.getByRole('group', { name: 'What this view may use' });
  await expect(uses).toContainText('What you change here is saved as you work');
  const notes = async () => {
    await text.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('ArrowLeft');
  };
  await notes();
  await page.keyboard.type('dome open');
  await expect.poll(onDisk).toContain('Notes: dome open');
  const diffs = `/v1/sessions/${conversation.sessionId}/diffs`;
  const { changes } = await apiJson<{ changes: { made_by: string }[] }>(request, 'GET', diffs);
  expect(changes.length).toBeGreaterThan(0);
  expect(new Set(changes.map((change) => change.made_by))).toEqual(new Set(['person']));

  // The agent writes another line while they go on typing, without a pause.
  await send(page, 'put in the seeing');
  await notes();
  const words: string[] = [];
  while (!(await text.inputValue()).includes('1.2 arcsec') && words.length < 400) {
    words.push(`w${words.length}`);
    await page.keyboard.type(` ${words.at(-1)}`, { delay: 25 });
  }
  const both = `Seeing: 1.2 arcsec\n\nNotes: dome open ${words.join(' ')}\n`;
  await expect(text).toHaveValue(both);
  await expect.poll(onDisk).toBe(both);
  await shot(page, 'typing-both-1440');
  await expect(page.getByText('The seeing is in.')).toBeVisible();
  await send(page, 'what did I write');
  await expect(page.getByText('You wrote in the log.')).toBeVisible();

  // With saving by itself off, CLIO asks before anything is written.
  await uses.getByRole('switch').click();
  await expect(uses).toContainText('What you change here waits for you to save it');
  await notes();
  await page.keyboard.type(', closed');
  const offer = canvas.getByRole('button', { name: 'Save the log', exact: true });
  await expect(offer).toBeEnabled();
  await expect(canvas).toContainText('Not saved');
  await offer.click();
  const question = canvas.getByRole('group', { name: 'Save dome.night?' });
  await expect(question).toBeVisible();
  expect(onDisk()).toBe(both);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'typing-off-390');
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(onDisk).toContain(', closed');
});
