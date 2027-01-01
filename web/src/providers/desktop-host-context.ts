import { createContext, useContext } from 'react';
import type { ClioRepository } from '@clio/core/v3';
import { createRepository, type ConnectionSettings } from '@/lib/connection';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { openExternalUrl, prepareExternalUrl } from '@/tauri/external-url';
import {
  getManagedBackend,
  retryManagedBackend,
  waitForManagedBackend,
} from '@/tauri/managed-backend';
import { receiveBrowserSignIn } from '@/tauri/oauth';
import { TauriClioTransport } from '@/lib/transport/tauri-transport';
import {
  deleteConnectionCredential,
  deleteProviderCredential,
  readConnectionCredential,
  readProviderCredential,
  storeConnectionCredential,
  storeProviderCredential,
} from '@/tauri/secure-credentials';
import { forgetUnusedSshIdentity, storeSshIdentity } from '@/tauri/ssh-credentials';
import {
  attachInfrastructureSshTransport,
  cancelSshTransport,
  closeInfrastructureSshTransport,
  closeSshConnectionTest,
  openSshConnectionTest,
  sshTransportLog,
  sshTransportStatus,
  writeSshTransport,
  type SshStateEvent,
  type SshStepEvent,
} from '@/tauri/ssh-infrastructure-transport';
import {
  deleteSshProfile,
  listAllSshProfiles,
  listSshProfiles,
  saveSshProfile,
  setSshProfileHidden,
  setSshProfileRoute,
} from '@/tauri/ssh-profiles';
import { closeEmbeddedTerminalTab } from '@/tauri/workspace-terminal';

export type UnlistenFn = () => void;

export interface DesktopHost {
  isDesktop: boolean;
  readProviderCredential: typeof readProviderCredential;
  storeProviderCredential: typeof storeProviderCredential;
  deleteProviderCredential: typeof deleteProviderCredential;
  readConnectionCredential: typeof readConnectionCredential;
  storeConnectionCredential: typeof storeConnectionCredential;
  deleteConnectionCredential: typeof deleteConnectionCredential;
  listSshProfiles: typeof listSshProfiles;
  listAllSshProfiles: typeof listAllSshProfiles;
  saveSshProfile: typeof saveSshProfile;
  setSshProfileHidden: typeof setSshProfileHidden;
  deleteSshProfile: typeof deleteSshProfile;
  setSshProfileRoute: typeof setSshProfileRoute;
  storeSshIdentity: typeof storeSshIdentity;
  forgetUnusedSshIdentity: typeof forgetUnusedSshIdentity;
  openSshConnectionTest: typeof openSshConnectionTest;
  closeSshConnectionTest: typeof closeSshConnectionTest;
  attachInfrastructureSshTransport: typeof attachInfrastructureSshTransport;
  sshTransportStatus: typeof sshTransportStatus;
  writeSshTransport: typeof writeSshTransport;
  cancelSshTransport: typeof cancelSshTransport;
  sshTransportLog: typeof sshTransportLog;
  closeInfrastructureSshTransport: typeof closeInfrastructureSshTransport;
  listenSshState: (handler: (event: SshStateEvent) => void) => Promise<UnlistenFn>;
  listenSshStep: (handler: (event: SshStepEvent) => void) => Promise<UnlistenFn>;
  getManagedBackend: typeof getManagedBackend;
  retryManagedBackend: typeof retryManagedBackend;
  waitForManagedBackend: typeof waitForManagedBackend;
  desktopDeploymentOwner: () => Promise<string>;
  checkRemoteHealth: (endpoint: string, signal: AbortSignal) => Promise<void>;
  openExternalUrl: typeof openExternalUrl;
  prepareExternalUrl: typeof prepareExternalUrl;
  receiveBrowserSignIn: typeof receiveBrowserSignIn;
  closeEmbeddedTerminalTab: typeof closeEmbeddedTerminalTab;
  createRepository: (settings: ConnectionSettings) => ClioRepository;
}

async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<UnlistenFn> {
  if (!inTauri()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(eventName, (event) => handler(event.payload));
}

export const defaultDesktopHost: DesktopHost = {
  get isDesktop() {
    return inTauri();
  },
  readProviderCredential,
  storeProviderCredential,
  deleteProviderCredential,
  readConnectionCredential,
  storeConnectionCredential,
  deleteConnectionCredential,
  listSshProfiles,
  listAllSshProfiles,
  saveSshProfile,
  setSshProfileHidden,
  deleteSshProfile,
  setSshProfileRoute,
  storeSshIdentity,
  forgetUnusedSshIdentity,
  openSshConnectionTest,
  closeSshConnectionTest,
  attachInfrastructureSshTransport,
  sshTransportStatus,
  writeSshTransport,
  cancelSshTransport,
  sshTransportLog,
  closeInfrastructureSshTransport,
  listenSshState: (handler) => listenTauriEvent<SshStateEvent>('clio:ssh-transport-state', handler),
  listenSshStep: (handler) => listenTauriEvent<SshStepEvent>('clio:ssh-transport-step', handler),
  getManagedBackend,
  retryManagedBackend,
  waitForManagedBackend,
  desktopDeploymentOwner: async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('desktop_deployment_owner');
  },
  checkRemoteHealth: async (endpoint, signal) => {
    const transport = new TauriClioTransport({ endpoint });
    await transport.request<unknown>({
      method: 'GET',
      path: '/v1/health',
      acceptStatuses: [503],
      decode: (value) => value,
      signal,
    });
  },
  openExternalUrl,
  prepareExternalUrl,
  receiveBrowserSignIn,
  closeEmbeddedTerminalTab,
  createRepository,
};

export const DesktopHostContext = createContext<DesktopHost>(defaultDesktopHost);

export function useDesktopHost(): DesktopHost {
  return useContext(DesktopHostContext);
}
