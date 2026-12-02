import type { ToolPresentationBlock } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { childReports } from '@/lib/child-reports';

const REPORTS: ToolPresentationBlock[] = [
  {
    id: 'wait-task-0',
    type: 'text',
    label: 'task_a: Assignment complete',
    title: 'explore arc',
    model: 'claude-haiku-5-5',
    status: 'completed',
    text: 'ARC keeps the **live context plane**.',
  },
  {
    id: 'wait-task-1',
    type: 'text',
    label: 'task_b: Failed',
    title: 'explore plugins',
    status: 'failed',
    severity: 'error',
    text: 'The child ran out of steps.',
  },
  {
    id: 'wait-task-2',
    type: 'text',
    label: 'task_c',
    title: 'explore providers',
    status: 'pending',
    result_kind: 'snapshot',
    text: 'Pending when this call returned.',
  },
];

describe('report tabs', () => {
  it('selects only the per-child blocks of a wait', () => {
    const blocks: ToolPresentationBlock[] = [
      { id: 'wait-targets', type: 'text', text: 'task_a, task_b' },
      ...REPORTS,
    ];
    expect(childReports(blocks).map((block) => block.id)).toEqual([
      'wait-task-0',
      'wait-task-1',
      'wait-task-2',
    ]);
  });
});
