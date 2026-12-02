import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithTooltips } from '@/test/render-with-tooltips';
const fixture = vi.hoisted(() => ({
  repository: {
    infrastructureTargets: vi.fn(),
    inspectSourceSsh: vi.fn(),
    createInfrastructureTarget: vi.fn(),
    updateInfrastructureTarget: vi.fn(),
  },
  nativeTest: vi.fn(),
  nativeSave: vi.fn(),
}));
vi.mock('@/lib/transport/tauri-runtime', () => ({ inTauri: () => false }));
vi.mock('@/hooks/use-repository', () => ({ useRepository: () => fixture.repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'http://clio.test' } }),
}));
vi.mock('@/tauri/ssh-infrastructure-transport', () => ({
  openSshConnectionTest: fixture.nativeTest,
}));
vi.mock('@/tauri/ssh-profiles', () => ({ saveSshProfile: fixture.nativeSave }));
import { SourceSshTarget } from './source-ssh-target';
const target = {
  id: 'my-storage',
  label: 'My storage',
  kind: 'ssh',
  ssh: { host: 'storage.example.edu', user: 'alice', port: 22 },
};
beforeEach(() => {
  vi.resetAllMocks();
  fixture.repository.infrastructureTargets.mockResolvedValue([]);
  fixture.repository.inspectSourceSsh.mockResolvedValue({
    path: '/data',
    parent: '/',
    entries: [],
    truncated: false,
  });
  fixture.repository.createInfrastructureTarget.mockResolvedValue(target);
  fixture.nativeTest.mockRejectedValue(new Error('Interactive SSH testing requires CLIO Desktop'));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
async function editor() {
  const onChange = vi.fn();
  renderWithTooltips(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SourceSshTarget hostLabel="connected-server" onChange={onChange} />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Add connection' }));
  await user.type(screen.getByLabelText('Address'), 'storage.example.edu');
  await user.type(screen.getByLabelText('Username'), 'alice');
  return { user, onChange };
}
it('keeps failed credentials out of host records and leaves the editor available to retry', async () => {
  const { user, onChange } = await editor();
  fixture.repository.inspectSourceSsh.mockRejectedValue(new Error('SSH sign-in failed'));
  await user.click(screen.getByRole('radio', { name: 'Password' }));
  await user.type(screen.getByLabelText('SSH password'), 'wrong-password');
  await user.click(screen.getByRole('button', { name: 'Save host' }));
  expect(await screen.findByText('SSH sign-in failed')).toBeVisible();
  expect(fixture.repository.createInfrastructureTarget).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalledWith(target, expect.anything(), expect.anything());
});

it('does not restore a pending key selection after switching to password', async () => {
  const read = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(() => undefined);
  const { user } = await editor();
  await user.upload(screen.getByLabelText('SSH private key file'), new File(['key'], 'old-key'));
  const pending = read.mock.contexts[0] as FileReader;
  await user.click(screen.getByRole('radio', { name: 'Password' }));
  await user.type(screen.getByLabelText('SSH password'), 'current-password');
  act(() => {
    Object.defineProperty(pending, 'result', { value: 'stale-private-key' });
    pending.dispatchEvent(new ProgressEvent('load'));
  });
  expect(screen.getByRole('radio', { name: 'Password' })).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Test connection' }));
  expect(await screen.findByText('Connection succeeded')).toBeVisible();
  expect(fixture.repository.inspectSourceSsh).toHaveBeenLastCalledWith(
    expect.objectContaining({ credentials: { password: 'current-password' } }),
  );
});
