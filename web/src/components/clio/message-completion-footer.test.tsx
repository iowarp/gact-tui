import { expect, it } from 'vitest';
import type { Message, ToolInvocation } from '@clio/core/v3';
import { messageToolCallCounts } from './message-tool-call-counts';

const message: Message = {
  id: 'failed-turn',
  session_id: 's',
  role: 'assistant',
  created_at: '2026-10-08T00:00:00Z',
  completed_at: '2026-10-08T00:01:00Z',
  stop_reason: 'completed',
  blocks: [{ id: 'answer', type: 'text', text: 'The result is ready.', channel: 'answer' }],
};

it('deduplicates recorded calls and counts semantic failures rather than unrelated session tools', () => {
  const call = (id: string, state: ToolInvocation['state'] = 'succeeded'): ToolInvocation => ({
    id,
    session_id: 's',
    name: 'fs_read_file',
    state,
  });
  const tools: Record<string, ToolInvocation> = {
    success: call('success'),
    failed: call('failed', 'failed'),
    semantic: {
      ...call('semantic'),
      presentation: { status: 'failed', summary: 'Failed', blocks: [] },
    },
    denied: {
      ...call('denied'),
      presentation: { status: 'denied', summary: 'Denied', blocks: [] },
    },
    cancelled: call('cancelled', 'cancelled'),
    partial: {
      ...call('partial'),
      presentation: { status: 'degraded', summary: 'Partial', blocks: [] },
    },
    unrelated: call('unrelated', 'failed'),
  };
  expect(
    messageToolCallCounts(
      {
        ...message,
        blocks: [
          { id: 'answer', type: 'text', text: 'Completed.' },
          ...[
            'success',
            'failed',
            'semantic',
            'denied',
            'cancelled',
            'partial',
            'missing',
            'failed',
          ].map((tool_id, index) => ({ id: `b${index}`, type: 'tool' as const, tool_id })),
        ],
      },
      tools,
    ),
  ).toEqual({ toolCount: 7, failedToolCount: 2 });
});
