import type { PendingInteraction } from '@clio/core/v3';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ClioPendingInteractions } from './pending-interactions';

afterEach(cleanup);

const nextQuestion = () =>
  within(screen.getByRole('group', { name: 'Answers' })).getByRole('button', {
    name: 'Next question',
  });
const question = (id: string): PendingInteraction => ({
  id,
  kind: 'question',
  status: 'pending',
  owner_session_id: 's',
  attended_session_id: 's',
  title: 'Question from agent',
  prompt: `Question ${id}?`,
  source: { protocol: 'native' },
  created_at: '2026-10-16T12:00:00Z',
  actions: ['answer', 'cancel'],
});
const bundle: PendingInteraction = {
  ...question('bundle'),
  prompt: 'Choose the analysis',
  payload: {
    metadata: {
      question_bundle: {
        questions: [
          {
            id: 'view',
            question: 'Which view?',
            kind: 'choice',
            options: [
              { label: 'Table', value: 'table' },
              { label: 'Plot', value: 'plot' },
            ],
          },
          {
            id: 'region',
            question: 'Which region?',
            kind: 'choice',
            allow_freeform: true,
            options: [{ label: 'Europe', value: 'eu' }],
          },
          {
            id: 'notes',
            question: 'What should I emphasize?',
            kind: 'freeform',
            allow_freeform: true,
            options: [],
          },
        ],
      },
    },
  },
};

it('treats a question id matching an Object property as an unanswered field', async () => {
  const onResponse = vi.fn();
  const interaction: PendingInteraction = {
    ...question('prototype-name'),
    payload: {
      metadata: {
        question_bundle: {
          questions: [
            {
              id: 'constructor',
              question: 'Which constructor?',
              kind: 'freeform',
              allow_freeform: true,
              options: [],
            },
          ],
        },
      },
    },
  };
  render(
    <ClioPendingInteractions
      interactions={[interaction]}
      viewedSessionId="s"
      onResponse={onResponse}
    />,
  );
  expect(screen.getByRole('button', { name: 'Submit all answers' })).toBeDisabled();
  await userEvent.type(screen.getByRole('textbox'), 'Default');
  await userEvent.click(screen.getByRole('button', { name: 'Submit all answers' }));
  expect(onResponse).toHaveBeenCalledWith(interaction, {
    action: 'answer',
    metadata: { answers: { constructor: { answer: 'Default', selected_options: [] } } },
  });
});

it('submits three answers together, preserves drafts across requests, and retains answers on retry', async () => {
  const user = userEvent.setup();
  const onResponse = vi
    .fn()
    .mockRejectedValueOnce(new Error('Try again'))
    .mockResolvedValue(undefined);
  render(
    <ClioPendingInteractions
      viewedSessionId="s"
      interactions={[bundle, question('other')]}
      onResponse={onResponse}
    />,
  );
  await user.click(screen.getByRole('radio', { name: 'Table' }));
  await user.click(nextQuestion());
  await user.click(screen.getByRole('radio', { name: 'Other answer' }));
  await user.type(screen.getByRole('textbox', { name: 'Which region?' }), 'New Zealand');
  await user.click(screen.getByRole('button', { name: 'Next request' }));
  await user.click(screen.getByRole('button', { name: 'Previous request' }));
  expect(screen.getByRole('textbox', { name: 'Which region?' })).toHaveValue('New Zealand');
  await user.click(nextQuestion());
  expect(screen.getByRole('button', { name: 'Submit all answers' })).toBeDisabled();
  expect(onResponse).not.toHaveBeenCalled();
  await user.type(screen.getByRole('textbox', { name: 'What should I emphasize?' }), 'Uncertainty');
  await user.click(screen.getByRole('button', { name: 'Submit all answers' }));
  // The card keeps the service's short reason as a sentence.
  expect(await screen.findByText('Try again.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await user.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('radio', { name: 'Table' })).toBeChecked();
  await user.click(nextQuestion());
  await user.click(nextQuestion());
  expect(screen.getByRole('textbox')).toHaveValue('Uncertainty');
  await user.click(screen.getByRole('button', { name: 'Submit all answers' }));
  await waitFor(() => expect(onResponse).toHaveBeenCalledTimes(2));
  const response = {
    action: 'answer',
    metadata: {
      answers: {
        view: { answer: '', selected_options: ['table'] },
        region: { answer: 'New Zealand', selected_options: [] },
        notes: { answer: 'Uncertainty', selected_options: [] },
      },
    },
  };
  expect(onResponse).toHaveBeenNthCalledWith(1, bundle, response);
  expect(onResponse).toHaveBeenNthCalledWith(2, bundle, response);
}, 20_000);
