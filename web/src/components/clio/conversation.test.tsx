import { type ClioRepository, type Message as DomainMessage } from '@clio/core/v3';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationDisplayProvider } from '@/providers/conversation-display-provider';
import { TranscriptTestAppearance as AppearanceProvider } from '@/test/transcript-test-appearance';
import { ClioConversation } from './conversation';
import { resetMcpAppLiveSet } from './mcp-app-live-set';

// MCP app lifecycle across conversation renders.
const virtualizerMocks = vi.hoisted(() => ({ scrollToIndex: vi.fn() }));

vi.mock('@tanstack/react-virtual', () => ({
  defaultRangeExtractor: () => [],
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 180,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        end: (index + 1) * 180,
        index,
        key: index,
        size: 180,
        start: index * 180,
      })),
    measureElement: () => undefined,
    measure: () => undefined,
    scrollToIndex: virtualizerMocks.scrollToIndex,
  }),
}));

Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
  configurable: true,
  value: vi.fn(),
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  virtualizerMocks.scrollToIndex.mockClear();
  window.history.replaceState(null, '', window.location.pathname);
});

describe('ClioConversation MCP apps', () => {
  it('closes only an app superseded inside the session, not the active app on navigation', async () => {
    resetMcpAppLiveSet();
    const closeMcpApp = vi.fn(async () => undefined);
    const repository = {
      closeMcpApp,
      mcpAppDescriptor: vi.fn(() => new Promise(() => undefined)),
      mcpAppLive: vi.fn(() => new Promise(() => undefined)),
    } as unknown as ClioRepository;
    const appMessage = (id: string, appInstanceId: string, createdAt: string): DomainMessage => ({
      id,
      session_id: 'session_1',
      role: 'assistant',
      created_at: createdAt,
      blocks: [
        {
          id: `${id}_part`,
          type: 'mcp_app',
          app_instance_id: appInstanceId,
          data_ref: `${appInstanceId}_data`,
          mime_type: 'text/html;profile=mcp-app',
          resource_uri: 'ui://fixture/panel',
          source_server: 'fixture',
          tool_name: 'fixture_open',
        },
      ],
    });
    const first = appMessage('message_app_1', 'app_1', '2026-09-14T12:00:00Z');
    const second = appMessage('message_app_2', 'app_2', '2026-09-14T12:01:00Z');
    const queryClient = new QueryClient();
    const scene = (messages: DomainMessage[]) => (
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider>
          <ConversationDisplayProvider>
            <ClioConversation
              artifacts={{}}
              mcpAppRepository={repository}
              messages={messages}
              subagents={{}}
              surfaces={{}}
              tasks={{}}
              tools={{}}
            />
          </ConversationDisplayProvider>
        </AppearanceProvider>
      </QueryClientProvider>
    );
    const view = render(scene([first]));

    view.rerender(scene([first, second]));

    await waitFor(() =>
      expect(closeMcpApp).toHaveBeenCalledWith({
        appInstanceId: 'app_1',
        dataRef: 'app_1_data',
        sessionId: 'session_1',
      }),
    );
    view.unmount();
    expect(closeMcpApp).not.toHaveBeenCalledWith(
      expect.objectContaining({ appInstanceId: 'app_2' }),
    );
  });
});
