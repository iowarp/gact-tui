import type { ToolInvocation } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { getToolFailureDetail } from './tool-presentation';

// Minimal recorded shapes from the reported export, without its private payloads.
const shell: ToolInvocation = {
  id: 'shell',
  session_id: 's',
  name: 'shell_bash',
  state: 'succeeded',
  input: { command: 'Get-Location', cwd: null },
  output: {
    content: [],
    structuredContent: {
      exit_code: 1,
      stderr: 'windows sandbox failed: CreateProcessWithLogonW failed: 2\n',
    },
  },
  presentation: {
    action: 'Run',
    status: 'failed',
    summary: '',
    blocks: [
      {
        id: 'terminal',
        type: 'terminal',
        command: 'Get-Location',
        exit_code: 1,
        text: 'windows sandbox failed: CreateProcessWithLogonW failed: 2\n',
      },
    ],
  },
};

describe('recorded failure detail selection', () => {
  it.each([
    { tool: shell, expected: 'windows sandbox failed: CreateProcessWithLogonW failed: 2' },
    {
      tool: {
        ...shell,
        presentation: undefined,
        state: 'denied' as const,
        error: 'Writes outside /workspace are blocked by the folder policy',
      },
      expected: 'Writes outside /workspace are blocked by the folder policy',
    },
    {
      tool: {
        ...shell,
        presentation: { ...shell.presentation!, blocks: [], diagnostic: 'Runtime unavailable' },
      },
      expected: 'Runtime unavailable',
    },
    {
      tool: {
        ...shell,
        presentation: {
          ...shell.presentation!,
          blocks: [{ id: 't', type: 'terminal' as const, timed_out: true }],
        },
      },
      expected: 'Process timed out.',
    },
    {
      tool: {
        ...shell,
        presentation: {
          ...shell.presentation!,
          blocks: [{ id: 't', type: 'terminal' as const, exit_code: 1 }],
        },
      },
      expected: 'Process exited with code 1. No diagnostic output was recorded.',
    },
  ])('preserves the reason: $expected', ({ tool, expected }) => {
    expect(getToolFailureDetail(tool)).toBe(expected);
  });
  // The denied row already says Denied and who decided, so a reason that only restates
  // the refusal is not repeated in the opened body.
  it.each(['Permission denied by user', 'Denied by you', 'denied.'])(
    'does not repeat a refusal that only restates the decision: %s',
    (error) => {
      const tool = { ...shell, presentation: undefined, state: 'denied' as const, error };
      expect(getToolFailureDetail(tool)).toBeUndefined();
      expect(getToolFailureDetail({ ...tool, state: 'failed' })).toBe(error);
    },
  );
});
