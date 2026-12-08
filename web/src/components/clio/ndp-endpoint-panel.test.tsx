import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NDPEndpointPanel } from './ndp-endpoint-panel';

const fixture = vi.hoisted(() => ({
  repository: {
    ndpEndpointConnections: vi.fn(),
    connectNdpEndpoint: vi.fn(),
    requestNdpEndpoint: vi.fn(),
    ndpEndpointCaptures: vi.fn(),
    disconnectNdpEndpoint: vi.fn(),
    updateNdpEndpoint: vi.fn(),
    infrastructureTargets: vi.fn(),
    connectedSshProfiles: vi.fn(),
    createInfrastructureTarget: vi.fn(),
  },
}));
vi.mock('@/hooks/use-repository', () => ({ useRepository: () => fixture.repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'https://clio.test', token: '' } }),
}));
const endpoint = {
  id: 'ep',
  name: 'Ares',
  url: 'http://127.0.0.1:8002',
  ssh_profile: 'ares',
  authentication: 'none',
  workspace_id: 'ws',
  observed_at: '2026-10-18',
  api_title: 'NDP',
  operations: [
    {
      id: 'GET /stations',
      path: '/stations',
      method: 'GET',
      summary: 'Find stations',
      description: 'Station metadata',
      parameters: [
        { name: 'limit', in: 'query', schema: { anyOf: [{ type: 'integer' }, { type: 'null' }] } },
      ],
      body_schema: null,
      body_required: false,
      read_only: true,
    },
    {
      id: 'POST /sessions',
      path: '/sessions',
      method: 'POST',
      summary: 'Start stream',
      description: 'Create a producer',
      parameters: [],
      body_schema: { type: 'object' },
      body_required: true,
      read_only: false,
    },
  ],
};
beforeEach(() => {
  vi.resetAllMocks();
  fixture.repository.infrastructureTargets.mockResolvedValue([]);
  fixture.repository.connectedSshProfiles.mockResolvedValue({ profiles: ['ares'] });
  fixture.repository.ndpEndpointConnections.mockResolvedValue({ endpoints: [endpoint] });
  fixture.repository.connectNdpEndpoint.mockResolvedValue(endpoint);
  fixture.repository.ndpEndpointCaptures.mockResolvedValue({ captures: [] });
  fixture.repository.updateNdpEndpoint.mockImplementation(async (_workspace, _id, update) => ({
    ...endpoint,
    ...update,
  }));
  fixture.repository.disconnectNdpEndpoint.mockResolvedValue({ disconnected: true });
  fixture.repository.requestNdpEndpoint.mockResolvedValue({
    id: 'sample',
    resource_id: 'res_capture',
    status_code: 200,
    bytes_received: 15,
    events: 0,
    stop_reason: 'completed',
    sha256: '1234567890abc',
    preview: 'station,east\nA,1',
    workspace_path: '/workspace/inputs/stations.txt',
    source_artifact_id: 'artifact_capture',
  });
});
afterEach(cleanup);
function show() {
  return render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TooltipProvider>
          <NDPEndpointPanel workspaceId="ws" signedIn onBack={vi.fn()} />
        </TooltipProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
it('requires review before sending a remote state-changing request', async () => {
  show();
  fireEvent.click(await screen.findByText('Advanced API tools'));
  fireEvent.click(await screen.findByRole('button', { name: /Start stream/ }));
  fireEvent.change(screen.getByLabelText('Request JSON'), {
    target: { value: '{"sncl_codes":["ANMO"]}' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Review action' }));
  expect(fixture.repository.requestNdpEndpoint).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('POST /sessions on Ares');
  fireEvent.click(screen.getByRole('button', { name: 'Confirm operation' }));
  await waitFor(() => expect(fixture.repository.requestNdpEndpoint).toHaveBeenCalledTimes(1));
});
it('retains the saved shared host route when selecting a compute connection', async () => {
  const user = userEvent.setup();
  fixture.repository.ndpEndpointConnections.mockResolvedValue({ endpoints: [] });
  fixture.repository.infrastructureTargets.mockResolvedValue([
    {
      id: 'compute',
      kind: 'ssh',
      label: 'Compute node',
      ssh: { host: 'compute.example', jump_hosts: ['ares'], port: 2222 },
    },
  ]);
  show();
  await user.click(await screen.findByRole('button', { name: 'SSH' }));
  await user.type(screen.getByLabelText('Name'), 'Lab');
  await user.click(screen.getByRole('combobox', { name: 'Saved SSH host' }));
  await user.click(await screen.findByRole('option', { name: 'Compute node' }));
  await user.type(screen.getByLabelText('Remote API URL'), 'http://127.0.0.1:8002');
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  await waitFor(() =>
    expect(fixture.repository.connectNdpEndpoint).toHaveBeenCalledWith(
      'ws',
      expect.objectContaining({
        ssh_route: expect.objectContaining({
          host: 'compute.example',
          port: 2222,
          jump_hosts: ['ares'],
        }),
      }),
    ),
  );
});

it('saves endpoint edits without replacing the saved identity', async () => {
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Endpoint actions' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Edit endpoint' }));
  expect(screen.getByLabelText('Name')).toHaveValue('Ares');
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Research endpoint' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save endpoint' }));
  await waitFor(() =>
    expect(fixture.repository.updateNdpEndpoint).toHaveBeenCalledWith('ws', 'ep', {
      name: 'Research endpoint',
      url: endpoint.url,
      ssh_profile: 'ares',
      ssh_route: null,
      authentication: 'none',
    }),
  );
  expect(
    await screen.findByRole('option', { name: 'Research endpoint (SSH ares)' }),
  ).toBeInTheDocument();
});
