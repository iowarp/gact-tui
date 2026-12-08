import { expect, it } from 'vitest';
import { injectionPresentation } from './injection-presentation';

it('shows selections and declines without serializing their bookkeeping', () => {
  const header =
    '[CLIO; question_answer; Question task_question: completed; notification mail_question]\n';
  expect(
    injectionPresentation(
      'question_answer',
      header + JSON.stringify({ selected_options: ['Local'] }),
    ),
  ).toMatchObject({ label: 'Your answer', text: 'Selected: Local', format: 'text' });
  expect(
    injectionPresentation('question_answer', header + JSON.stringify({ action: 'decline' })),
  ).toMatchObject({ text: 'You declined to answer.' });
});

function notification(kind: string, value: unknown, status = 'completed'): string {
  return `[CLIO; task_result; ${kind} task_example: ${status}; notification outcome:example]\n${JSON.stringify(value)}`;
}

const shell = {
  command: 'cat report.py',
  stdout: 'import json\nprint("result")\n',
  stderr: 'A recorded warning\n',
  exit_code: 0,
  timed_out: false,
};

it('unwraps canonical shell output once, preserving real newlines and errors', () => {
  const value = injectionPresentation(
    'task_result',
    notification('Shell', {
      task_id: 'native-id',
      result_type: 'complete',
      result: {
        structuredContent: shell,
        content: [{ type: 'text', text: JSON.stringify(shell) }],
      },
    }),
  );
  expect(value?.label).toBe('Command finished');
  expect(value?.terminal?.command).toBe('cat report.py');
  expect(value?.terminal?.text).toBe(
    'import json\nprint("result")\n\n\nStandard error:\nA recorded warning\n',
  );
  expect(value?.terminal?.exit_code).toBe(0);
  expect(value?.terminal?.text).not.toContain('structuredContent');
});

it('uses the recorded logical failure even when native transport completed', () => {
  const value = injectionPresentation(
    'task_result',
    notification(
      'Shell',
      { result_type: 'complete', result: { structuredContent: { ...shell, exit_code: 1 } } },
      'failed',
    ),
  );
  expect(value?.label).toBe('Command failed');
  expect(value?.terminal?.exit_code).toBe(1);
});

it('retains explicit truncation and timeout information', () => {
  const value = injectionPresentation(
    'task_result',
    notification('Shell', {
      ...shell,
      stdout_truncated: true,
      timed_out: true,
    }),
  );
  expect(value?.notice).toContain('truncated');
  expect(value?.terminal?.timed_out).toBe(true);
});

it('reads a text-only MCP result without requiring structured content', () => {
  expect(
    injectionPresentation(
      'task_result',
      notification('MCP', {
        result_type: 'complete',
        result: { content: [{ type: 'text', text: '**Report ready.**' }] },
      }),
    ),
  ).toEqual({
    label: 'Tool task finished',
    task: { kind: 'MCP', handle: 'task_example', status: 'completed' },
    text: '**Report ready.**',
    format: 'markdown',
  });
});

it('formats structured MCP output without duplicating its text encoding', () => {
  const value = injectionPresentation(
    'task_result',
    notification('MCP', {
      result_type: 'complete',
      result: {
        structuredContent: { count: 48, paths: ['a', 'b'] },
        content: [{ type: 'text', text: 'duplicate encoding' }],
      },
    }),
  );
  expect(value?.text).toBe('{\n  "count": 48,\n  "paths": [\n    "a",\n    "b"\n  ]\n}');
  expect(value?.format).toBe('json');
});

it('keeps native failures with no result readable', () => {
  expect(
    injectionPresentation(
      'task_result',
      notification(
        'MCP',
        {
          result_type: 'error',
          result: null,
          error: 'Connection lost.',
        },
        'failed',
      ),
    )?.text,
  ).toBe('Connection lost.');
});

it.each([
  'unstructured historical result',
  '[CLIO; task_result; Shell task_x: completed]\n{broken',
  '[CLIO; peer; Shell task_x: completed]\n{"stdout":"unrelated"}',
])('retains unrecognized or malformed evidence without guessing: %s', (text) => {
  expect(injectionPresentation('task_result', text)).toBeNull();
});

it('reads a background script notify as a message from the script, grouped by script', () => {
  const one = {
    type: 'clio.code.notify',
    tasks: [
      {
        handle: 'task_a',
        label: 'Watch job 42',
        notifies: [{ message: 'Job 42 finished at step 900', data: { step: 900 }, at: 't' }],
      },
    ],
  };
  expect(
    injectionPresentation(
      'attention',
      `[CLIO; attention; Code task_a: running; notification mail_1]\n${JSON.stringify(one)}`,
    ),
  ).toEqual({
    label: 'Message from Watch job 42',
    text: '- Job 42 finished at step 900',
    format: 'markdown',
    tasks: [{ handle: 'task_a', label: 'Watch job 42' }],
  });
  const two = {
    type: 'clio.code.notify',
    tasks: [
      { handle: 'task_a', label: 'Printer', notifies: [{ message: 'Nozzle at 231 °C' }] },
      { handle: 'task_b', label: '', notifies: [{ message: 'Job done' }] },
    ],
  };
  // Several scripts: no task in the header, which the task-result path cannot read.
  const grouped = injectionPresentation(
    'attention',
    `[CLIO; attention; notification mail_2]\n${JSON.stringify(two)}`,
  );
  expect(grouped?.label).toBe('Messages from 2 background scripts');
  expect(grouped?.text).toBe(
    '**Printer**\n- Nozzle at 231 °C\n\n**a background script**\n- Job done',
  );
  // Each script is shown in Work by its own handle.
  expect(grouped?.tasks).toEqual([
    { handle: 'task_a', label: 'Printer' },
    { handle: 'task_b', label: 'a background script' },
  ]);
});
