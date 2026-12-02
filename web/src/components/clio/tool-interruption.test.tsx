import type { ToolInvocation } from '@clio/core/v3';
import { expect, it } from 'vitest';
import { getToolStatus, getToolInterruptionDetail } from './tool-presentation';
import { withTaskWaitInterruption } from './task-wait-presentation';

function wait(interrupted = 'mail_received'): ToolInvocation {
  return {
    id: 'wait',
    session_id: 's',
    name: 'wait_tasks',
    state: 'succeeded',
    input: { tasks: ['child'], return_when: 'all' },
    output: { outcomes: [], pending: ['child'], timed_out: false, interrupted },
    presentation: { summary: '', blocks: [] },
  };
}
function legacy(): ToolInvocation {
  const text = 'tool call completed after session cancellation';
  return {
    ...wait(),
    state: 'failed',
    error: 'Tool failed',
    output: [{ type: 'text', text }],
    presentation: {
      action: 'Wait',
      subject: 'wait-targets',
      summary: '',
      status: 'failed',
      blocks: [
        { id: 'wait-targets', type: 'text', text: 'child' },
        {
          id: 'wait-task-0',
          type: 'text',
          status: 'pending',
          result_kind: 'snapshot',
          text: 'Pending when this call returned.',
        },
        { id: 'execution-error', type: 'text', severity: 'error', text },
      ],
    },
  };
}

it('projects the exact retained cancellation marker without claiming mail or user attribution', () => {
  const tool = legacy();
  const before = JSON.stringify(tool);
  const shown = withTaskWaitInterruption(tool);
  expect(getToolStatus(tool)).toBe('interrupted');
  expect(getToolInterruptionDetail(shown)).toBe('Interrupted by session cancellation');
  expect(shown.presentation?.blocks.some((block) => block.id === 'execution-error')).toBe(false);
  expect(shown.presentation?.blocks.find((block) => block.id === 'wait-task-0')?.status).toBe(
    'pending',
  );
  expect(shown.output).toBe(tool.output);
  expect(JSON.stringify(tool)).toBe(before);
});
it('does not reclassify another operation carrying the same recorder marker', () => {
  expect(getToolStatus({ ...legacy(), name: 'fs_write_file' })).toBe('failed');
});
it('retains unknown completion state even with an interruption-shaped receipt', () => {
  expect(getToolStatus({ ...legacy(), state: 'unknown' })).toBe('unknown');
});
