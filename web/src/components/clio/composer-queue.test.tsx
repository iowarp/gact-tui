import type { QueuedMessage } from '@clio/core/v3';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ClioComposerQueue } from './composer-queue';

afterEach(cleanup);

const queued = (id: string, text: string, position: number): QueuedMessage => ({
  id,
  session_id: 'session_1',
  revision: 1,
  position,
  parts: [{ type: 'text', text }],
  metadata: {},
  client_message_id: id,
  idempotency_key: id,
  behavior: {
    reasoning_effort: 'medium',
    execution_mode: 'execute',
    confirmation_policy: 'ask',
  },
  model: { provider_id: 'codex', model_id: 'gpt-5.6-luna' },
  created_at: '2026-08-31T12:00:00Z',
  updated_at: '2026-08-31T12:00:00Z',
});

function renderQueue(overrides: Partial<Parameters<typeof ClioComposerQueue>[0]> = {}) {
  const props = {
    messages: [queued('queue_1', 'First message', 0), queued('queue_2', 'Second message', 1)],
    promoteDelivery: 'steer' as const,
    onDelete: vi.fn().mockResolvedValue(undefined),
    onOpenResource: vi.fn(),
    onPromote: vi.fn().mockResolvedValue(undefined),
    onReorder: vi.fn().mockResolvedValue(undefined),
    onUpdate: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  render(
    <TooltipProvider>
      <ClioComposerQueue {...props} />
    </TooltipProvider>,
  );
  return props;
}

describe('ClioComposerQueue', () => {
  it('preserves a local edit when the service rejects a stale revision', async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn().mockRejectedValue(new Error('revision conflict'));
    renderQueue({ onUpdate });

    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const input = screen.getByRole('textbox', { name: 'Edit queued message' });
    await user.clear(input);
    await user.type(input, 'Locally revised message');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'queue_1', revision: 1 }),
      'Locally revised message',
    );
    expect(screen.getByDisplayValue('Locally revised message')).toBeVisible();
  });
});
