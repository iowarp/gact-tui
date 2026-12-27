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
  defaultEndpoint,
  InfrastructureTargetGoneError,
  normalizeEndpoint,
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
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
  resolveConnection: (settings: ConnectionSettings) => Promise<ConnectionSettings>;
  connect: (settings: ConnectionSettings) => Promise<void>;
  forget: (endpoint: string) => Promise<void>;
  /**
   * Give a known service a new name: the managed local service keeps its own
   * name; any other service is remembered (saved if it was only discovered).
   * Returns `{ ok: false, error }` when another saved agent already uses that
   * address so the caller can surface the refusal without mutating the other row.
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
  const currentSettingsRef = useRef(settings);
  useLayoutEffect(() => {
    currentSettingsRef.current = settings;
  }, [settings]);
  const getCurrentSettings = useCallback(() => currentSettingsRef.current, []);

  const value = useMemo<ConnectionContextValue>(
    () => ({
      settings,
      getCurrentSettings,
      readOnly: false,
      recents,
      credentialsReady: true,
      managedConnectionReady: true,
      isManagedConnection: true,
      managedConnection: { endpoint, label },
      managedLabel: label,
      resolveConnection: async (candidate) => candidate,
      connect: async (next) => {
        currentSettingsRef.current = next;
        setSettings(next);
        setRecents((current) => {
          const filtered = current.filter((item) => item.endpoint !== next.endpoint);
          return [
            {
              endpoint: next.endpoint,
              label: next.label,
              location: next.location,
              infrastructure: next.infrastructure,
            },
            ...filtered,
          ];
        });
        onConnect?.(next);
      },
      forget: async (targetEndpoint) => {
        setRecents((current) => current.filter((item) => item.endpoint !== targetEndpoint));
      },
      rename: (connection, nextLabel) => {
        const trimmed = nextLabel.trim();
        if (!trimmed) return { ok: true };
        const conflict = recents.find(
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
        setRecents((current) =>
          current.map((item) =>
            sameSavedConnection(item, connection) ? { ...item, label: trimmed } : item,
          ),
        );
        return { ok: true };
      },
    }),
    [endpoint, getCurrentSettings, label, onConnect, recents, settings],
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
        managedConnectionReady: true,
        isManagedConnection: false,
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
  const [settings, setSettings] = useState<ConnectionSettings>(() => ({
    endpoint: recents[0]?.endpoint ?? defaultEndpoint(),
    label: recents[0]?.label,
    location: recents[0]?.location,
    infrastructure: recents[0]?.infrastructure,
  }));
  const currentSettingsRef = useRef(settings);
  const endpointIdentityRef = useRef<Map<string, string>>(
    new Map([[normalizeEndpoint(settings.endpoint), connectionIdentityKey(settings)]]),
  );
  useLayoutEffect(() => {
    currentSettingsRef.current = settings;
  }, [settings]);
  const getCurrentSettings = useCallback(() => currentSettingsRef.current, []);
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

  const clearForeignEndpointSidebarQueries = useCallback(
    async (next: ConnectionSettings) => {
      const endpoint = normalizeEndpoint(next.endpoint);
      const nextIdentity = connectionIdentityKey({ ...next, endpoint });
      const lastIdentity = endpointIdentityRef.current.get(endpoint);
      if (lastIdentity === undefined || lastIdentity === nextIdentity) return;
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.key('workspaces', endpoint) }),
        queryClient.cancelQueries({ queryKey: queryKeys.key('session-pages', endpoint) }),
        queryClient.cancelQueries({ queryKey: queryKeys.key('sessions', endpoint) }),
      ]);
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
              throw new Error(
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
          throw new Error(t`SSH authentication timed out for ${ph({ host: confirmed.label })}.`);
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
                if (port > 65535) throw new Error(t`Choose a lower port to start another agent.`);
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
                throw new Error(t`Connecting to ${ph({ host: confirmed.label })} was cancelled.`);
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
          throw new Error(
            t`The managed ${agent} service is not running on ${ph({ host: confirmed.label })}.`,
          );
        }
        next = {
          ...next,
          endpoint: service.connection_url,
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
      const token = await readConnectionCredential(endpoint);
      return { ...normalized, token };
    },
    [isManagedConnection, managedConnection, managedConnectionReady, settings],
  );

  const connect = useCallback(
    async (next: ConnectionSettings): Promise<void> => {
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
      // Persist credentials before mutating active identity, caches, or state so a
      // rejected credential store leaves the currently active connection intact.
      if (normalized.token && !managed) {
        await storeConnectionCredential(endpoint, normalized.token);
      }
      // Update the live identity ref synchronously before clearing foreign endpoint
      // caches so in-flight snapshot timers/teardowns stop for the previous identity.
      currentSettingsRef.current = normalized;
      await clearForeignEndpointSidebarQueries(normalized);
      endpointIdentityRef.current.set(endpoint, connectionIdentityKey(normalized));
      setCredentialError(undefined);
      setSettings(normalized);
      // The supervisor owns the managed address and its token for this launch only;
      // recording it would evict remembered remote endpoints from the saved list.
      // Its name is kept on its own.
      if (managed) {
        if (normalized.label) {
          localStorage.setItem(MANAGED_LABEL_KEY, normalized.label);
          setManagedLabel(normalized.label);
        }
        return;
      }
      const nextRecents = [
        {
          endpoint,
          label: normalized.label,
          location: normalized.location,
          infrastructure: normalized.infrastructure,
        },
        ...recentsRef.current.filter((item) => normalizedEndpointOrRaw(item.endpoint) !== endpoint),
      ].slice(0, RECENT_CONNECTIONS_LIMIT);
      recentsRef.current = nextRecents;
      localStorage.setItem(RECENT_CONNECTIONS_KEY, JSON.stringify(nextRecents));
      setRecents(nextRecents);
    },
    [clearForeignEndpointSidebarQueries, managedConnection, managedConnectionReady],
  );

  const rename = useCallback(
    (
      connection: SavedConnection & { source?: string },
      label: string,
    ): RenameConnectionResult => {
      const endpoint = normalizeEndpoint(connection.endpoint);
      const name = label.trim();
      if (!name) return { ok: true };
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
        localStorage.setItem(MANAGED_LABEL_KEY, name);
        setManagedLabel(name);
        return { ok: true };
      }
      const existingAtEndpoint = recentsRef.current.find(
        (item) => normalizedEndpointOrRaw(item.endpoint) === endpoint,
      );
      if (existingAtEndpoint && !sameSavedConnection(existingAtEndpoint, connection)) {
        return {
          ok: false,
          error: t`Another saved agent already uses this address. Remove it or connect to this one first.`,
        };
      }
      const currentRecents = recentsRef.current;
      let nextRecents: SavedConnection[];
      if (existingAtEndpoint) {
        nextRecents = currentRecents.map((item) =>
          sameSavedConnection(item, connection) ? { ...item, label: name } : item,
        );
      } else {
        // A reload opens the first remembered connection, so a newly added one goes
        // after the active connection instead of taking its place.
        const active: SavedConnection[] =
          !activeIsManaged &&
          endpoint !== activeEndpoint &&
          currentRecents[0] &&
          sameSavedConnection(currentRecents[0], activeSettings)
            ? [currentRecents[0]]
            : [];
        const activeEndpointOccupiedByOther = currentRecents.some(
          (item) =>
            normalizedEndpointOrRaw(item.endpoint) === activeEndpoint &&
            !sameSavedConnection(item, activeSettings),
        );
        if (
          !active.length &&
          endpoint !== activeEndpoint &&
          !activeIsManaged &&
          !activeEndpointOccupiedByOther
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
      recentsRef.current = nextRecents;
      localStorage.setItem(RECENT_CONNECTIONS_KEY, JSON.stringify(nextRecents));
      setRecents(nextRecents);
      setSettings((current) => {
        if (normalizedEndpointOrRaw(current.endpoint) !== endpoint) return current;
        const currentIsManaged = isManagedLocalConnection(
          current,
          managedConnection,
          managedConnectionReady,
        );
        if (currentIsManaged) return current;
        if (
          current.infrastructure?.targetId !== connection.infrastructure?.targetId ||
          current.infrastructure?.serviceId !== connection.infrastructure?.serviceId
        ) {
          return current;
        }
        return { ...current, label: name };
      });
      return { ok: true };
    },
    [managedConnection, managedConnectionReady, managedEndpoint],
  );

  const forget = useCallback(async (endpoint: string): Promise<void> => {
    const normalizedEndpoint = normalizeEndpoint(endpoint);
    await deleteConnectionCredential(normalizedEndpoint);
    const nextRecents = recentsRef.current.filter(
      (item) => normalizedEndpointOrRaw(item.endpoint) !== normalizedEndpoint,
    );
    recentsRef.current = nextRecents;
    localStorage.setItem(RECENT_CONNECTIONS_KEY, JSON.stringify(nextRecents));
    setRecents(nextRecents);
  }, []);

  const value = useMemo<ConnectionContextValue>(
    () => ({
      settings,
      getCurrentSettings,
      recents,
      credentialsReady,
      managedConnectionReady,
      isManagedConnection,
      managedBackendStatus,
      managedInstallProgress,
      managedConnection,
      managedLabel,
      credentialError,
      retryManagedService,
      resolveConnection,
      connect,
      forget,
      rename,
    }),
    [
      connect,
      credentialError,
      credentialsReady,
      forget,
      getCurrentSettings,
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
