import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const profiles = vi.hoisted(() => ({
  listSshProfiles: vi.fn(),
  listAllSshProfiles: vi.fn(),
  saveSshProfile: vi.fn(),
  deleteSshProfile: vi.fn(),
  setSshProfileHidden: vi.fn(),
  setSshProfileRoute: vi.fn(),
}));
const credentials = vi.hoisted(() => ({ storeSshIdentity: vi.fn() }));
const transport = vi.hoisted(() => ({
  openSshConnectionTest: vi.fn(),
  closeSshConnectionTest: vi.fn(),
  sshTransportStatus: vi.fn(),
}));

vi.mock('@/tauri/ssh-profiles', () => profiles);
vi.mock('@/tauri/ssh-credentials', () => credentials);
vi.mock('@/tauri/ssh-infrastructure-transport', () => transport);

import { SshHostsManagerDialog } from './ssh-hosts-manager-dialog';

function renderManager(open = true) {
  const onOpenChange = vi.fn();
  const onRemoved = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    onOpenChange,
    onRemoved,
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <SshHostsManagerDialog onOpenChange={onOpenChange} onRemoved={onRemoved} open={open} />
      </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  profiles.deleteSshProfile.mockReset().mockResolvedValue(undefined);
  profiles.listAllSshProfiles.mockResolvedValue([
    { name: 'ares', label: 'Ares', hostname: 'ares.example.edu', managed: true, hidden: false },
    {
      name: 'gateway',
      label: 'gateway',
      hostname: 'gw.example.edu',
      managed: false,
      hidden: true,
    },
  ]);
  profiles.setSshProfileHidden.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SshHostsManagerDialog', () => {
  it('confirms imported-host removal and prevents duplicate submits while pending', async () => {
    let finish!: () => void;
    profiles.deleteSshProfile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const { onRemoved } = renderManager();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Remove gateway' }));
    await user.click(screen.getByRole('button', { name: 'Remove host' }));
    expect(screen.getByRole('button', { name: 'Removing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Keep host' })).toBeDisabled();
    expect(profiles.deleteSshProfile).toHaveBeenCalledOnce();
    expect(profiles.deleteSshProfile).toHaveBeenCalledWith('gateway');
    await act(async () => finish());
    expect(onRemoved).toHaveBeenCalledWith('gateway');
  });

  it('persists rapid Hide/Show changes in order and ignores an obsolete failure', async () => {
    let rejectFirst!: (error: Error) => void;
    profiles.setSshProfileHidden
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockResolvedValue(undefined);
    renderManager();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Hide Ares' }));
    await user.click(screen.getByRole('button', { name: 'Show Ares' }));
    expect(profiles.setSshProfileHidden).toHaveBeenCalledOnce();
    await act(async () => rejectFirst(new Error('obsolete hide error')));
    await waitFor(() => expect(profiles.setSshProfileHidden).toHaveBeenCalledTimes(2));
    expect(profiles.setSshProfileHidden.mock.calls).toEqual([
      ['ares', true],
      ['ares', false],
    ]);
    expect(screen.getByRole('button', { name: 'Hide Ares' })).toBeVisible();
    expect(screen.queryByText('obsolete hide error')).toBeNull();
  });

  it('does not resurrect a removed host when another hide operation fails', async () => {
    let rejectHide!: (error: Error) => void;
    profiles.setSshProfileHidden.mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectHide = reject;
        }),
    );
    const { queryClient } = renderManager();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Hide Ares' }));
    await user.click(screen.getByRole('button', { name: 'Remove gateway' }));
    profiles.listAllSshProfiles.mockResolvedValue([
      { name: 'ares', label: 'Ares', managed: true, hidden: true },
    ]);
    await user.click(screen.getByRole('button', { name: 'Remove host' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await act(async () => rejectHide(new Error('Could not save visibility')));
    expect(await screen.findByRole('button', { name: 'Hide Ares' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Remove gateway' })).toBeNull();
    expect(queryClient.getQueryData(['managed-service-ssh-profiles', 'all'])).toEqual([
      expect.objectContaining({ name: 'ares', hidden: false }),
    ]);
  });
});
