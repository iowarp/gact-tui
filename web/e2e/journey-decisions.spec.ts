import { expect, test, type Request } from '@playwright/test';
import {
  apiJson,
  conversationLog,
  decisionCard,
  newConversation,
  scriptModel,
  send,
  registerRealStack,
  type ScriptRule,
} from './real-stack';

/*
 * The decisions a person makes for the agent, each on its own card: a question,
 * a tool permission and a plan review. A declined tool reads as declined, never
 * as a process that exited; a link the browser blocked is never reported as
 * accepted.
 */

registerRealStack();

const rules: ScriptRule[] = [
  // The tool call returns a receipt saying the question waits; the answer then
  // reaches the agent later in the same turn.
  {
    name: 'ask-answered',
    when: { user: 'ask', step: 2 },
    reply: { text: 'Using the chosen dataset.' },
  },
  {
    name: 'ask-receipt',
    when: { user: 'ask', after_tool: 'ask_user' },
    reply: { text: 'I asked which dataset to use.' },
  },
  {
    name: 'ask',
    when: { user: 'ask', step: 0 },
    reply: {
      calls: [
        {
          name: 'ask_user',
          arguments: {
            question: 'Which dataset should I use?',
            kind: 'choice',
            options: [{ label: 'Stations' }, { label: 'Events' }],
            allow_freeform: false,
          },
        },
      ],
    },
  },
  {
    name: 'run-declined',
    when: { user: 'run', after_tool: 'shell_bash' },
    reply: { text: 'The command did not run.' },
  },
  {
    name: 'run',
    when: { user: 'run', step: 0 },
    reply: { calls: [{ name: 'shell_bash', arguments: { command: 'mkdir journey-denied' } }] },
  },
  {
    name: 'plan-exit',
    when: { user: 'plan', after_tool: 'plan_update' },
    reply: {
      calls: [{ name: 'plan_exit', arguments: { summary: 'Read the table, then plot it' } }],
    },
  },
  {
    name: 'plan-update',
    when: { user: 'plan', after_tool: 'plan_enter' },
    reply: {
      calls: [
        {
          name: 'plan_update',
          arguments: { content: '1. Read the station table\n2. Plot station coverage' },
        },
      ],
    },
  },
  {
    name: 'plan-settled',
    when: { user: 'plan', after_tool: 'plan_exit' },
    reply: { text: 'Plan reviewed.' },
  },
  {
    name: 'plan',
    when: { user: 'plan', step: 0 },
    reply: { calls: [{ name: 'plan_enter', arguments: { reason: 'Survey before acting' } }] },
  },
];

test('question, permission and plan cards stay separate decisions', async ({ page, request }) => {
  await scriptModel(request, rules);
  const conversation = await newConversation(request, 'Journey decisions', {
    approval_mode: 'ask',
  });
  await page.goto(conversation.url);
  const log = conversationLog(page);

  await send(page, 'ask which dataset');
  const question = decisionCard(page, 'question').filter({
    hasText: 'Which dataset should I use?',
  });
  await expect(question).toBeVisible({ timeout: 60_000 });
  await expect(decisionCard(page, 'permission')).toHaveCount(0);
  await expect(decisionCard(page, 'plan_exit')).toHaveCount(0);
  await question
    .getByRole('radio', { name: 'Stations' })
    .or(question.getByRole('button', { name: 'Stations' }))
    .first()
    .click();
  const sendAnswer = question.getByRole('button', { name: 'Send response', exact: true });
  if (await sendAnswer.isVisible()) await sendAnswer.click();
  await expect(log.getByText('Using the chosen dataset.')).toBeVisible({ timeout: 60_000 });
  await expect(log.getByRole('group', { name: /Asked questions/ })).toContainText('Stations');
  await expect(question).toHaveCount(0);

  await send(page, 'run the check');
  const permission = decisionCard(page, 'permission');
  await expect(permission).toBeVisible({ timeout: 60_000 });
  await expect(decisionCard(page, 'question')).toHaveCount(0);
  await expect(permission).toContainText('mkdir journey-denied');
  await permission.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(log.getByText('The command did not run.')).toBeVisible({ timeout: 60_000 });
  await expect(permission).toHaveCount(0);
  // A declined command never started, so nothing reads as a process that exited.
  await expect(log).not.toContainText(/exit code|exited/i);

  await send(page, 'plan the survey');
  const plan = decisionCard(page, 'plan_exit').first();
  await expect(plan).toBeVisible({ timeout: 60_000 });
  await expect(plan).toContainText('Plot station coverage');
  await expect(decisionCard(page, 'question')).toHaveCount(0);
  await expect(decisionCard(page, 'permission')).toHaveCount(0);
});

test('a link the browser blocks is never reported as accepted', async ({ page, request }) => {
  await scriptModel(request, []);
  const conversation = await newConversation(request, 'Journey link consent');
  await apiJson(
    request,
    'POST',
    `/v1/sessions/${encodeURIComponent(conversation.sessionId)}/questions`,
    {
      prompt: 'Open the provider sign-in page?',
      kind: 'confirmation',
      source: 'mcp_elicitation',
      allow_freeform: true,
      metadata: {
        elicitation: { mode: 'url', url: 'https://example.org/clio-journey-sign-in' },
      },
    },
  );
  // The browser refuses every popup, as a strict popup blocker does.
  await page.addInitScript(() => {
    window.open = () => {
      throw new Error('Popup blocked');
    };
  });
  const responses: string[] = [];
  page.on('request', (sent: Request) => {
    if (sent.method() !== 'GET' && /\/(questions|interactions)\//u.test(sent.url())) {
      responses.push(`${sent.method()} ${sent.url()}`);
    }
  });
  await page.goto(conversation.url);
  const consent = decisionCard(page, 'question').filter({
    hasText: 'Open the provider sign-in page?',
  });
  await expect(consent).toBeVisible({ timeout: 30_000 });
  await consent.getByRole('button', { name: 'Open link', exact: true }).click({
    modifiers: ['Shift'],
  });
  await expect(consent.getByRole('alert')).toHaveText(
    'The browser blocked this link. It has not been accepted.',
  );
  await page.waitForTimeout(1_000);
  expect(responses).toEqual([]);
  await expect(consent).toBeVisible();
});
