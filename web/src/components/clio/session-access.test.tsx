import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sessionRows = vi.hoisted(() => vi.fn());

const repository = vi.hoisted(() => ({
  coordinationGrants: vi.fn(),
  workspaces: vi.fn(),
  grantSessionAccess: vi.fn(),
  revokeSessionAccess: vi.fn(),
}));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'http://owned-service' } }),
}));

import { SessionAccess } from './session-access';
import { sessionReads } from '@/test/session-reads';

let queryClient: QueryClient;

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(
    repository,
    sessionReads(() => sessionRows()),
  );
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  repository.coordinationGrants.mockResolvedValue([]);
  repository.workspaces.mockResolvedValue([
    { id: 'workspace', name: 'Research', display_name: 'Research' },
  ]);
  sessionRows.mockResolvedValue([
    { id: 'owner', workspace_id: 'workspace', title: 'Owning conversation' },
    { id: 'peer', workspace_id: 'workspace', title: 'Peer analysis' },
  ]);
  repository.grantSessionAccess.mockResolvedValue({ id: 'grant' });
  repository.revokeSessionAccess.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

function showAccess() {
  render(
    <QueryClientProvider client={queryClient}>
      <SessionAccess sessionId="owner" />
    </QueryClientProvider>,
  );
}

async function selectPeer() {
  await userEvent.click(screen.getByRole('button', { name: 'Access to other sessions' }));
  const select = await screen.findByRole('combobox', { name: 'Allow access to' });
  await screen.findByRole('option', { name: 'Peer analysis — Research' });
  await userEvent.selectOptions(select, 'peer');
  return select;
}

it('grants read access without silently adding observe, messaging, control or descendants', async () => {
  showAccess();
  await selectPeer();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Observe progress and wait' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Send messages' }));
  await userEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  await waitFor(() => expect(repository.grantSessionAccess).toHaveBeenCalledTimes(1));
  expect(repository.grantSessionAccess).toHaveBeenCalledWith('owner', 'peer', ['read'], false);
  await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue(''));
});

it('requires an explicit control choice and explains descendant cancellation', async () => {
  showAccess();
  await selectPeer();
  expect(
    screen.queryByText('Control includes cancelling that agent’s descendant work.'),
  ).toBeNull();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Pause, restart and cancel' }));
  expect(
    screen.getByText('Control includes cancelling that agent’s descendant work.'),
  ).toBeVisible();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Include delegated children' }));
  await userEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  await waitFor(() =>
    expect(repository.grantSessionAccess).toHaveBeenCalledWith(
      'owner',
      'peer',
      ['read', 'observe', 'message', 'control'],
      true,
    ),
  );
});

it('revokes the exact displayed grant and refreshes its human-controlled projection', async () => {
  repository.coordinationGrants
    .mockResolvedValueOnce([
      {
        id: 'active-grant',
        target_session: 'peer',
        rights: ['observe'],
        target_scope: 'session',
        revoked_at: null,
      },
      {
        id: 'old-grant',
        target_session: 'peer',
        rights: ['control'],
        target_scope: 'tree',
        revoked_at: '2026-10-15T00:00:00Z',
      },
    ])
    .mockResolvedValue([]);
  showAccess();
  await userEvent.click(screen.getByRole('button', { name: 'Access to other sessions' }));
  const list = await screen.findByRole('list', { name: 'Current session access' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  expect(within(list).getByText('Observe')).toBeVisible();
  expect(within(list).queryByText('Control')).toBeNull();
  await userEvent.click(within(list).getByRole('button', { name: 'Revoke' }));
  await waitFor(() =>
    expect(repository.revokeSessionAccess).toHaveBeenCalledWith('owner', 'active-grant'),
  );
  await waitFor(() =>
    expect(screen.queryByRole('list', { name: 'Current session access' })).toBeNull(),
  );
});
