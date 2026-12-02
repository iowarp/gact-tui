import {
  infrastructureOperationSchema,
  type InfrastructureOperation,
  type InfrastructureOperationEvent,
} from '@clio/core/v3';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const repository = vi.hoisted(() => ({ infrastructureOperationEvents: vi.fn() }));
vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));

const xterm = vi.hoisted(() => {
  class MockTerminal {
    static instances: MockTerminal[] = [];
    options: Record<string, unknown>;
    write = vi.fn();
    dispose = vi.fn();
    loadAddon = vi.fn();
    open = vi.fn();
    constructor(options: Record<string, unknown>) {
      this.options = options;
      MockTerminal.instances.push(this);
    }
  }
  class MockFitAddon {
    fit = vi.fn();
  }
  return { MockTerminal, MockFitAddon };
});
vi.mock('@xterm/xterm', () => ({ Terminal: xterm.MockTerminal }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: xterm.MockFitAddon }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

import { OperationProgress } from './operation-progress';

const record = (overrides: Record<string, unknown> = {}): InfrastructureOperation =>
  infrastructureOperationSchema.parse({
    id: 'op-1',
    service_id: 'vllm',
    target_id: 'local',
    action: 'install',
    state: 'running',
    progress: 'Pulling the vLLM image',
    logs: '',
    created_at: '2026-10-08T00:00:00Z',
    updated_at: '2026-10-08T00:00:00Z',
    started_at: new Date(Date.now() - 5_000).toISOString(),
    steps: [
      { id: 'inspect', label: 'Inspect host', state: 'succeeded', elapsed_seconds: 2 },
      {
        id: 'pull',
        label: 'Pull image',
        state: 'running',
        progress: { determinate: true, unit: 'bytes', current: 2 * 1024 ** 3, total: 8 * 1024 ** 3, fraction: 0.25 },
      },
      { id: 'build', label: 'Build environment', state: 'pending' },
    ],
    ...overrides,
  });

function streamOf(events: InfrastructureOperationEvent[], fail?: Error) {
  return async function* () {
    for (const event of events) yield await Promise.resolve(event);
    if (fail) throw fail;
  };
}

beforeEach(() => {
  repository.infrastructureOperationEvents.mockReset();
  xterm.MockTerminal.instances = [];
});
afterEach(cleanup);

describe('OperationProgress', () => {
  it('resumes a dropped stream from the last event id it holds', async () => {
    repository.infrastructureOperationEvents
      .mockImplementationOnce(
        streamOf(
          [
            { id: 0, type: 'operation.snapshot', operation: record() },
            { id: 3, type: 'operation.log', log: { line: 'one', stream: 'stdout' } },
          ],
          new Error('connection reset'),
        ),
      )
      .mockImplementation(
        streamOf([
          { id: 0, type: 'operation.snapshot', operation: record() },
          { id: 4, type: 'operation.log', log: { line: 'two', stream: 'stdout' } },
          {
            id: 5,
            type: 'operation.completed',
            operation: record({ id: 'op-2', state: 'succeeded' }),
          },
        ]),
      );
    render(<OperationProgress operationId="op-1" title="vLLM install" />);
    await waitFor(() => expect(repository.infrastructureOperationEvents).toHaveBeenCalledTimes(2), {
      timeout: 3000,
    });
    expect(repository.infrastructureOperationEvents.mock.calls[0]?.[1]).toBeUndefined();
    expect(repository.infrastructureOperationEvents.mock.calls[1]?.[1]).toBe(3);
    expect(await screen.findByRole('button', { name: /Live log \(2 lines\)/u })).toBeVisible();
  });
});
