import type { A2UISurface, PendingInteraction } from '@clio/core/v3';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLIO_A2UI_CATALOG_ID,
  CLIO_WORKSPACE_CATALOG_ROW,
} from '@/test-fixtures/a2ui/v0_9_1/fixtures';
import { A2uiSessionRegistryOwner } from '@/test-fixtures/a2ui/v0_9_1/test-harness';
import { ClioPendingInteractions } from './pending-interactions';

type PendingInteractionsProps = ComponentProps<typeof ClioPendingInteractions>;

// Split out of pending-interactions.test.tsx by behavior (CLIO-owned
// TypeScript file-size ratchet, scripts/check_frontend_file_size.mjs): every
// case here exercises the `a2ui` pending-interaction kind specifically.

const repository = vi.hoisted(() => ({
  a2uiAction: vi.fn().mockResolvedValue({ status: 'accepted' }),
  a2uiCatalogs: vi.fn(),
  a2uiCapabilities: vi.fn(),
}));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));

beforeEach(() => {
  repository.a2uiCatalogs.mockResolvedValue({ rows: [CLIO_WORKSPACE_CATALOG_ROW], rejected: [] });
  repository.a2uiCapabilities.mockResolvedValue({
    agent: { 'v0.9': { supportedCatalogIds: [CLIO_WORKSPACE_CATALOG_ROW.catalogId] } },
    client: null,
    selection: null,
  });
});

afterEach(() => {
  cleanup();
  repository.a2uiAction.mockClear();
  repository.a2uiCatalogs.mockClear();
  repository.a2uiCapabilities.mockClear();
});

function pending(
  kind: PendingInteraction['kind'],
  overrides: Partial<PendingInteraction> = {},
): PendingInteraction {
  return {
    id: `${kind}:interaction_1`,
    kind,
    owner_session_id: 'sess_child',
    attended_session_id: 'sess_root',
    status: 'pending',
    title: 'Response requested',
    source: { protocol: kind === 'mcp_task_input' ? 'mcp' : 'native' },
    created_at: '2026-09-02T00:00:00Z',
    // These regression cases explicitly exercise retained inline presentation.
    ...(kind === 'a2ui' ? { payload: { metadata: { a2ui_presentation: 'inline' } } } : {}),
    ...overrides,
  };
}

function actionSurface(): A2UISurface {
  return {
    id: 'surface_1',
    session_id: 'sess_child',
    run_id: 'run_1',
    message_id: 'message_1',
    part_id: 'part_1',
    catalog_id: CLIO_A2UI_CATALOG_ID,
    protocol_version: '0.9.1',
    revision: 1,
    state: 'ready',
    messages: [
      {
        version: 'v0.9.1',
        createSurface: { surfaceId: 'surface_1', catalogId: CLIO_A2UI_CATALOG_ID },
      },
      {
        version: 'v0.9.1',
        updateComponents: {
          surfaceId: 'surface_1',
          components: [
            { id: 'root', component: 'Column', children: ['label', 'action'] },
            { id: 'label', component: 'Text', text: 'Submit selection' },
            {
              id: 'action',
              component: 'Button',
              child: 'label',
              action: { event: { name: 'form.submit', context: { selection: 'bounded' } } },
            },
          ],
        },
      },
    ],
  };
}

function renderPending(
  interactions: PendingInteraction[],
  options: {
    actionLifecycles?: Record<string, import('@clio/core/v3').A2UIActionLifecycle>;
    disabled?: boolean;
    error?: Error;
    onRefetchSurfaces?: ReturnType<
      typeof vi.fn<NonNullable<PendingInteractionsProps['onRefetchSurfaces']>>
    >;
    onResponse?: ReturnType<typeof vi.fn<PendingInteractionsProps['onResponse']>>;
    ownerLabels?: Record<string, string>;
    surfaces?: Record<string, A2UISurface>;
    viewedSessionId?: string;
  } = {},
) {
  const onResponse = options.onResponse ?? vi.fn(async () => undefined);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const sessionIds = [
    ...new Set(Object.values(options.surfaces ?? {}).map((surface) => surface.session_id)),
  ];
  const tree = (
    <ClioPendingInteractions
      actionLifecycles={options.actionLifecycles}
      disabled={options.disabled}
      error={options.error}
      interactions={interactions}
      onRefetchSurfaces={options.onRefetchSurfaces}
      onResponse={onResponse}
      ownerLabels={options.ownerLabels ?? { sess_child: 'Evidence specialist' }}
      surfaces={options.surfaces}
      viewedSessionId={options.viewedSessionId ?? 'sess_root'}
    />
  );
  render(
    <QueryClientProvider client={client}>
      {sessionIds.reduceRight(
        (children, sessionId) => (
          <A2uiSessionRegistryOwner sessionId={sessionId}>{children}</A2uiSessionRegistryOwner>
        ),
        tree,
      )}
    </QueryClientProvider>,
  );
  return onResponse;
}

describe('ClioPendingInteractions explicitly inline A2UI kind', () => {
  it('routes a child A2UI action through the normalized interaction response', async () => {
    const user = userEvent.setup();
    const surface = actionSurface();
    const interaction = pending('a2ui', {
      id: 'a2ui:sess_child:surface_1',
      source: { protocol: 'native', surface_id: 'surface_1' },
      actions: ['form.submit'],
    });
    const onResponse = renderPending([interaction], {
      surfaces: { surface_1: surface },
    });

    await user.click(await screen.findByRole('button', { name: 'Submit selection' }));

    expect(onResponse).toHaveBeenCalledWith(interaction, {
      // The message identity being answered, for the server's own correlation
      // — dropped entirely on this path before repository.a2uiAction gained it.
      correlation: { run_id: 'run_1', message_id: 'message_1', part_id: 'part_1' },
      message: {
        version: 'v0.9.1',
        action: expect.objectContaining({
          name: 'form.submit',
          surfaceId: 'surface_1',
          context: { selection: 'bounded' },
        }),
      },
    });
    expect(repository.a2uiAction).not.toHaveBeenCalled();
  });

  it("falls back to the interaction's invocation_id when the surface has no part_id", async () => {
    const user = userEvent.setup();
    const surface: A2UISurface = { ...actionSurface(), part_id: undefined };
    const interaction = pending('a2ui', {
      id: 'a2ui:sess_child:surface_1',
      source: { protocol: 'native', surface_id: 'surface_1', invocation_id: 'invocation_1' },
      actions: ['form.submit'],
    });
    const onResponse = renderPending([interaction], { surfaces: { surface_1: surface } });

    await user.click(await screen.findByRole('button', { name: 'Submit selection' }));

    expect(onResponse).toHaveBeenCalledWith(
      interaction,
      expect.objectContaining({
        correlation: { run_id: 'run_1', message_id: 'message_1', part_id: 'invocation_1' },
      }),
    );
  });

  it('rejects a surface addressed to a different session instead of reading it as loading', () => {
    const foreignSurface: A2UISurface = { ...actionSurface(), session_id: 'sess_other' };
    const interaction = pending('a2ui', {
      id: 'a2ui:sess_child:surface_1',
      source: { protocol: 'native', surface_id: 'surface_1' },
      actions: [],
    });
    renderPending([interaction], { surfaces: { surface_1: foreignSurface } });

    expect(
      screen.getByText(/surface was rejected: it was addressed to a different session\./u),
    ).toBeVisible();
    expect(screen.queryByText(/surface is loading\./u)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit selection' })).not.toBeInTheDocument();
  });
});
