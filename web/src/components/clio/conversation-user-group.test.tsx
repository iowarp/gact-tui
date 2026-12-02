import type { Message } from '@clio/core/v3';
import { expect, it } from 'vitest';
import { canGroupUserMessages } from './conversation-user-group';

function message(id: string, role: Message['role'] = 'user'): Message {
  return {
    id,
    role,
    session_id: 's',
    created_at: '2026-10-15T18:00:00Z',
    blocks: [{ id: `${id}-text`, type: 'text', text: id }],
  };
}

it('does not group across a different session, execution mode, or response envelope', () => {
  const first = message('first');
  expect(canGroupUserMessages(first, message('second'))).toBe(true);
  expect(canGroupUserMessages(first, { ...message('second'), session_id: 'other' })).toBe(false);
  expect(canGroupUserMessages(first, message('assistant', 'assistant'))).toBe(false);
  expect(
    canGroupUserMessages(first, {
      ...message('second'),
      metadata: { behavior: { execution_mode: 'plan' } },
    }),
  ).toBe(false);
  expect(
    canGroupUserMessages(first, { ...message('second'), metadata: { ask_user_resume: true } }),
  ).toBe(false);
  expect(
    canGroupUserMessages(
      {
        ...first,
        metadata: { steer_delivery: { assistant_message_id: 'owner', after_part_id: 'x' } },
      },
      {
        ...message('second'),
        metadata: { steer_delivery: { assistant_message_id: 'owner', after_part_id: 'y' } },
      },
    ),
  ).toBe(false);
});
