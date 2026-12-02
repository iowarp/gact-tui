import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { ComponentProps } from 'react';

const runtime = vi.hoisted(() => ({ desktop: true }));
const deployment = vi.hoisted(() => ({
  managedServiceCatalog: vi.fn(),
  runManagedServiceAction: vi.fn(),
  listSshProfiles: vi.fn(),
  saveSshProfile: vi.fn(),
}));
const installerInfra = vi.hoisted(() => ({ installerRequestedLlamaCpp: vi.fn() }));
const connection = vi.hoisted(() => ({
  isManagedConnection: true,
  settings: { endpoint: 'http://127.0.0.1:17800', token: 'test-token' },
}));
const repository = vi.hoisted(() => ({
  workspaces: vi.fn(),
  mcpServers: vi.fn(),
  mcpServer: vi.fn(),
  mcpServerInventory: vi.fn(async () => []),
  savedMcpServices: vi.fn(),
  tools: vi.fn(),
  infrastructureInventory: vi.fn(),
  infrastructureTargets: vi.fn(),
  createInfrastructureTarget: vi.fn(),
  updateInfrastructureTarget: vi.fn(),
  setInfrastructureTransportState: vi.fn(),
  managedServiceCatalog: vi.fn(),
  runManagedServiceAction: vi.fn(),
  infrastructureOperation: vi.fn(),
  // The live operation stream: these tests read the polled record only.
  infrastructureOperationEvents: vi.fn(async function* () {}),
}));

vi.mock('@/lib/transport/tauri-runtime', () => ({ inTauri: () => runtime.desktop }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(vi.fn()) }));
vi.mock('@/tauri/ssh-profiles', () => ({
  listSshProfiles: deployment.listSshProfiles,
  saveSshProfile: deployment.saveSshProfile,
}));
vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));
vi.mock('@/providers/connection-provider', () => ({ useConnectionSettings: () => connection }));
vi.mock('@/tauri/ssh-infrastructure-transport', () => ({
  attachInfrastructureSshTransport: vi.fn().mockResolvedValue({
    session_id: 'ssh-test',
    state: 'connected',
    reused: false,
    output: '',
  }),
  sshTransportStatus: vi.fn().mockResolvedValue({
    session_id: 'ssh-test',
    state: 'connected',
    reused: true,
    output: '',
  }),
  writeSshTransport: vi.fn(),
}));
vi.mock('@/lib/installer-infrastructure', () => installerInfra);
vi.mock('@/tauri/ssh-credentials', () => ({
  deleteSshPassword: vi.fn().mockResolvedValue(undefined),
  storeSshIdentity: vi.fn(),
  storeSshPassword: vi.fn().mockResolvedValue(undefined),
}));

import { ManagedServices } from './managed-services';
import { InfraTabActionsProvider } from './infrastructure-tab-actions';
import { TooltipProvider } from '@/components/ui/tooltip';
import { localServiceFacts, services } from '@/test-fixtures/managed-services';

function renderServices(props: ComponentProps<typeof ManagedServices> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TooltipProvider>
          <InfraTabActionsProvider value={document.body}>
            <ManagedServices {...props} />
          </InfraTabActionsProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  repository.workspaces.mockResolvedValue([]);
  repository.mcpServers.mockResolvedValue([]);
  repository.savedMcpServices.mockResolvedValue([]);
  repository.tools.mockResolvedValue([]);
  repository.infrastructureInventory.mockResolvedValue({ operations: [] });
  localStorage.clear();
  runtime.desktop = true;
  connection.isManagedConnection = true;
  deployment.managedServiceCatalog.mockResolvedValue({
    facts: localServiceFacts,
    services,
  });
  deployment.listSshProfiles.mockResolvedValue([]);
  deployment.saveSshProfile.mockImplementation(async (input) => ({
    name: input.name,
    hostname: input.hostname,
    user: input.user,
    port: input.port,
    identity_file: input.identity_file || undefined,
    jump_hosts: input.jump_hosts,
    platform: input.platform,
    managed: true,
  }));
  installerInfra.installerRequestedLlamaCpp.mockResolvedValue(false);
  deployment.runManagedServiceAction.mockResolvedValue({
    service_id: 'notebook_server',
    action: 'status',
    target: 'this computer',
    status: 'ok',
    logs: 'running',
  });
  repository.infrastructureTargets.mockResolvedValue([
    {
      id: 'local',
      label: "This CLIO's computer",
      kind: 'local',
      install_root: '',
      transport_state: 'connected',
      auto_reconnect: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ]);
  repository.createInfrastructureTarget.mockImplementation(async (input) => ({
    id: 'ssh-target',
    label: input.label,
    kind: 'ssh',
    install_root: input.install_root ?? '',
    ssh: input.ssh,
    transport_state: 'connected',
    auto_reconnect: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }));
  repository.setInfrastructureTransportState.mockResolvedValue(undefined);
  repository.managedServiceCatalog.mockImplementation(deployment.managedServiceCatalog);
  repository.runManagedServiceAction.mockImplementation(async (serviceId, input) => {
    const result = await deployment.runManagedServiceAction({ ...input, service_id: serviceId });
    return {
      id: 'op-1',
      service_id: result.service_id,
      target_id: input.target_id,
      action: result.action,
      state: 'succeeded',
      progress: 'Completed',
      logs: result.logs,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
  });
  repository.infrastructureOperation.mockResolvedValue({
    id: 'op-1',
    service_id: 'notebook_server',
    target_id: 'local',
    action: 'status',
    state: 'succeeded',
    progress: 'Completed',
    logs: 'running',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ManagedServices', () => {
  it('keeps unsaved configuration out of status and stop requests', async () => {
    deployment.managedServiceCatalog.mockResolvedValue({
      facts: { os: 'linux', arch: 'x86_64', accelerator: 'none' },
      services: services.map((row) =>
        row.id === 'notebook_server'
          ? {
              ...row,
              configuration: { port: '8089' },
              configuration_fields: [
                { id: 'port', label: 'Port', placeholder: '8089', required: false },
              ],
            }
          : row,
      ),
    });
    renderServices();
    await userEvent.click(await screen.findByRole('button', { name: 'Manage Notebook server' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Configuration' }));
    await userEvent.clear(screen.getByLabelText('Notebook server Port'));
    await userEvent.type(screen.getByLabelText('Notebook server Port'), '9999');
    await userEvent.click(screen.getByRole('tab', { name: 'Status' }));
    await userEvent.click(screen.getByRole('button', { name: 'Check status' }));
    await waitFor(() => expect(repository.runManagedServiceAction).toHaveBeenCalled());
    expect(repository.runManagedServiceAction.mock.calls.at(-1)?.[1].configuration.port).toBe(
      '8089',
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Configuration' }));
    expect(screen.getByLabelText('Notebook server Port')).toHaveValue('9999');
  });

  it('sends the service id in the path only, never as an extra action body key', async () => {
    const user = userEvent.setup();
    renderServices();
    await userEvent.click(await screen.findByRole('button', { name: 'Manage Notebook server' }));

    await user.click(await screen.findByRole('button', { name: 'Check status' }));

    await waitFor(() => expect(repository.runManagedServiceAction).toHaveBeenCalled());
    const [serviceId, body] = repository.runManagedServiceAction.mock.calls.at(-1)!;
    expect(serviceId).toBe('notebook_server');
    expect(body).not.toHaveProperty('service_id');
    expect(body).toMatchObject({ target_id: 'local', action: 'status' });
  });
});
