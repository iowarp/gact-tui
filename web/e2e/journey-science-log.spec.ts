import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  apiJson,
  conversationLog,
  decisionCard,
  newConversation,
  newSession,
  registerRealStack,
  scriptModel,
  send,
  sessionPath,
} from './real-stack';
import {
  attachView,
  CLOSED,
  CLOSING,
  dashboardOf,
  LIVE,
  OPENED,
  OPENING,
  reportOf,
  turnOf,
} from './science-log-study';

/*
 * A study in the Science log, as a person follows one: the map, what was found and why, the
 * checks by their results, every entry; what the agent writes appears while it works; a question
 * about a check is answered; a dashboard that follows the study; the report; links from the
 * conversation and the report into the log; and the log found again as it was left.
 */

registerRealStack();
test.setTimeout(420_000);

const SHOTS = process.env['SCIENCE_SHOTS'];
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const canvasOf = (page: Page) => page.getByRole('complementary', { name: 'Workspace canvas' });

/** What the Science log draws. */
const logOf = (page: Page): Locator =>
  page.frameLocator('iframe[aria-label="Science log"]').frameLocator('iframe').locator('body');

/** Show the Science log from the strip beside the conversation. */
async function openLog(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: /^(?:Show|Hide) the workbench$/u });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  const item = page
    .getByRole('toolbar', { name: 'Workbench lists', exact: true })
    .getByRole('button', { name: 'Science log', exact: true });
  if ((await item.getAttribute('aria-pressed')) !== 'true') await item.click();
  await expect(logOf(page).getByRole('tablist', { name: 'Science log views' })).toBeVisible();
}

const section = (page: Page, name: 'Map' | 'Findings' | 'Checks' | 'Explore') =>
  logOf(page)
    .getByRole('tablist', { name: 'Science log views' })
    .getByRole('tab', { name, exact: true });

const said = (page: Page, text: string) => conversationLog(page).getByText(text).first();

/** The study and the entry that the link in the agent's message names. */
async function linkedEntry(request: APIRequestContext, session: string): Promise<[string, string]> {
  let named: RegExpExecArray | null = null;
  // The text is on screen while it streams; the transcript has it once the reply is stored.
  await expect(async () => {
    const messages = await apiJson<unknown>(request, 'GET', `/v1/sessions/${session}/messages`);
    named = /science-entry:\/\/([er]_\w+)\/([er]_\w+)/u.exec(JSON.stringify(messages));
    expect(named).not.toBeNull();
  }).toPass({ timeout: 30_000 });
  const [, study, entry] = named!;
  return [study!, entry!];
}

test('a study is followed from its question to its report', async ({
  browser,
  page,
  request,
}) => {
  const conversation = await newConversation(request, 'Pendulum', { approval_mode: 'bypass' });
  const asks = { open: 'study the pendulum', go: 'go on with it', close: 'finish the study' };
  await scriptModel(request, turnOf(asks.open, 0, OPENING, OPENED), 'Ready.');
  page.setDefaultTimeout(30_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(conversation.url);
  await send(page, asks.open);
  await expect(said(page, 'The study is open')).toBeVisible({ timeout: 180_000 });

  // The script of the first turn put both ids in its last message.
  const link = conversationLog(page).locator('[data-plugin-link="science-entry"]').first();
  await expect(link).toBeVisible();
  const [study, first] = await linkedEntry(request, conversation.sessionId);

  // The map: the question, each idea with its method and result.
  await openLog(page);
  const log = logOf(page);
  await expect(section(page, 'Map')).toHaveAttribute('aria-selected', 'true');
  const map = log.getByLabel(/^Map of the study/u);
  await expect(map).toContainText('What sets the period of the pendulum?');
  await expect(map).toContainText('The arm length sets the period');
  await expect(map).toContainText('Change the weight');
  await shot(page, 'map-1440');

  // Findings: no answer yet, the target missed, what was checked and the ideas.
  await section(page, 'Findings').click();
  await expect(log).toContainText('No answer yet.');
  const target = log.getByRole('button', { name: /Ten cycles take within 0\.2 s of 12 s/u }).first();
  await expect(target).toContainText('1 result');
  await expect(log).toContainText('0 of 1 met');
  await expect(log.getByRole('button', { name: /timer agrees with a second clock/u })).toContainText(
    '0 results',
  );
  const ideas = log.locator('[data-findings-group="ideas"]');
  await expect(ideas).toContainText('Idea 1');
  await expect(ideas).toContainText('Idea 2');
  await expect(ideas).not.toContainText('Refuted');

  // How it is known: from the check to the result, the call and back to the conversation.
  await target.click();
  const trace = log.getByLabel('How we know', { exact: true }).first();
  await expect(trace).toContainText('14.2 s with twice the weight');
  await shot(page, 'how-we-know-1440');
  await trace.getByRole('button', { name: 'Close How we know' }).click();

  // What the agent writes appears while it works.
  await scriptModel(
    request,
    turnOf(asks.go, OPENING.length, LIVE, 'The arm length does it: 11.9 s.'),
    'Ready.',
  );
  await send(page, asks.go);
  await expect(ideas).toContainText('Refuted', { timeout: 60_000 });
  await expect(said(page, 'The arm length does it')).toHaveCount(0);
  await expect(target).toContainText('2 results', { timeout: 60_000 });
  await expect(said(page, 'The arm length does it')).toBeVisible({ timeout: 120_000 });
  await expect(log).toContainText('Two results of the target disagree');

  // To waive a check the agent asks. The study shows that it waits, the person answers.
  await scriptModel(
    request,
    turnOf(asks.close, OPENING.length + LIVE.length, CLOSING, CLOSED),
    'Ready.',
  );
  await send(page, asks.close);
  const waiting = log.locator('[data-findings-group="waiting"]');
  await expect(waiting).toContainText('Waive check', { timeout: 60_000 });
  await shot(page, 'waiting-1440');
  const card = decisionCard(page, 'question');
  await card.getByRole('radio', { name: 'Yes' }).or(card.getByRole('button', { name: 'Yes' })).first().click();
  const submit = card.getByRole('button', { name: /^(?:Submit|Send|Answer)/u });
  if (await submit.count()) await submit.first().click();
  await expect(waiting).toHaveCount(0, { timeout: 60_000 });
  await expect(log).toContainText('there is no second clock here');
  await expect(said(page, 'Concluded; the measurements')).toBeVisible({ timeout: 120_000 });
  await expect(log.locator('[data-findings-group="answer"]')).toContainText(
    'The arm length sets the period; the weight does not.',
  );
  await expect(log.locator('[data-findings-group="not-checked"]')).toContainText(
    'Large swings were not tried',
  );
  await expect(log).toContainText('1 of 1 met');
  await shot(page, 'findings-1440');

  // The measurements as a file, for the agent's own analysis.
  const files = readdirSync(conversation.root, { recursive: true }).map(String);
  const csv = files.find((name) => /measurements-.*\.csv$/u.test(name))!;
  expect(readFileSync(join(conversation.root, csv), 'utf8')).toMatch(
    /ten_cycle_time,14\.2,s,0\.5[\s\S]*ten_cycle_time,11\.9,s,0\.35/u,
  );

  // Checks by results: a cell opens the result, with where its verdict was read.
  await section(page, 'Checks').click();
  await log.getByRole('button', { name: 'Result 2, Pass' }).click();
  const result = log.getByRole('region', { name: 'Result 2' });
  await expect(result).toContainText('11.9 s at 0.35 m');
  await expect(result).toContainText('value.ok');
  await shot(page, 'checks-1440');
  await result.getByRole('button', { name: 'Show in conversation' }).click();
  await expect(said(page, 'Update log status')).toBeVisible();
  // The plugin says what the row of its call names.
  await expect(conversationLog(page).getByText('refuted', { exact: true })).toBeVisible();
  await shot(page, 'rows-1440');

  // Every entry, searched and opened, with its measurement and what produced it.
  await section(page, 'Explore').click();
  await log.getByRole('searchbox', { name: 'Search entries' }).fill('0.35 m');
  const found = log.locator('[data-entry-row]').filter({ hasText: '11.9 s at 0.35 m' }).first();
  await found.click();
  const detail = log.locator('[data-slot="science-entry-detail"]').first();
  await expect(detail).toContainText('ten_cycle_time');
  await expect(detail).toContainText('11.9 s');
  await expect(detail).toContainText('arm_m');
  await detail.getByText('Provenance & connections').click();
  await expect(detail).toContainText('Produced by');
  await shot(page, 'explore-1440');

  // A link in the conversation shows its entry.
  await link.click();
  await expect(log.getByRole('region', { name: 'Result 1' })).toContainText(
    '14.2 s with twice the weight',
  );

  // A dashboard attached to the study reads its measurements as they are.
  writeFileSync(join(conversation.root, 'times.json'), JSON.stringify(dashboardOf(study)));
  const calls = attachView(study, 'times.json');
  const before = OPENING.length + LIVE.length + CLOSING.length;
  await scriptModel(request, turnOf('attach a view', before, calls, 'The view is there.'), 'Ready.');
  await send(page, 'attach a view');
  await expect(said(page, 'The view is there.')).toBeVisible({ timeout: 120_000 });
  // Publishing opened it beside the conversation; the study opens it too.
  await expect(canvasOf(page).getByText('ten_cycle_time').first()).toBeVisible({ timeout: 60_000 });
  await openLog(page);
  await log.getByRole('button', { name: 'Times by length' }).click();
  await expect(canvasOf(page).getByText('ten_cycle_time').first()).toBeVisible({ timeout: 60_000 });
  await expect(canvasOf(page).getByText('11.9').first()).toBeVisible();
  await shot(page, 'view-1440');

  // The report: written beside the conversation, with its progress, and opened when it is there.
  await openLog(page);
  await scriptModel(request, reportOf(study, first), 'Ready.');
  await log.getByRole('button', { name: 'Write report' }).click();
  await expect(log).toContainText('Draft the report with citations', { timeout: 60_000 });
  await shot(page, 'report-progress-1440');
  const report = canvasOf(page).getByRole('heading', { name: 'What sets the period' });
  await expect(report).toBeVisible({ timeout: 180_000 });
  await expect(canvasOf(page)).toContainText('Ten cycles take within 0.2 s of 12 s');
  await shot(page, 'report-1440');
  await canvasOf(page).getByText('the last result').click();
  await expect(log.getByRole('region', { name: 'Result 1' })).toBeVisible();

  // Found again as it was left.
  await section(page, 'Checks').click();
  await page.reload();
  await openLog(page);
  await expect(section(page, 'Checks')).toHaveAttribute('aria-selected', 'true');
  await expect(log.getByRole('button', { name: 'Open report' })).toBeVisible();

  // An exported conversation carries the study, and opens it without CLIO.
  await page.getByRole('button', { name: 'Conversation menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  const exported = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('menuitem', { name: 'Download HTML' }).click();
  const archive = join(conversation.root, 'study.html');
  await (await exported).saveAs(archive);
  const offline = await browser.newContext({ offline: true, viewport: { width: 1440, height: 900 } });
  const review = await offline.newPage();
  review.setDefaultTimeout(30_000);
  await review.goto(pathToFileURL(archive).href);
  const kept = review.frameLocator('iframe[aria-label="Science log"]').locator('body');
  const mode = (name: string) => kept.getByRole('tab', { name, exact: true });
  await mode('Findings').click();
  await expect(kept.locator('[data-findings-group="answer"]')).toContainText(
    'The arm length sets the period; the weight does not.',
  );
  await shot(review, 'export-1440');
  // A link of the plugin in a message shows its entry in the saved log, the one open and one closed.
  const cited = review.locator('[data-plugin-link="science-entry"]').first();
  await cited.click();
  await expect(kept.getByRole('region', { name: 'Result 1' })).toContainText(
    '14.2 s with twice the weight',
  );
  await shot(review, 'export-link-1440');
  await review.getByRole('tab', { name: 'Runs', exact: true }).click();
  await expect(kept).toHaveCount(0);
  await cited.click();
  await expect(kept.getByRole('region', { name: 'Result 1' })).toBeVisible();
  // With what a cited call ran, which the page reads after a click.
  await mode('Explore').click();
  await kept.getByRole('searchbox', { name: 'Search entries' }).fill('0.35 m');
  await kept.locator('[data-entry-row]').filter({ hasText: '11.9 s at 0.35 m' }).first().click();
  const source = kept.locator('[data-slot="science-entry-detail"]').first();
  await source.getByText('Provenance & connections').click();
  await source.getByText('Produced by:').click();
  await source.getByText('Technical details').first().click();
  await expect(source.locator('[data-slot="science-call-record"]')).toContainText('CLIO');
  await shot(review, 'export-call-1440');
  await offline.close();
  // Without scripts it reads as text, and a person's own script finds it in the JSON.
  const plain = await browser.newContext({ offline: true, javaScriptEnabled: false });
  const text = await plain.newPage();
  await text.goto(pathToFileURL(archive).href);
  const read = text.locator('#plugin-science-log');
  await expect(read.getByRole('heading', { name: 'Science Log' })).toBeVisible();
  await expect(read).toContainText('The arm length sets the period; the weight does not.');
  await expect(read.getByRole('cell', { name: 'Met', exact: true })).toBeVisible();
  await expect(read).toContainText('Large swings were not tried');
  await read.scrollIntoViewIfNeeded();
  await shot(text, 'export-text-1440');
  await plain.close();
  const { plugins } = await apiJson<{
    plugins: Record<string, { data: { study: string; calls: Record<string, unknown> } }>;
  }>(request, 'GET', `/v1/sessions/${conversation.sessionId}/export`);
  expect(plugins['science-log']!.data.study).toBe(study);
  expect(Object.keys(plugins['science-log']!.data.calls).length).toBeGreaterThan(0);

  // Another study builds on this one, and leads back to it.
  const next = await newSession(request, conversation.workspaceId, 'Friction', 'bypass');
  await scriptModel(
    request,
    turnOf(
      'does friction matter',
      0,
      [
        {
          name: 'log_entry',
          arguments: {
            type: 'question',
            fields: { statement: 'Does friction change the period?' },
            links: { builds_on: study },
          },
        },
      ],
      'A second study is open.',
    ),
    'Ready.',
  );
  await page.goto(sessionPath(conversation.workspaceId, next));
  await send(page, 'does friction matter');
  await expect(said(page, 'A second study is open.')).toBeVisible({ timeout: 120_000 });
  await openLog(page);
  await section(page, 'Findings').click();
  const earlier = log.locator('[data-findings-group="builds-on"]');
  await expect(earlier).toContainText('What sets the period of the pendulum?');
  await earlier.getByRole('button').first().click();
  await expect(page).toHaveURL(new RegExp(conversation.sessionId, 'u'));

  // On a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(conversation.url);
  await openLog(page);
  await section(page, 'Findings').click();
  await expect(log.locator('[data-findings-group="answer"]')).toContainText('The arm length sets');
  await shot(page, 'phone-390');
});
