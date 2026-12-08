import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sessionRows = vi.hoisted(() => vi.fn());

const repository = vi.hoisted(() => ({
  workspaces: vi.fn(),
  workspaceFiles: vi.fn(),
  searchMemory: vi.fn(),
  agents: vi.fn(),
  infrastructureTargets: vi.fn(),
  switchConnection: vi.fn(),
  setTheme: vi.fn(),
  credentialsReady: true,
}));

const artifact = {
  id: 'artifact_1',
  session_id: 'sess_current',
  workspace_id: 'ws_current',
  name: 'station-evidence.csv',
  media_type: 'text/csv',
  uri: 'artifact://artifact_1',
};

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({
    settings: { endpoint: 'http://127.0.0.1' },
    credentialsReady: repository.credentialsReady,
  }),
}));
vi.mock('@/store/live-store', () => ({
  useLiveStore: (selector: (state: unknown) => unknown) =>
    selector({ entities: { artifacts: { [artifact.id]: artifact }, sessions: {} } }),
}));
vi.mock('@/tauri/menu-actions', () => ({ useMenuAction: () => undefined }));
// Opening the palette preloads the assistant without awaiting it; the real module graph
// could still be loading when this file's environment tears down.
vi.mock('./search-assistant', () => ({ ClioSearchAssistant: () => null }));
vi.mock('@/hooks/use-known-connections', () => ({
  useKnownConnections: () => [
    {
      endpoint: 'http://remote',
      label: 'Homelab',
      location: 'Remote computer',
      availability: { label: 'Ready' },
    },
  ],
}));
vi.mock('@/hooks/use-switch-connection', () => ({
  useSwitchConnection: () => repository.switchConnection,
}));
vi.mock('@/providers/appearance-provider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: repository.setTheme }),
  useAppearancePreferences: () => ({
    conversationWidth: 'focused',
    interfaceSize: 100,
    motion: 'system',
  }),
}));

import { ClioCommandMenu } from './command-menu';
import { sessionReads } from '@/test/session-reads';

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</output>
      <output data-testid="location-state">{JSON.stringify(location.state)}</output>
    </>
  );
}

function renderMenu(
  onOpenResource = vi.fn(),
  entry = '/workspaces/ws_current/sessions/sess_current',
  canvas = true,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            element={
              <>
                <ClioCommandMenu onOpenResource={onOpenResource} />
                <LocationProbe />
              </>
            }
            path="/workspaces/:workspaceId/sessions/:sessionId"
          />
          <Route
            element={
              <>
                <ClioCommandMenu onOpenResource={canvas ? onOpenResource : undefined} />
                <LocationProbe />
              </>
            }
            path="*"
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onOpenResource;
}

beforeEach(() => {
  repository.credentialsReady = true;
  repository.agents.mockResolvedValue([
    {
      ref: 'lab/reviewer',
      id: 'reviewer',
      name: 'Station Reviewer',
      description: 'Review station measurements.',
      role: 'a science reviewer',
      kind: 'agent',
      plugins: [],
    },
  ]);
  repository.infrastructureTargets.mockResolvedValue([{ id: 'delta', label: 'Delta GPU host' }]);
  repository.switchConnection.mockResolvedValue(undefined);
  repository.workspaces.mockResolvedValue([
    {
      id: 'ws_current',
      name: 'science',
      display_name: 'Science campaign',
      path: 'D:/science',
      connection_id: 'local',
      pinned: false,
    },
    {
      id: 'ws_archive',
      name: 'archive',
      display_name: 'Evidence archive',
      path: 'D:/archive',
      connection_id: 'local',
      pinned: false,
    },
  ]);
  sessionRows.mockResolvedValue([
    {
      id: 'sess_current',
      workspace_id: 'ws_current',
      title: 'Current review',
      updated_at: new Date().toISOString(),
    },
    {
      id: 'sess_archive',
      workspace_id: 'ws_archive',
      title: 'Immutable evidence review',
      updated_at: new Date().toISOString(),
    },
  ]);
  repository.workspaceFiles.mockResolvedValue({
    entries: [{ path: 'results/stations.csv', type: 'file', internal: false, size: 1200 }],
    truncated: false,
  });
  repository.searchMemory.mockResolvedValue({
    query: 'immutable',
    include_cross_session: true,
    searched_sessions: ['sess_archive'],
    hits: [
      {
        session_id: 'sess_archive',
        session_title: 'Immutable evidence review',
        workspace_id: 'ws_archive',
        message_id: 'msg_9',
        role: 'assistant',
        created_at: '2026-08-23T12:00:00Z',
        text: 'The result is anchored to immutable evidence.',
        score: 2.1,
        match_terms: ['immutable'],
        metadata: {},
      },
    ],
    metadata: { source: 'arc' },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ClioCommandMenu workspace search', () => {
  it('excludes only .clio service storage, not every dotfile, from the `@`-picker', async () => {
    // Second review round: includeHidden: false hides EVERY dotfile/dot-directory
    // (.gitignore, .github/workflows/ci.yml included), which would make ordinary
    // project files un-@-mentionable. The `@`-picker instead requests
    // excludeServiceStorage: true, which excludes only CLIO's own .clio/.clio-*
    // service storage, independent of the Files-view-only dot-files toggle.
    renderMenu();
    await userEvent.setup().keyboard('{Control>}k{/Control}');

    await waitFor(() =>
      expect(repository.workspaceFiles).toHaveBeenCalledWith(
        'ws_current',
        expect.any(AbortSignal),
        { excludeServiceStorage: true },
      ),
    );
  });
});

// The bounded session reads, answered from this test's session list.
Object.assign(
  repository,
  sessionReads(() => sessionRows()),
);
