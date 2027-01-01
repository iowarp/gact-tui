import type { ClioRepository } from '@clio/core/v3';
import type { DesktopHost } from '@/providers/desktop-host-context';
import type { SshProfile } from '@/tauri/ssh-profiles';
import { PRACTICE_ENDPOINT } from './practice-repository';

export interface PracticeDesktopHostOptions {
  isDesktop?: boolean;
  repository: ClioRepository;
  initialProfiles?: readonly SshProfile[];
  overrides?: Partial<DesktopHost>;
}

/**
 * Fully isolated in-memory `DesktopHost` for CLIO School stages.
 * Never calls Tauri `invoke`, never touches OS keychains, `~/.ssh/config`,
 * external browsers, or real repositories.
 */
export function createPracticeDesktopHost({
  isDesktop = false,
  repository,
  initialProfiles = [],
  overrides = {},
}: PracticeDesktopHostOptions): DesktopHost {
  const providerCreds = new Map<string, string>();
  const connectionCreds = new Map<string, string>();
  let profiles: SshProfile[] = [...initialProfiles];

  const keyFor = (providerId: string, apiBase: string) => `${providerId}\u0000${apiBase}`;

  const base: DesktopHost = {
    isDesktop,
    readProviderCredential: async (providerId, apiBase) =>
      providerCreds.get(keyFor(providerId, apiBase)),
    storeProviderCredential: async (providerId, apiBase, secret) => {
      providerCreds.set(keyFor(providerId, apiBase), secret);
    },
    deleteProviderCredential: async (providerId, apiBase) => {
      providerCreds.delete(keyFor(providerId, apiBase));
    },
    readConnectionCredential: async (endpoint) => connectionCreds.get(endpoint),
    storeConnectionCredential: async (endpoint, secret) => {
      connectionCreds.set(endpoint, secret);
    },
    deleteConnectionCredential: async (endpoint) => {
      connectionCreds.delete(endpoint);
    },
    listSshProfiles: async () => profiles.filter((p) => !p.hidden),
    listAllSshProfiles: async () => [...profiles],
    saveSshProfile: async (request) => {
      const saved: SshProfile = {
        name: request.name,
        label: request.label,
        hostname: request.hostname,
        user: request.user,
        port: request.port,
        identity_file: request.identity_file,
        jump_hosts: [...request.jump_hosts],
        platform: request.platform,
        install_root: request.install_root,
        managed: true,
      };
      profiles = [...profiles.filter((p) => p.name !== saved.name), saved];
      return saved;
    },
    setSshProfileHidden: async (name, hidden) => {
      profiles = profiles.map((p) => (p.name === name ? { ...p, hidden } : p));
    },
    deleteSshProfile: async (name) => {
      profiles = profiles.filter((p) => p.name !== name);
    },
    setSshProfileRoute: async (name, jumpHosts) => {
      let updated: SshProfile | undefined;
      profiles = profiles.map((p) => {
        if (p.name !== name) return p;
        updated = { ...p, jump_hosts: [...jumpHosts] };
        return updated;
      });
      if (!updated) throw new Error(`Practice SSH profile not found: ${name}`);
      return updated;
    },
    storeSshIdentity: async (credentialId) => `/practice/keys/${credentialId}`,
    forgetUnusedSshIdentity: async () => {},
    openSshConnectionTest: async () => ({
      targetId: 'practice-test',
      status: {
        session_id: 'practice-ssh-test',
        state: 'connected',
        reused: false,
        output: /* i18n-ignore: scripted SSH transport log */ 'Connected to practice host.\n',
      },
    }),
    closeSshConnectionTest: async () => {},
    attachInfrastructureSshTransport: async () => ({
      session_id: 'practice-ssh-session',
      state: 'connected',
      reused: false,
      output: /* i18n-ignore: scripted SSH transport log */ 'Connected to practice host.\n',
    }),
    sshTransportStatus: async (sessionId) => ({
      session_id: sessionId,
      state: 'connected',
      reused: true,
      output: '',
    }),
    writeSshTransport: async () => {},
    cancelSshTransport: async () => {},
    sshTransportLog: async () =>
      /* i18n-ignore: scripted SSH transport log */ 'Practice SSH session log.\n',
    closeInfrastructureSshTransport: async () => {},
    listenSshState: async () => () => {},
    listenSshStep: async () => () => {},
    getManagedBackend: async () => ({
      url: PRACTICE_ENDPOINT,
      bearer_token: 'practice-token',
      status: { kind: 'ready' },
    }),
    retryManagedBackend: async () => {},
    waitForManagedBackend: async () => ({
      url: PRACTICE_ENDPOINT,
      bearer_token: 'practice-token',
      status: { kind: 'ready' },
    }),
    desktopDeploymentOwner: async () => 'practice-desktop',
    checkRemoteHealth: async () => {},
    openExternalUrl: async () => {},
    prepareExternalUrl: () => ({
      open: async () => {},
      cancel: () => {},
    }),
    receiveBrowserSignIn: async () => {
      throw new Error('Practice browser sign-in is handled in memory.');
    },
    closeEmbeddedTerminalTab: async () => {},
    createRepository: () => repository,
    ...overrides,
  };

  return base;
}
