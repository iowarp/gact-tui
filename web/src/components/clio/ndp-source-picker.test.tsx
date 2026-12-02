import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SourceProvider } from '@clio/core/v3';
import { NDPSourcePicker } from './ndp-source-picker';

const fixture = vi.hoisted(() => ({
  repository: {
    searchNdp: vi.fn(),
    ndpOrganizations: vi.fn(),
    attachNdp: vi.fn(),
    ndpEndpointConnections: vi.fn(),
    beginSourceDraft: vi.fn(),
    attachSourceFolder: vi.fn(),
  },
}));
vi.mock('@/hooks/use-repository', () => ({ useRepository: () => fixture.repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'https://clio.test', token: '' } }),
}));
const provider: SourceProvider = {
  id: 'ndp',
  name: 'National Data Platform',
  logo: 'ndp',
  authentication: 'browser',
  configured: true,
  authenticated: true,
  setup_requirement: null,
  capabilities: { supported_modes: ['read_only'], unavailable_reasons: {} },
};
const dataset = {
  id: 'sea',
  name: 'ndp_coastal_observations_2026_v2',
  title: 'Sea observations',
  description: 'Measured waves',
  endpoint_id: 'ocean',
  endpoint_name: 'Océan Endpoint',
  access: null,
  resources: [
    {
      id: 'stations',
      path: 'stations.csv',
      name: 'stations.csv',
      format: 'CSV',
      size: 1024,
      revision: 'r1',
    },
  ],
};
beforeEach(() => {
  vi.resetAllMocks();
  fixture.repository.ndpEndpointConnections.mockResolvedValue({ endpoints: [] });
  fixture.repository.searchNdp.mockResolvedValue({ datasets: [dataset], warnings: [] });
  fixture.repository.ndpOrganizations.mockResolvedValue({
    organizations: [
      { id: 'earthscope_consortium', endpoint_id: 'ocean', endpoint_name: 'Océan Endpoint' },
      { id: 'weather', endpoint_id: 'climate', endpoint_name: 'Climate' },
    ],
  });
  fixture.repository.attachNdp.mockImplementation(async (_workspace, input) => ({
    id: input.dataset_id,
    label: input.dataset_id,
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function show(
  onConnected = vi.fn(),
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const view = render(
    <QueryClientProvider client={client}>
      <NDPSourcePicker
        workspaceId="workspace"
        provider={provider}
        onConnected={onConnected}
        onBack={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return { onConnected, client, ...view };
}

it('refreshes an expired backend selection once while retaining the exact chosen IDs', async () => {
  fixture.repository.attachNdp
    .mockRejectedValueOnce(new Error('Search for this NDP dataset again before attaching it'))
    .mockResolvedValue({ id: 'sea', label: 'sea' });
  const { onConnected } = show();
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: /Sea observations/ }));
  await user.click(screen.getByRole('checkbox', { name: /stations.csv/ }));
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
  expect(fixture.repository.searchNdp).toHaveBeenLastCalledWith({
    query: dataset.name,
    endpoint_id: 'ocean',
  });
  expect(fixture.repository.attachNdp).toHaveBeenCalledTimes(2);
  expect(fixture.repository.attachNdp.mock.calls[1]).toEqual(
    fixture.repository.attachNdp.mock.calls[0],
  );
});
