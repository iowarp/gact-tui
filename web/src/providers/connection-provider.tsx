import { brand } from '@brand';
import { useQueryClient } from '@tanstack/react-query';
import { RemoteAgentConflict } from '@/components/clio/remote-agent-conflict';
import { NewClioInstance } from '@/components/clio/managed-service-target-utils';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import {
  configuredDevEndpoint,
  ConnectionPersistenceError,
  ConnectionUserFacingError,
  defaultEndpoint,
  InfrastructureTargetGoneError,
  normalizeEndpoint,
  servedEndpoint,
  warnIncompleteSignInCleanup,
  type ConnectionSettings,
  type SavedConnection,
  type SavedSshRoute,
} from '@/lib/connection';
import {
  connectionIdentityKey,
  connectionScope,
  isManagedLocalConnection,
} from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import {
  claimClioAgent,
  sshTargetDefinition,
  targetMatchesHost,
  waitForConflictAnswer,
  type ConflictAnswer,
  type FoundConflict,
} from '@/components/clio/managed-service-target-utils';
import { openedSignedIn } from '@/lib/access-key';
import { readAccessKey } from '@/lib/transport/access-key-store';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { vocab } from '@/lib/brand-vocabulary';
import {
  deleteConnectionCredential,
  readConnectionCredential,
  storeConnectionCredential,
} from '@/tauri/secure-credentials';
import {
  retryManagedBackend,
  waitForManagedBackend,
  type ManagedBackendStatus,
} from '@/tauri/managed-backend';
import type { RuntimeInstallProgress } from '@/lib/runtime-install-progress';
import { finishInstallerInfrastructure } from '@/lib/installer-infrastructure';
import {
  attachInfrastructureSshTransport,
  closeInfrastructureSshTransport,
  recoverInfrastructureSshTransports,
  sshTransportStatus,
  type SshTransportStatus,
} from '@/tauri/ssh-infrastructure-transport';
import { createRepository } from '@/lib/connection';
import { SshAuthentication } from '@/components/clio/managed-service-target';
import { Button } from '@clio/view-kit/react/button';
import { Spinner } from '@clio/view-kit/react/spinner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { listen } from '@tauri-apps/api/event';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

const RECENT_CONNECTIONS_KEY = 'clio.recent-connections';
/** The name the user gave the desktop-managed local service (never in `recents`). */
const MANAGED_LABEL_KEY = 'clio.managed-connection-label';

function readManagedLabel(): string | undefined {
  try {
    return localStorage.getItem(MANAGED_LABEL_KEY)?.trim() || undefined;
  } catch {
    return undefined;
  }
}
/**
 * Endpoints kept in the remembered-connections list. Unit: connections.
 * Bounds both the stored value and what is read back, so an oversized or
 * hand-edited localStorage entry cannot grow the picker without limit.
 */
const RECENT_CONNECTIONS_LIMIT = 5;

function parseSavedRoute(value: unknown): SavedSshRoute | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.host !== 'string' || typeof item.label !== 'string') return undefined;
  const platform = item.platform;
  return {
    label: item.label,
    remotePort: typeof item.remotePort === 'number' ? item.remotePort : undefined,
    keepRunning: item.keepRunning === true,
    installRoot: typeof item.installRoot === 'string' ? item.installRoot : '',
    profile: typeof item.profile === 'string' ? item.profile : '',
    host: item.host,
    user: typeof item.user === 'string' ? item.user : '',
    port: typeof item.port === 'number' ? item.port : 22,
    jumpHosts: Array.isArray(item.jumpHosts)
      ? item.jumpHosts.filter((v) => typeof v === 'string')
      : [],
    identityFile: typeof item.identityFile === 'string' ? item.identityFile : '',
    platform: platform === 'linux' || platform === 'windows' ? platform : 'auto',
  };
}

function parseInfrastructure(value: unknown): ConnectionSettings['infrastructure'] {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.targetId !== 'string' || item.serviceId !== 'clio_agent') return undefined;
  const route = parseSavedRoute(item.route);
  return { targetId: item.targetId, serviceId: 'clio_agent', ...(route ? { route } : {}) };
}

export type RenameConnectionResult = { ok: true } | { ok: false; error: string };

export type ForgetConnectionTarget = Pick<SavedConnection, 'endpoint' | 'infrastructure'> & {
  source?: string;
};

function saveStorageItem(key: string, value: string): RenameConnectionResult {
  try {
    localStorage.setItem(key, value);
    return { ok: true };
  } catch {
    return { ok: false, error: t`The change could not be saved.` };
  }
}

function persistStorageItemOrThrow(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    throw new ConnectionPersistenceError(t`The change could not be saved.`, { cause: error });
  }
}

function normalizedEndpointOrRaw(endpoint: string): string {
  try {
    return normalizeEndpoint(endpoint);
  } catch {
    return endpoint;
  }
}

function sameSavedConnection(
  left: Pick<SavedConnection, 'endpoint' | 'infrastructure'>,
  right: Pick<SavedConnection, 'endpoint' | 'infrastructure'>,
): boolean {
  return (
    normalizedEndpointOrRaw(left.endpoint) === normalizedEndpointOrRaw(right.endpoint) &&
    left.infrastructure?.targetId === right.infrastructure?.targetId &&
    left.infrastructure?.serviceId === right.infrastructure?.serviceId
  );
}

interface ConnectionContextValue {
  readOnly?: boolean;
  settings: ConnectionSettings;
  /** Latest active connection settings, readable across unmounts of child views. */
  getCurrentSettings: () => ConnectionSettings;
  recents: SavedConnection[];
  credentialsReady: boolean;
  /**
   * True once `settings.endpoint` names a real target (managed local service,
   * remembered/connected service, agent-served page origin, or explicit dev
   * backend URL) rather than the unchosen `DEFAULT_ENDPOINT` placeholder.
   */
  hasActiveConnection: boolean;
  managedConnectionReady: boolean;
  isManagedConnection: boolean;
  managedBackendStatus?: ManagedBackendStatus;
  /** A first-use install's progress, while the desktop installs its local service. */
  managedInstallProgress?: RuntimeInstallProgress;
  /**
   * The desktop-managed local service's own endpoint + token, once known --
   * distinct from `settings` (the ACTIVE connection, which can move to a
   * different remote service) and never written to `recents` (see `connect`
   * below). This is what lets the connect page list "This computer" as a
   * known service to click, even before anyone has explicitly connected to
   * it this session.
   */
  managedConnection?: ConnectionSettings;
  /** The user's name for the managed local service, when they gave one. */
  managedLabel?: string;
  credentialError?: string;
  /** Start the desktop's local service again after it could not start. */
  retryManagedService?: () => Promise<void>;
  /**
   * Claim the latest connection-switch slot across all hook instances under this
   * provider. Earlier in-flight switches see a mismatched generation and stop
   * before displacing state, caches, route memory, or feedback.
   */
  beginSwitch: () => number;
  /** Cancel `generation` if it is still the active claimed switch slot. */
  cancelSwitch: (generation: number) => void;
  /** Whether `generation` is still the latest claimed switch slot. */
  isCurrentSwitch: (generation: number) => boolean;
  resolveConnection: (settings: ConnectionSettings) => Promise<ConnectionSettings>;
  /**
   * Persist and activate `settings`. Returns `false` without mutating active
   * connection state when `options.switchGeneration` was already superseded.
   */
  connect: (
    settings: ConnectionSettings,
    options?: { switchGeneration?: number },
  ) => Promise<boolean>;
  /**
   * Remove a saved connection on this device by its full saved identity so a
   * stale Forget cannot delete a different connection now occupying the same
   * address. Returns `true` when that saved row was removed, `false` when it
   * was already absent or superseded.
   */
  forget: (connection: ForgetConnectionTarget) => Promise<boolean>;
  /**
   * Give a known service a new name: the managed local service keeps its own
   * name; any other service is remembered (saved if it was only discovered).
   * Returns `{ ok: false, error }` when another saved agent already uses that
   * address or local persistence fails, so the caller can surface the refusal
   * without mutating state or another row.
   */
  rename: (
    connection: SavedConnection & { source?: string },
    label: string,
  ) => RenameConnectionResult;
}

const ConnectionContext = createContext<ConnectionContextValue | undefined>(undefined);

/** An isolated in-memory connection provider for CLIO School practice stages. */
export function PracticeConnectionProvider({
  endpoint = 'https://practice.clio.invalid',
  label = t`Practice service`,
  initialRecents = [],
  onConnect,
  children,
}: {
  endpoint?: string;
  label?: string;
  initialRecents?: readonly SavedConnection[];
  onConnect?: (next: ConnectionSettings) => void;
  children: ReactNode;
}) {
  const [settings, setSettings] = useState<ConnectionSettings>({ endpoint, label });
  const [recents, setRecents] = useState<SavedConnection[]>([...initialRecents]);
  const recentsRef = useRef(recents);
  useLayoutEffect(() => {
    recentsRef.current = recents;
  }, [recents]);
  const currentSettingsRef = useRef(settings);
  useLayoutEffect(() => {
    currentSettingsRef.current = settings;
  }, [settings]);
  const getCurrentSettings = useCallback(() => currentSettingsRef.current, []);
  const switchGenerationRef = useRef(0);
  const beginSwitch = useCallback(() => {
    switchGenerationRef.current += 1;
    return switchGenerationRef.current;
  }, []);
  const cancelSwitch = useCallback((generation: number) => {
    if (switchGenerationRef.current === generation) {
      switchGenerationRef.current += 1;
    }
  }, []);
  const isCurrentSwitch = useCallback(
    (generation: number) => switchGenerationRef.current === generation,
    [],
  );

  const value = useMemo<ConnectionContextValue>(
    () => ({
      settings,
      getCurrentSettings,
      readOnly: false,
      recents,
      credentialsReady: true,
      hasActiveConnection: true,
      managedConnectionReady: true,
      isManagedConnection: true,
      managedConnection: { endpoint, label },
      managedLabel: label,
      beginSwitch,
      cancelSwitch,
      isCurrentSwitch,
      resolveConnection: async (candidate) => candidate,
      connect: async (next, options) => {
        const generation = options?.switchGeneration ?? beginSwitch();
        if (!isCurrentSwitch(generation)) return false;
        const nextEndpoint = normalizedEndpointOrRaw(next.endpoint);
        currentSettingsRef.current = next;
        setSettings(next);
        const nextRecents = [
          {
            endpoint: next.endpoint,
            label: next.label,
            location: next.location,
            infrastructure: next.infrastructure,
          },
          ...recentsRef.current.filter(
            (item) => normalizedEndpointOrRaw(item.endpoint) !== nextEndpoint,
          ),
        ];
        recentsRef.current = nextRecents;
        setRecents(nextRecents);
        onConnect?.(next);
        return true;
      },
      forget: async (target) => {
        if (target.source !== undefined && target.source !== 'recent') return false;
        const existing = recentsRef.current.find((item) => sameSavedConnection(item, target));
        if (!existing) return false;
        const nextRecents = recentsRef.current.filter((item) => item !== existing);
        recentsRef.current = nextRecents;
        setRecents(nextRecents);
        return true;
      },
      rename: (connection, nextLabel) => {
        const trimmed = nextLabel.trim();
        if (!trimmed) return { ok: true };
        const conflict = recentsRef.current.find(
          (item) =>
            normalizedEndpointOrRaw(item.endpoint) ===
              normalizedEndpointOrRaw(connection.endpoint) &&
            !sameSavedConnection(item, connection),
        );
        if (conflict) {
          return {
            ok: false,
            error: t`Another saved agent already uses this address. Remove it or connect to this one first.`,
          };
        }
        const nextRecents = recentsRef.current.map((item) =>
          sameSavedConnection(item, connection) ? { ...item, label: trimmed } : item,
        );
        recentsRef.current = nextRecents;
        setRecents(nextRecents);
        return { ok: true };
      },
    }),
    [
      beginSwitch,
      cancelSwitch,
      endpoint,
      getCurrentSettings,
      isCurrentSwitch,
      label,
      onConnect,
      recents,
      settings,
    ],
  );

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

/** An archive has no live connection or credential storage. */
export function ArchiveConnectionProvider({ children }: { children: ReactNode }) {
  const archiveSettings = useMemo<ConnectionSettings>(
    () => ({ endpoint: 'https://archive.invalid', label: t`Offline archive` }),
    [],
  );
  const getCurrentSettings = useCallback(() => archiveSettings, [archiveSettings]);
  const unavailable = async (): Promise<never> => {
    throw new Error('This archive has no live connection.');
  };
  return (
    <ConnectionContext.Provider
      value={{
        settings: archiveSettings,
        getCurrentSettings,
        readOnly: true,
        recents: [],
        credentialsReady: true,
        hasActiveConnection: true,
        managedConnectionReady: true,
        isManagedConnection: false,
        beginSwitch: () => 0,
        cancelSwitch: () => undefined,
        isCurrentSwitch: () => false,
        resolveConnection: unavailable,
        connect: unavailable,
        forget: unavailable,
        rename: () => {
          throw new Error('This archive is read-only.');
        },
      }}
    >
      {children}
    </ConnectionContext.Provider>
  );
}

function readRecents(): SavedConnection[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_CONNECTIONS_KEY) ?? '[]') as unknown;
    const parsed = Array.isArray(value)
      ? value
          .flatMap((item): SavedConnection[] => {
            if (typeof item === 'string') return [{ endpoint: item }];
            if (
              item &&
              typeof item === 'object' &&
              'endpoint' in item &&
              typeof item.endpoint === 'string'
            ) {
              return [
                {
                  endpoint: item.endpoint,
                  ...('label' in item && typeof item.label === 'string'
                    ? { label: item.label }
                    : {}),
                  ...('location' in item && typeof item.location === 'string'
                    ? { location: item.location }
                    : {}),
                  ...('infrastructure' in item && parseInfrastructure(item.infrastructure)
                    ? { infrastructure: parseInfrastructure(item.infrastructure) }
                    : {}),
                },
              ];
            }
            return [];
          })
          .slice(0, RECENT_CONNECTIONS_LIMIT)
      : [];
    // Desktop builds before managed endpoints became launch-scoped persisted
    // their random loopback ports as separate "This computer" services. They
    // are stale process addresses, not distinct agents, and cannot reconnect
    // after the next launch. Remove those legacy rows while retaining named
    // tunnels such as a homelab connection that also terminates on loopback.
    // Only Desktop wrote those rows. In a browser, a loopback agent the person
    // named "This computer" is their real connection and must survive reloads.
    const migrated = inTauri()
      ? parsed.filter((connection) => !isLegacyManagedConnection(connection))
      : parsed;
    if (migrated.length !== parsed.length) {
      localStorage.setItem(RECENT_CONNECTIONS_KEY, JSON.stringify(migrated));
    }
    return migrated;
  } catch {
    return [];
  }
}

function isLegacyManagedConnection(connection: SavedConnection): boolean {
  const label = connection.label?.trim().toLocaleLowerCase();
  if (label !== 'this computer' && label !== 'this device') return false;
  try {
    return ['127.0.0.1', 'localhost', '::1'].includes(
      new URL(connection.endpoint).hostname.toLocaleLowerCase(),
    );
  } catch {
    return false;
  }
}

export function ConnectionProvider({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const [recents, setRecents] = useState<SavedConnection[]>(readRecents);
  const recentsRef = useRef(recents);
  useLayoutEffect(() => {
    recentsRef.current = recents;
  }, [recents]);
  const [settings, setSettings] = useState<ConnectionSettings>(() => {
    const served = openedSignedIn() ? normalizeEndpoint(defaultEndpoint()) : undefined;
    const last = served
      ? recents.find((item) => normalizedEndpointOrRaw(item.endpoint) === served)
      : recents[0];
    const endpoint = last?.endpoint ?? served ?? defaultEndpoint();
    return {
      endpoint,
      token: inTauri() ? undefined : readAccessKey(endpoint),
      label: last?.label,
      location: last?.location,
      infrastructure: last?.infrastructure,
    };
  });
  const currentSettingsRef = useRef(settings);
  const endpointIdentityRef = useRef<Map<string, string>>(
    new Map([[normalizeEndpoint(settings.endpoint), connectionIdentityKey(settings)]]),
  );
  // Serializes OS credential and saved-entry mutations per normalized endpoint so
  // overlapping connect/forget writes cannot overwrite or delete each other's sign-in.
  const endpointWriteQueuesRef = useRef<Map<string, Promise<void>>>(new Map());
  useLayoutEffect(() => {
    currentSettingsRef.current = settings;
  }, [settings]);
  const getCurrentSettings = useCallback(() => currentSettingsRef.current, []);

  const runEndpointWrite = useCallback(
    async <T,>(endpoint: string, task: () => Promise<T>): Promise<T> => {
      const prior = endpointWriteQueuesRef.current.get(endpoint) ?? Promise.resolve();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      // Queue tail always resolves so a failed write cannot wedge later actions.
      const tail = prior.then(() => gate);
      endpointWriteQueuesRef.current.set(endpoint, tail);
      await prior;
      try {
        return await task();
      } finally {
        release();
        if (endpointWriteQueuesRef.current.get(endpoint) === tail) {
          endpointWriteQueuesRef.current.delete(endpoint);
        }
      }
    },
    [],
  );
  const [credentialsReady, setCredentialsReady] = useState(() => !inTauri());
  const [managedConnectionReady, setManagedConnectionReady] = useState(false);
  const [managedBackendStatus, setManagedBackendStatus] = useState<ManagedBackendStatus>();
  const [managedInstallProgress, setManagedInstallProgress] = useState<RuntimeInstallProgress>();
  const [credentialError, setCredentialError] = useState<string>();
  /** Bumped by Retry: each attempt waits for the restarted local service afresh. */
  const [managedAttempt, setManagedAttempt] = useState(0);
  /** The supervisor's address is allocated per launch, so it is never remembered. */
  const [managedEndpoint, setManagedEndpoint] = useState<string>();
  const [managedConnection, setManagedConnection] = useState<ConnectionSettings>();
  const [managedLabel, setManagedLabel] = useState<string | undefined>(readManagedLabel);
  const [pendingSsh, setPendingSsh] = useState<{
    label: string;
    targetId: string;
    status: SshTransportStatus;
  }>();
  const cancelledSsh = useRef(new Set<string>());
  const [pendingConflict, setPendingConflict] = useState<{
    label: string;
    found: FoundConflict;
  }>();
  const conflictChoice = useRef<((choice: ConflictAnswer) => void) | undefined>(undefined);

  const switchGenerationRef = useRef(0);
  const beginSwitch = useCallback(() => {
    switchGenerationRef.current += 1;
    return switchGenerationRef.current;
  }, []);
  const cancelSwitch = useCallback((generation: number) => {
    if (switchGenerationRef.current === generation) {
      switchGenerationRef.current += 1;
    }
  }, []);
  const isCurrentSwitch = useCallback(
    (generation: number) => switchGenerationRef.current === generation,
    [],
  );

  const clearForeignEndpointSidebarQueries = useCallback(
    async (next: ConnectionSettings, isCurrent?: () => boolean) => {
      const endpoint = normalizeEndpoint(next.endpoint);
      const nextIdentity = connectionIdentityKey({ ...next, endpoint });
      const lastIdentity = endpointIdentityRef.current.get(endpoint);
      if (lastIdentity === undefined || lastIdentity === nextIdentity) return;
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.key('workspaces', endpoint) }),
        queryClient.cancelQueries({ queryKey: queryKeys.key('session-pages', endpoint) }),
        queryClient.cancelQueries({ queryKey: queryKeys.key('sessions', endpoint) }),
      ]);
      if (isCurrent && !isCurrent()) return;
      queryClient.removeQueries({ queryKey: queryKeys.key('workspaces', endpoint) });
      queryClient.removeQueries({ queryKey: queryKeys.key('session-pages', endpoint) });
      queryClient.removeQueries({ queryKey: queryKeys.key('sessions', endpoint) });
    },
    [queryClient],
  );

  useEffect(() => {
    if (!inTauri()) return;
    let cancelled = false;
    void waitForManagedBackend({
      onStatus: setManagedBackendStatus,
      onInstallProgress: setManagedInstallProgress,
    })
      .then(async (handle) => {
        if (cancelled) return;
        const endpoint = normalizeEndpoint(handle.url);
        const token = handle.bearer_token || undefined;
        const resolved: ConnectionSettings = { endpoint, token };
        currentSettingsRef.current = resolved;
        await clearForeignEndpointSidebarQueries(resolved);
        if (cancelled) return;
        endpointIdentityRef.current.set(endpoint, connectionIdentityKey(resolved));
        setManagedEndpoint(endpoint);
        setManagedConnection(resolved);
        setSettings(resolved);
        setManagedConnectionReady(true);
        setCredentialError(undefined);
        void recoverInfrastructureSshTransports(
          createRepository({ endpoint, token }),
          endpoint,
          token,
        ).catch((error: unknown) => {
          console.error('Could not restore managed SSH transports', error);
        });
        void finishInstallerInfrastructure({
          endpoint,
          token,
        }).catch((error: unknown) => {
          console.error('Could not finish install-selected infrastructure', error);
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setCredentialError(
          error instanceof Error ? error.message : t`The managed ${agent} service is unavailable.`,
        );
      })
      .finally(() => {
        if (!cancelled) setCredentialsReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [clearForeignEndpointSidebarQueries, managedAttempt]);

  const retryManagedService = useCallback(async () => {
    await retryManagedBackend();
    setCredentialError(undefined);
    setManagedBackendStatus(undefined);
    setCredentialsReady(false);
    setManagedAttempt((attempt) => attempt + 1);
  }, []);

  const isManagedConnection = isManagedLocalConnection(
    settings,
    managedConnection,
    managedConnectionReady,
  );

  useEffect(() => {
    if (!inTauri() || !isManagedConnection) return;
    let stop: (() => void) | undefined;
    void Promise.resolve().then(async () => {
      stop = await listen('clio:desktop-resumed', () => {
        void recoverInfrastructureSshTransports(
          createRepository(settings),
          settings.endpoint,
          settings.token,
        ).catch((error: unknown) => {
          console.error('Could not restore managed SSH transports after resume', error);
        });
      });
    });
    return () => stop?.();
  }, [isManagedConnection, managedBackendStatus, settings]);

  const resolveConnection = useCallback(
    async (next: ConnectionSettings): Promise<ConnectionSettings> => {
      if (next.infrastructure) {
        const handle = await waitForManagedBackend({});
        const controllerEndpoint = normalizeEndpoint(handle.url);
        const controllerToken = handle.bearer_token || undefined;
        const controller = createRepository({
          endpoint: controllerEndpoint,
          token: controllerToken,
        });
        const route = next.infrastructure.route;
        const targets = await controller.infrastructureTargets();
        let target = targets.find((candidate) => candidate.id === next.infrastructure?.targetId);
        // A target id is a label slug, not a unique identifier across
        // computers (`store.py`'s `_next_target_id`) -- a match found by id
        // must still be the SAME host the saved route names, or a stale or
        // reused id would attach to (and hand the saved bearer token to) a
        // completely unrelated machine (#1528 review).
        if (target && route && !targetMatchesHost(target, route)) {
          target = undefined;
        }
        let rebuilt = false;
        if (!target && route) {
          // This computer's local CLIO never created (or no longer has) that
          // target's record -- a fresh install after an update, a second
          // computer, or a different local CLIO. Reuse an existing target for
          // this same route before minting a duplicate (the same check
          // `registerTarget` uses for a fresh deploy), and otherwise rebuild
          // it from the saved route, exactly like a fresh "Deploy and
          // connect" would, instead of failing outright (#1528).
          target = targets.find(
            (candidate) =>
              targetMatchesHost(candidate, route) &&
              candidate.install_root === (route.installRoot || ''),
          );
          if (!target) {
            try {
              target = await controller.createInfrastructureTarget(sshTargetDefinition(route));
            } catch {
              throw new InfrastructureTargetGoneError(next.label || t`This connection`);
            }
          }
          rebuilt = true;
        }
        if (!target) {
          throw new InfrastructureTargetGoneError(next.label || t`This connection`);
        }
        let confirmed = target;
        const status = await attachInfrastructureSshTransport(
          controllerEndpoint,
          controllerToken,
          confirmed,
        );
        let current = status;
        if (current.state !== 'connected') {
          setPendingSsh({
            label: next.label || confirmed.label,
            targetId: confirmed.id,
            status: current,
          });
          for (let attempt = 0; current.state !== 'connected' && attempt < 3_600; attempt += 1) {
            if (cancelledSsh.current.delete(current.session_id)) {
              throw new ConnectionUserFacingError(
                t`SSH authentication for ${ph({ host: confirmed.label })} was cancelled.`,
              );
            }
            await new Promise((resolve) => window.setTimeout(resolve, 250));
            try {
              current = await sshTransportStatus(current.session_id);
              if (current.state === 'disconnected') {
                throw new Error(
                  current.failure || t`OpenSSH disconnected from ${ph({ host: confirmed.label })}.`,
                );
              }
            } catch (error) {
              await controller.setInfrastructureTransportState(
                confirmed.id,
                'reauthentication_required',
              );
              setPendingSsh(undefined);
              throw error;
            }
            setPendingSsh({
              label: next.label || confirmed.label,
              targetId: confirmed.id,
              status: current,
            });
          }
          setPendingSsh(undefined);
        }
        await controller.setInfrastructureTransportState(confirmed.id, current.state);
        if (current.state !== 'connected')
          throw new ConnectionUserFacingError(
            t`SSH authentication timed out for ${ph({ host: confirmed.label })}.`,
          );
        await attachInfrastructureSshTransport(controllerEndpoint, controllerToken, confirmed);
        if (rebuilt) {
          // No confirmed service record exists yet for this (re)built target,
          // so the catalog below would only ever report `not_installed` --
          // run the same claim step "Deploy and connect" uses so a CLIO
          // already running on the host is found and adopted, pausing on
          // Connect/Replace for a genuine conflict, instead of failing
          // outright on a host that already has a working CLIO (#1528 review).
          const claimAbort = new AbortController();
          const { invoke } = await import('@tauri-apps/api/core');
          const desktopId = await invoke<string>('desktop_deployment_owner');
          let port = route?.remotePort ?? brand.agentPort;
          for (;;) {
            try {
              await claimClioAgent(
                controller,
                confirmed.id,
                claimAbort.signal,
                async (found) => {
                  setPendingConflict({ label: next.label || confirmed.label, found });
                  try {
                    return await waitForConflictAnswer(claimAbort.signal, conflictChoice);
                  } finally {
                    setPendingConflict(undefined);
                  }
                },
                undefined,
                {
                  port: String(port),
                  desktop_id: desktopId,
                  keep_running: String(route?.keepRunning ?? false),
                },
              );
              break;
            } catch (error) {
              if (error instanceof NewClioInstance && route && error.conflict.owner) {
                port += 1;
                if (port > 65535) {
                  throw new ConnectionUserFacingError(
                    t`Choose a lower port to start another agent.`,
                  );
                }
                const nextRoute = {
                  ...route,
                  installRoot: `${error.conflict.owner}-instance-${port}`,
                  remotePort: port,
                };
                confirmed = await controller.createInfrastructureTarget(
                  sshTargetDefinition(nextRoute),
                );
                await attachInfrastructureSshTransport(
                  controllerEndpoint,
                  controllerToken,
                  confirmed,
                );
                next = {
                  ...next,
                  infrastructure: {
                    targetId: confirmed.id,
                    serviceId: 'clio_agent',
                    route: nextRoute,
                  },
                };
                continue;
              }
              if (error instanceof DOMException && error.name === 'AbortError') {
                throw new ConnectionUserFacingError(
                  t`Connecting to ${ph({ host: confirmed.label })} was cancelled.`,
                );
              }
              throw error;
            }
          }
        }
        const catalog = await controller.managedServiceCatalog(confirmed.id);
        const service = catalog.services.find(
          (candidate) => candidate.id === next.infrastructure?.serviceId,
        );
        if (service?.state !== 'running' || !service.connection_url) {
          throw new ConnectionUserFacingError(
            t`The managed ${agent} service is not running on ${ph({ host: confirmed.label })}.`,
          );
        }
        // That service answers only with its own key, which this one reads over the
        // connection to its computer.
        const { bearer_token: agentKey } = await controller.agentSignIn(confirmed.id);
        next = {
          ...next,
          endpoint: service.connection_url,
          token: agentKey ?? next.token,
          // A rebuild above may have minted a new target id (or the saved
          // one just happened to collide with something else); carry the
          // real one forward so it is what gets remembered next.
          infrastructure: {
            ...next.infrastructure,
            targetId: confirmed.id,
            serviceId: 'clio_agent',
          },
        };
      }
      const endpoint = normalizeEndpoint(next.endpoint);
      const normalized = {
        ...next,
        endpoint,
        label: next.label?.trim() || undefined,
        location: next.location?.trim() || undefined,
      };
      if (normalized.token) return normalized;
      const sameRoute =
        settings.infrastructure?.targetId === normalized.infrastructure?.targetId &&
        settings.infrastructure?.serviceId === normalized.infrastructure?.serviceId;
      if (sameRoute && !isManagedConnection && settings.endpoint === endpoint && settings.token) {
        return { ...normalized, token: settings.token };
      }
      if (
        normalized.infrastructure === undefined &&
        managedConnectionReady &&
        managedConnection?.endpoint === endpoint &&
        !managedConnection.token
      ) {
        return normalized;
      }
      await endpointWriteQueuesRef.current.get(endpoint);
      const token = await readConnectionCredential(endpoint);
      return { ...normalized, token };
    },
    [isManagedConnection, managedConnection, managedConnectionReady, settings],
  );

  const connect = useCallback(
    async (next: ConnectionSettings, options?: { switchGeneration?: number }): Promise<boolean> => {
      const generation = options?.switchGeneration ?? beginSwitch();
      const isCurrent = () => isCurrentSwitch(generation);
      if (!isCurrent()) return false;
      const endpoint = normalizeEndpoint(next.endpoint);
      const normalized = {
        ...next,
        endpoint,
        label: next.label?.trim() || undefined,
        location: next.location?.trim() || undefined,
      };
      const managed = isManagedLocalConnection(
        normalized,
        managedConnection,
        managedConnectionReady,
      );
      // The supervisor owns the managed address and its token for this launch only;
      // recording it would evict remembered remote endpoints from the saved list.
      // Its name is kept on its own.
      if (managed) {
        if (!isCurrent()) return false;
        // Update the live identity ref synchronously before clearing foreign endpoint
        // caches so in-flight snapshot timers/teardowns stop for the previous identity.
        const previousSettings = currentSettingsRef.current;
        currentSettingsRef.current = normalized;
        try {
          await clearForeignEndpointSidebarQueries(normalized, isCurrent);
        } catch (error) {
          if (currentSettingsRef.current === normalized) {
            currentSettingsRef.current = previousSettings;
          }
          if (!isCurrent()) return false;
          throw error;
        }
        if (!isCurrent()) {
          if (currentSettingsRef.current === normalized) {
            currentSettingsRef.current = previousSettings;
          }
          return false;
        }
        if (normalized.label) {
          try {
            persistStorageItemOrThrow(MANAGED_LABEL_KEY, normalized.label);
          } catch (error) {
            if (currentSettingsRef.current === normalized) {
              currentSettingsRef.current = previousSettings;
            }
            throw error;
          }
          setManagedLabel(normalized.label);
        }
        endpointIdentityRef.current.set(endpoint, connectionIdentityKey(normalized));
        setCredentialError(undefined);
        setSettings(normalized);
        return true;
      }
      return runEndpointWrite(endpoint, async () => {
        if (!isCurrent()) return false;
        // Snapshot any existing stored sign-in in memory before overwriting so
        // cancelled, superseded, or failed replacements restore what was stored
        // (including addresses previously evicted from the capped recents list)
        // rather than deleting or overwriting it. Genuinely missing entries
        // resolve to undefined; credential read errors fail before any write.
        let previousCredential: string | undefined;
        if (normalized.token) {
          try {
            previousCredential = await readConnectionCredential(endpoint);
          } catch (error) {
            if (!isCurrent()) return false;
            throw new ConnectionPersistenceError(t`The sign-in could not be saved.`, {
              cause: error,
            });
          }
          if (!isCurrent()) return false;
        }
        let credentialMutated = false;
        if (normalized.token && previousCredential !== normalized.token) {
          try {
            await storeConnectionCredential(endpoint, normalized.token);
            credentialMutated = true;
          } catch (error) {
            if (!isCurrent()) return false;
            throw new ConnectionPersistenceError(t`The sign-in could not be saved.`, {
              cause: error,
            });
          }
        }
        const rollbackAction: 'clear' | 'restore' =
          previousCredential !== undefined ? 'restore' : 'clear';
        const restorePreviousCredential = async (): Promise<void> => {
          if (!credentialMutated) return;
          if (previousCredential !== undefined) {
            await storeConnectionCredential(endpoint, previousCredential);
          } else {
            await deleteConnectionCredential(endpoint);
          }
        };
        const rollbackOnCancelOrError = async (cause?: unknown): Promise<false | never> => {
          if (credentialMutated) {
            try {
              await restorePreviousCredential();
            } catch {
              if (!isCurrent()) {
                warnIncompleteSignInCleanup(normalized, rollbackAction);
                return false;
              }
              throw new ConnectionPersistenceError(
                rollbackAction === 'restore'
                  ? t`The change could not be saved, and the previous sign-in for this address could not be restored.`
                  : t`The change could not be saved, and the sign-in stored for this address could not be cleared.`,
                {
                  cause,
                  cleanupIncomplete: true,
                  cleanupAction: rollbackAction,
                },
              );
            }
          }
          if (!isCurrent() || cause === undefined) return false;
          throw cause;
        };
        if (!isCurrent()) {
          return rollbackOnCancelOrError();
        }
        // Clear foreign endpoint caches before persisting recents so superseding or
        // cancelling during cache clearing never mutates saved rows or concurrent
        // unrelated edits.
        const previousSettings = currentSettingsRef.current;
        currentSettingsRef.current = normalized;
        try {
          await clearForeignEndpointSidebarQueries(normalized, isCurrent);
        } catch (error) {
          if (currentSettingsRef.current === normalized) {
            currentSettingsRef.current = previousSettings;
          }
          return rollbackOnCancelOrError(error);
        }
        if (!isCurrent()) {
          if (currentSettingsRef.current === normalized) {
            currentSettingsRef.current = previousSettings;
          }
          return rollbackOnCancelOrError();
        }
        // Read the latest recents right before persisting so concurrent unrelated
        // edits (such as renaming another address) are preserved.
        const latestRecents = recentsRef.current;
        const nextRecents = [
          {
            endpoint,
            label: normalized.label,
            location: normalized.location,
            infrastructure: normalized.infrastructure,
          },
          ...latestRecents.filter((item) => normalizedEndpointOrRaw(item.endpoint) !== endpoint),
        ].slice(0, RECENT_CONNECTIONS_LIMIT);
        try {
          persistStorageItemOrThrow(RECENT_CONNECTIONS_KEY, JSON.stringify(nextRecents));
        } catch (error) {
          if (currentSettingsRef.current === normalized) {
            currentSettingsRef.current = previousSettings;
          }
          return rollbackOnCancelOrError(error);
        }
        recentsRef.current = nextRecents;
        setRecents(nextRecents);
        endpointIdentityRef.current.set(endpoint, connectionIdentityKey(normalized));
        setCredentialError(undefined);
        setSettings(normalized);
        return true;
      });
    },
    [
      beginSwitch,
      clearForeignEndpointSidebarQueries,
      isCurrentSwitch,
      managedConnection,
      managedConnectionReady,
      runEndpointWrite,
    ],
  );

  const rename = useCallback(
    (connection: SavedConnection & { source?: string }, label: string): RenameConnectionResult => {
      const name = label.trim();
      if (!name) return { ok: true };
      let endpoint: string;
      try {
        endpoint = normalizeEndpoint(connection.endpoint);
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error && error.message.trim()
              ? error.message
              : t`The change could not be saved.`,
        };
      }
      const activeSettings = currentSettingsRef.current;
      const activeEndpoint = normalizedEndpointOrRaw(activeSettings.endpoint);
      const activeIsManaged = isManagedLocalConnection(
        activeSettings,
        managedConnection,
        managedConnectionReady,
      );
      const renamingManaged =
        connection.source !== undefined
          ? connection.source === 'managed'
          : connection.infrastructure === undefined &&
            endpoint === managedEndpoint &&
            (activeEndpoint !== endpoint || activeIsManaged);
      if (renamingManaged) {
        const persisted = saveStorageItem(MANAGED_LABEL_KEY, name);
        if (!persisted.ok) return persisted;
        setManagedLabel(name);
        if (activeEndpoint === endpoint && activeIsManaged) {
          currentSettingsRef.current = { ...activeSettings, label: name };
        }
        setSettings((current) => {
          if (normalizedEndpointOrRaw(current.endpoint) !== endpoint) return current;
          const currentIsManaged = isManagedLocalConnection(
            current,
            managedConnection,
            managedConnectionReady,
          );
          if (!currentIsManaged) return current;
          return { ...current, label: name };
        });
        return { ok: true };
      }
      // Do not rename or persist a row at an address with an in-flight connect or
      // delete; otherwise a rename during delete could leave a row without its sign-in.
      if (endpointWriteQueuesRef.current.has(endpoint)) {
        return { ok: false, error: t`The change could not be saved.` };
      }
      const currentRecents = recentsRef.current;
      const existingAtEndpoint = currentRecents.find(
        (item) => normalizedEndpointOrRaw(item.endpoint) === endpoint,
      );
      if (existingAtEndpoint && !sameSavedConnection(existingAtEndpoint, connection)) {
        return {
          ok: false,
          error: t`Another saved agent already uses this address. Remove it or connect to this one first.`,
        };
      }
      let nextRecents: SavedConnection[];
      if (existingAtEndpoint) {
        nextRecents = currentRecents.map((item) =>
          sameSavedConnection(item, connection) ? { ...item, label: name } : item,
        );
      } else {
        // A reload opens the first remembered connection, so a newly added one goes
        // after the active connection instead of taking its place.
        const existingActive =
          !activeIsManaged && endpoint !== activeEndpoint
            ? currentRecents.find((item) => sameSavedConnection(item, activeSettings))
            : undefined;
        const active: SavedConnection[] = existingActive ? [existingActive] : [];
        const activeEndpointOccupiedByOther = currentRecents.some(
          (item) =>
            normalizedEndpointOrRaw(item.endpoint) === activeEndpoint &&
            !sameSavedConnection(item, activeSettings),
        );
        if (
          !active.length &&
          endpoint !== activeEndpoint &&
          !activeIsManaged &&
          !activeEndpointOccupiedByOther &&
          !endpointWriteQueuesRef.current.has(activeEndpoint)
        ) {
          active.push({
            endpoint: activeEndpoint,
            label: activeSettings.label,
            location: activeSettings.location,
            infrastructure: activeSettings.infrastructure,
          });
        }
        const activeEntry = active[0];
        nextRecents = [
          ...active,
          {
            endpoint,
            label: name,
            location: connection.location,
            infrastructure: connection.infrastructure,
          },
          ...currentRecents.filter(
            (item) => !activeEntry || !sameSavedConnection(item, activeEntry),
          ),
        ].slice(0, RECENT_CONNECTIONS_LIMIT);
      }
      const persisted = saveStorageItem(RECENT_CONNECTIONS_KEY, JSON.stringify(nextRecents));
      if (!persisted.ok) return persisted;
      recentsRef.current = nextRecents;
      setRecents(nextRecents);
      if (
        activeEndpoint === endpoint &&
        !activeIsManaged &&
        sameSavedConnection(activeSettings, connection)
      ) {
        currentSettingsRef.current = { ...activeSettings, label: name };
      }
      setSettings((current) => {
        if (normalizedEndpointOrRaw(current.endpoint) !== endpoint) return current;
        const currentIsManaged = isManagedLocalConnection(
          current,
          managedConnection,
          managedConnectionReady,
        );
        if (currentIsManaged) return current;
        if (!sameSavedConnection(current, connection)) {
          return current;
        }
        return { ...current, label: name };
      });
      return { ok: true };
    },
    [managedConnection, managedConnectionReady, managedEndpoint],
  );

  const forget = useCallback(
    async (target: ForgetConnectionTarget): Promise<boolean> => {
      if (target.source !== undefined && target.source !== 'recent') return false;
      let normalizedEndpoint: string;
      try {
        normalizedEndpoint = normalizeEndpoint(target.endpoint);
      } catch (error) {
        throw new ConnectionPersistenceError(t`The saved connection could not be removed.`, {
          cause: error,
        });
      }
      const normalizedTarget = { ...target, endpoint: normalizedEndpoint };
      const targetEntry = recentsRef.current.find((item) =>
        sameSavedConnection(item, normalizedTarget),
      );
      if (!targetEntry) return false;
      return runEndpointWrite(normalizedEndpoint, async () => {
        if (!recentsRef.current.includes(targetEntry)) return false;
        // Snapshot any saved sign-in in memory only so we can restore it if local
        // persistence fails or the row changes after keychain deletion.
        let previousCredential: string | undefined;
        try {
          previousCredential = await readConnectionCredential(normalizedEndpoint);
        } catch (error) {
          throw new ConnectionPersistenceError(t`The saved connection could not be removed.`, {
            cause: error,
          });
        }
        if (!recentsRef.current.includes(targetEntry)) return false;
        try {
          await deleteConnectionCredential(normalizedEndpoint);
        } catch (error) {
          throw new ConnectionPersistenceError(t`The saved sign-in could not be removed.`, {
            cause: error,
          });
        }
        const currentRecents = recentsRef.current;
        if (!currentRecents.includes(targetEntry)) {
          const rowStillAtEndpoint = currentRecents.some(
            (item) => normalizedEndpointOrRaw(item.endpoint) === normalizedEndpoint,
          );
          if (rowStillAtEndpoint && previousCredential !== undefined) {
            try {
              await storeConnectionCredential(normalizedEndpoint, previousCredential);
            } catch (restoreError) {
              throw new ConnectionPersistenceError(
                t`The saved connection changed before it could be removed, and its previous sign-in could not be restored.`,
                {
                  cause: restoreError,
                  cleanupIncomplete: true,
                  cleanupAction: 'restore',
                },
              );
            }
          }
          return false;
        }
        const nextRecents = currentRecents.filter((item) => item !== targetEntry);
        try {
          persistStorageItemOrThrow(RECENT_CONNECTIONS_KEY, JSON.stringify(nextRecents));
        } catch (error) {
          if (previousCredential !== undefined) {
            try {
              await storeConnectionCredential(normalizedEndpoint, previousCredential);
            } catch {
              throw new ConnectionPersistenceError(
                t`The saved connection could not be removed, and its previous sign-in could not be restored.`,
                {
                  cause: error,
                  cleanupIncomplete: true,
                  cleanupAction: 'restore',
                },
              );
            }
          }
          throw error;
        }
        recentsRef.current = nextRecents;
        setRecents(nextRecents);
        return true;
      });
    },
    [runEndpointWrite],
  );

  const hasActiveConnection =
    managedConnectionReady ||
    recents.length > 0 ||
    Boolean(servedEndpoint() ?? configuredDevEndpoint());

  const value = useMemo<ConnectionContextValue>(
    () => ({
      settings,
      getCurrentSettings,
      recents,
      credentialsReady,
      hasActiveConnection,
      managedConnectionReady,
      isManagedConnection,
      managedBackendStatus,
      managedInstallProgress,
      managedConnection,
      managedLabel,
      credentialError,
      retryManagedService,
      beginSwitch,
      cancelSwitch,
      isCurrentSwitch,
      resolveConnection,
      connect,
      forget,
      rename,
    }),
    [
      beginSwitch,
      cancelSwitch,
      connect,
      credentialError,
      credentialsReady,
      forget,
      getCurrentSettings,
      hasActiveConnection,
      isCurrentSwitch,
      isManagedConnection,
      managedConnection,
      managedConnectionReady,
      managedLabel,
      managedBackendStatus,
      managedInstallProgress,
      recents,
      rename,
      resolveConnection,
      retryManagedService,
      settings,
    ],
  );

  const sshLabel = pendingSsh?.label ?? '';
  const conflictLabel = pendingConflict?.label ?? '';
  return (
    <ConnectionContext.Provider value={value}>
      {children}
      <Dialog
        onOpenChange={(open) => {
          if (open || !pendingSsh) return;
          cancelledSsh.current.add(pendingSsh.status.session_id);
          void closeInfrastructureSshTransport(pendingSsh.targetId);
          setPendingSsh(undefined);
        }}
        open={Boolean(pendingSsh)}
      >
        <DialogContent className="max-h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t`Connect to ${sshLabel}`}</DialogTitle>
            <DialogDescription className="sr-only">
              {t`Answer the prompts from system OpenSSH.`}
            </DialogDescription>
          </DialogHeader>
          {pendingSsh?.status.prompt ? (
            <SshAuthentication
              prompt={pendingSsh.status.prompt}
              sessionId={pendingSsh.status.session_id}
            />
          ) : pendingSsh ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Spinner aria-hidden="true" /> {t`Connecting…`}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              onClick={() => {
                if (!pendingSsh) return;
                cancelledSsh.current.add(pendingSsh.status.session_id);
                void closeInfrastructureSshTransport(pendingSsh.targetId);
                setPendingSsh(undefined);
              }}
              type="button"
              variant="outline"
            >
              {t`Cancel`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        onOpenChange={(open) => {
          if (open || !pendingConflict) return;
          conflictChoice.current?.('cancelled');
        }}
        open={Boolean(pendingConflict)}
      >
        <DialogContent className="max-h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t`${agent} already on ${conflictLabel}`}</DialogTitle>
            <DialogDescription className="sr-only">
              {t`Choose whether to connect to the running ${agent} or replace it.`}
            </DialogDescription>
          </DialogHeader>
          {pendingConflict ? (
            <RemoteAgentConflict
              found={pendingConflict.found}
              label={pendingConflict.label}
              onChoice={(choice) => conflictChoice.current?.(choice)}
            />
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t`Agents started here stop when this Desktop closes unless the saved connection opted to keep them running.`}
          </p>
          <DialogFooter>
            <Button
              onClick={() => conflictChoice.current?.('cancelled')}
              type="button"
              variant="outline"
            >
              {t`Cancel`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ConnectionContext.Provider>
  );
}

// Provider and hook intentionally share one private context identity.
// oxlint-disable-next-line react/only-export-components
export function useConnectionSettings(): ConnectionContextValue {
  const value = useContext(ConnectionContext);
  if (!value) throw new Error('useConnectionSettings must be used inside ConnectionProvider');
  return value;
}

/** Whether this view is inside a connection (a bare component, as in a test, is not). */
// oxlint-disable-next-line react/only-export-components
export function useHasConnection(): boolean {
  return useContext(ConnectionContext) !== undefined;
}

/** Active connection scope when inside `ConnectionProvider`, or empty string in bare harnesses. */
// oxlint-disable-next-line react/only-export-components
export function useOptionalConnectionScope(): string {
  const value = useContext(ConnectionContext);
  return value ? connectionScope(value.settings) : '';
}

/** Whether this view belongs to an offline archive without network access. */
// oxlint-disable-next-line react/only-export-components
export function useOfflineArchive(): boolean {
  return useContext(ConnectionContext)?.readOnly === true;
}
