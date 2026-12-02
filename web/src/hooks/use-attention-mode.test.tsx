import type { AttentionResult, AttentionSessionAvailability } from '@clio/core/v3';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionActionsProvider } from '@/components/clio/selection-actions';
import { useSelectionActionRegistry } from './use-selection-action';
import { useAttentionMode } from './use-attention-mode';

const mocks = vi.hoisted(() => ({
  endpoint: 'http://attention-clio:8100',
  getAttention: vi.fn<(...args: unknown[]) => Promise<AttentionResult>>(),
  attentionAvailability: vi.fn<(...args: unknown[]) => Promise<AttentionSessionAvailability>>(),
}));

vi.mock('./use-repository', () => ({
  useRepository: () => ({
    getAttention: mocks.getAttention,
    attentionAvailability: mocks.attentionAvailability,
  }),
}));

vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: mocks.endpoint } }),
}));

let queryClient: QueryClient;
beforeEach(() => {
  mocks.endpoint = 'http://attention-clio:8100';
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.attentionAvailability.mockResolvedValue({ enabled: true, messages: { msg_1: true } });
});

afterEach(() => {
  mocks.getAttention.mockReset();
  mocks.attentionAvailability.mockReset();
});

const selection = {
  kind: 'agent-answer-text' as const,
  text: 'confirmed columns',
  sessionId: 'sess_1',
  messageId: 'msg_1',
};

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <SelectionActionsProvider>{children}</SelectionActionsProvider>
    </QueryClientProvider>
  );
}

/** The action appears once the session's availability has loaded. */
async function offered(result: {
  current: { registry: { actionsFor: (t: typeof selection) => unknown[] } };
}) {
  await waitFor(() =>
    expect(result.current.registry.actionsFor(selection).length).toBeGreaterThan(0),
  );
}

const available: AttentionResult = {
  available: true,
  message_id: 'msg_1',
  selection: { text: 'confirmed columns' },
  residual: 0.7,
  sources: [{ domain: 'tool_result', share: 0.2 }],
  flags: [],
  blocks: [],
};

describe('useAttentionMode', () => {
  it('cannot apply an old host response after switching to the same session ID on another host', async () => {
    let resolve: (value: AttentionResult) => void = () => undefined;
    mocks.getAttention.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const { result, rerender } = renderHook(
      () => {
        const attention = useAttentionMode('sess_1', 0);
        return { attention, registry: useSelectionActionRegistry() };
      },
      { wrapper },
    );
    await offered(result);
    act(() => result.current.registry.actionsFor(selection)[0]?.run(selection));
    mocks.endpoint = 'http://different-clio:8100';
    rerender();
    expect(result.current.attention.state.status).toBe('idle');
    await act(async () => {
      resolve(available);
      await Promise.resolve();
    });
    expect(result.current.attention.state.status).toBe('idle');
    await waitFor(() => expect(mocks.attentionAvailability).toHaveBeenCalledTimes(2));
    const signal = mocks.getAttention.mock.calls[0]?.[3];
    expect(signal).toBeInstanceOf(AbortSignal);
    if (!(signal instanceof AbortSignal)) throw new Error('Expected request cancellation signal');
    expect(signal.aborted).toBe(true);
  });
});
