import type { InfrastructureTarget } from '@clio/core/v3';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  createRepository,
  normalizeEndpoint,
  type ConnectionSettings,
  type SavedConnection,
} from '@/lib/connection';
import { connectionIdentityKey, isManagedLocalConnection } from '@/lib/connection-scope';
import { vocab } from '@/lib/brand-vocabulary';
import { infrastructureTargetName } from '@/lib/infrastructure-target-name';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  connectionAvailability,
  connectionAvailabilityKey,
  connectionProbeInterval,
  probeConnection,
  useConnectionAvailabilities,
  type ConnectionAvailability,
} from '@/hooks/use-connection-availability';
import { t } from '@lingui/core/macro';

export type KnownConnectionSource = 'recent' | 'managed' | 'infrastructure';

export interface KnownConnection extends SavedConnection {
  source: KnownConnectionSource;
  availability: ConnectionAvailability;
  /**
   * Only ever set for the `managed` source: the desktop supervisor hands out
   * a fresh bearer token per launch, so (unlike a `recent` entry, whose
   * token lives in secure storage, keyed by endpoint) it has to travel with
   * this synthesized row instead of being looked up.
   */
  token?: string;
}

export interface ManagedConnectionContext {
  managedConnection?: ConnectionSettings;
  managedConnectionReady: boolean;
}

function normalizedEndpointOrRaw(endpoint: string): string {
  try {
    return normalizeEndpoint(endpoint);
  } catch {
    return endpoint;
  }
}

/**
 * Stable row identity for a KnownConnection, distinguishing managed local,
 * direct/manual, and distinct infrastructure targets even when they share an
 * endpoint, while remaining stable across relabels and discovery-to-recent saves.
 */
export function knownConnectionKey(
  connection: Pick<KnownConnection, 'endpoint' | 'infrastructure' | 'source'>,
): string {
  const identity = connectionIdentityKey({
    endpoint: normalizedEndpointOrRaw(connection.endpoint),
    infrastructure: connection.infrastructure,
  });
  return connection.source === 'managed' ? `managed:${identity}` : identity;
}

/**
 * Whether a KnownConnection row represents the given ConnectionSettings target
 * (active settings, connect attempt variables, or auto-connect candidate).
 */
export function matchesKnownConnection(
  connection: Pick<KnownConnection, 'endpoint' | 'infrastructure' | 'source' | 'token'>,
  target: ConnectionSettings | undefined,
  managed?: ManagedConnectionContext,
): boolean {
  if (!target) return false;
  const targetEndpoint = normalizedEndpointOrRaw(target.endpoint);
  if (normalizedEndpointOrRaw(connection.endpoint) !== targetEndpoint) return false;
  if (
    connection.infrastructure?.targetId !== target.infrastructure?.targetId ||
    connection.infrastructure?.serviceId !== target.infrastructure?.serviceId
  ) {
    return false;
  }
  if (managed) {
    const targetIsManaged = isManagedLocalConnection(
      { ...target, endpoint: targetEndpoint },
      managed.managedConnection,
      managed.managedConnectionReady,
    );
    if (connection.source === 'managed') return targetIsManaged;
    if (targetIsManaged) return false;
  } else if (connection.source === 'managed' && connection.token !== undefined) {
    return target.token === connection.token;
  }
  return true;
}

const MANAGED_STARTING: ConnectionAvailability = {
  state: 'checking',
  label: t`Starting`,
  detail: t`Starting the local service.`,
  starting: true,
};

/**
 * The managed row is Ready only once the service itself reports readiness, not when the
 * supervisor first sees it answer: until then it is Starting with what it is loading.
 */
function managedRowAvailability(
  supervisorReady: boolean,
  probed: ConnectionAvailability | undefined,
  probeFailed: boolean,
): ConnectionAvailability {
  if (!supervisorReady) return MANAGED_STARTING;
  if (probed?.starting) return probed;
  if (probed?.state === 'healthy') {
    return { state: 'healthy', label: t`Ready`, detail: t`Running on this computer.` };
  }
  if (probed) return probed;
  return probeFailed
    ? { state: 'checking', label: t`Checking`, detail: t`Checking the local service.` }
    : MANAGED_STARTING;
}

const CONNECTED_TRANSPORT_STATES: ReadonlySet<InfrastructureTarget['transport_state']> = new Set([
  'connected',
]);

// Module-level so the memoized list below reads constants, not the translation runtime.
const THIS_COMPUTER = t`This computer`;
const THIS_DEVICE = t`This device`;

function runningOn(label: string): ConnectionAvailability {
  return { state: 'healthy', label: t`Ready`, detail: t`Running on ${label}.` };
}

/**
 * Shared service inventory for opening, switching and managing connections: every CLIO the
 * person can click without typing an address, ahead of the manual
 * "Connect by address" form. Three real sources, no invented discovery:
 *
 * - `recent`: `recents` from `ConnectionProvider` (localStorage
 *   `clio.recent-connections`) with their existing live probe
 *   (`useConnectionAvailabilities`) — unchanged from before this hook.
 * - `managed`: the desktop-managed local service, once
 *   `ConnectionProvider` has resolved it. It is deliberately absent from
 *   `recents` (see that provider's `connect`), so it is synthesized here
 *   instead of probed — its state is already known from the boot handshake,
 *   not re-fetched over HTTP.
 * - `infrastructure`: CLIOs already deployed through Infrastructure that
 *   this device can currently reach — targets whose `transport_state` is
 *   already `'connected'` (attaching a NEW SSH transport is an action, not
 *   a passive listing, so a target requiring reauthentication is left for
 *   the Infrastructure page instead of prompted here). Read through the
 *   SAME controller repository `resolveConnection`'s infrastructure branch
 *   already talks to.
 *
 * No fourth "local services this device happens to be running" source: the
 * brief for it exists, but no discovery API exists to back it (Tauri exposes
 * only the ONE supervised local service, already covered by `managed`).
 */
export function useKnownConnections(): readonly KnownConnection[] {
  const { recents, managedConnection, managedConnectionReady, managedLabel } =
    useConnectionSettings();
  const recentAvailabilities = useConnectionAvailabilities(recents);
  const desktop = inTauri();

  // The supervisor reports the service ready once it answers, before its task runtime
  // is (#739 B1). Probe `/v1/health` until it reports ready; then stop polling. It shares
  // the address's availability probe, so the CLIO menu does not probe it a second time.
  const queryClient = useQueryClient();
  const managedKey = connectionAvailabilityKey(managedConnection?.endpoint);
  const managedProbe = useQuery({
    enabled: desktop && managedConnectionReady && Boolean(managedConnection),
    queryKey: managedKey,
    queryFn: ({ signal }) =>
      probeConnection(
        managedConnection!,
        signal,
        queryClient.getQueryData<ConnectionAvailability>(managedKey),
      ),
    refetchInterval: (query) =>
      query.state.data && !query.state.data.starting ? false : connectionProbeInterval(query),
  });
  const managedAvailability = managedProbe.data;
  const managedProbeFailed = managedProbe.isError;

  const controllerRepository = useMemo(
    () => (desktop && managedConnection ? createRepository(managedConnection) : undefined),
    [desktop, managedConnection],
  );

  const targetsQuery = useQuery({
    enabled: Boolean(controllerRepository),
    // Matches `managed-services.tsx`'s own key shape for this same read — a
    // plain literal, not the shared `queryKeys` registry (that registry does
    // not carry infrastructure's own namespaces; this hook follows the
    // existing precedent rather than invent a second convention).
    queryKey: ['infrastructure-targets', managedConnection?.endpoint],
    queryFn: ({ signal }) => controllerRepository!.infrastructureTargets(signal),
    staleTime: 30_000,
  });

  const connectedTargets = useMemo(
    () =>
      (targetsQuery.data ?? []).filter((target) =>
        CONNECTED_TRANSPORT_STATES.has(target.transport_state),
      ),
    [targetsQuery.data],
  );

  const catalogQueries = useQueries({
    queries: connectedTargets.map((target) => ({
      enabled: Boolean(controllerRepository),
      queryKey: ['managed-service-catalog', managedConnection?.endpoint, target.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        controllerRepository!.managedServiceCatalog(target.id, signal),
      staleTime: 30_000,
    })),
  });

  return useMemo(() => {
    const recentConnections: KnownConnection[] = recents.map((recent) => ({
      ...recent,
      source: 'recent',
      availability: connectionAvailability(recentAvailabilities, recent),
    }));

    const managed: KnownConnection[] = [];
    if (desktop && managedConnection) {
      managed.push({
        endpoint: managedConnection.endpoint,
        token: managedConnection.token,
        label: managedLabel ?? THIS_COMPUTER,
        location: THIS_DEVICE,
        source: 'managed',
        availability: managedRowAvailability(
          managedConnectionReady,
          managedAvailability,
          managedProbeFailed,
        ),
      });
    }

    const infrastructure: KnownConnection[] = [];
    const knownInfraTargetIds = new Set(
      recentConnections
        .map((connection) => connection.infrastructure?.targetId)
        .filter((id): id is string => Boolean(id)),
    );
    const managedNormalizedEndpoint =
      desktop && managedConnection
        ? normalizedEndpointOrRaw(managedConnection.endpoint)
        : undefined;
    connectedTargets.forEach((target, index) => {
      const catalog = catalogQueries[index]?.data;
      const service = catalog?.services.find((candidate) => candidate.id === 'clio_agent');
      if (!service || service.state !== 'running' || !service.connection_url) return;
      if (knownInfraTargetIds.has(target.id)) return;
      if (
        target.id === 'local' &&
        managedNormalizedEndpoint !== undefined &&
        normalizedEndpointOrRaw(service.connection_url) === managedNormalizedEndpoint
      ) {
        return;
      }
      knownInfraTargetIds.add(target.id);
      infrastructure.push({
        endpoint: service.connection_url,
        label: vocab.agent,
        location: infrastructureTargetName(target),
        infrastructure: { targetId: target.id, serviceId: 'clio_agent' },
        source: 'infrastructure',
        availability: runningOn(infrastructureTargetName(target)),
      });
    });

    return [...recentConnections, ...managed, ...infrastructure];
  }, [
    catalogQueries,
    connectedTargets,
    desktop,
    managedConnection,
    managedAvailability,
    managedConnectionReady,
    managedLabel,
    managedProbeFailed,
    recentAvailabilities,
    recents,
  ]);
}
