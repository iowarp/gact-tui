import { PROTOCOL_VERSION, TransportError, type ServiceStartFailure } from '@clio/core/v3';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { createRepository, type ConnectionSettings, type SavedConnection } from '@/lib/connection';
import {
  connectionIdentityKey,
  isSameConnectionIdentity,
  type ConnectionIdentityInput,
} from '@/lib/connection-scope';
import { ServiceVersionError } from '@/lib/service-version-error';
import { HISTORY_MODE_DETAIL, HISTORY_MODE_LABEL, isHistoryMode } from '@/lib/context-mode';
import { unavailableDefaultMarketplace } from '@/lib/default-marketplace-health';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  CONNECTION_PROBE_FAST_ATTEMPTS,
  CONNECTION_PROBE_POLL_MS,
  CONNECTION_PROBE_STARTING_MS,
  CONNECTION_PROBE_STARTING_MAX_MS,
  CONNECTION_PROBE_RETRIES,
  CONNECTION_PROBE_RETRY_BASE_MS,
  CONNECTION_PROBE_RETRY_MAX_MS,
  CONNECTION_PROBE_STALE_TIME_MS,
  CONNECTION_PROBE_TIMEOUT_MS,
} from '@/lib/runtime-limits';
import { ph, t } from '@lingui/core/macro';

export type ConnectionAvailabilityState = 'checking' | 'healthy' | 'degraded' | 'unavailable';

/** What was actually observed when a service could not be opened. */
export type UnavailableReason = 'no-answer' | 'timeout' | 'incompatible' | 'error' | 'failed';

export interface ConnectionAvailability {
  state: ConnectionAvailabilityState;
  label: string;
  detail: string;
  diagnostics?: string;
  /** Why an `unavailable` service cannot be opened. */
  reason?: UnavailableReason;
  /** The service answered but is still starting; it is re-checked with a capped backoff. */
  starting?: boolean;
  /** The service answered, but its start failed: it will not become ready until restarted. */
  startFailed?: boolean;
  /** When this service was first seen starting (epoch ms), for the re-check backoff. */
  startingSince?: number;
}

/** What a starting service is still bringing up, in words (`/v1/health` `starting`). */
const STARTING_ITEMS: Readonly<Record<string, string>> = {
  task_runtime: t`conversations and tasks`,
  marketplace: t`plugins`,
  agent: t`the agent`,
};

function startingDetail(items: readonly string[] | undefined): string {
  const named = (items ?? []).map((item) => STARTING_ITEMS[item] ?? item.replaceAll('_', ' '));
  return named.length
    ? t`Starting up: loading ${ph({ items: named.join(', ') })}. It opens by itself when it is ready.`
    : t`Starting up. It opens by itself when it is ready.`;
}

/**
 * Re-check a starting service after a quarter of the time it has been starting, between
 * one second and a few seconds: a quick start is noticed within a second, and a slow one
 * is not polled every second while readiness is still only delayed by a fraction.
 */
export function startingProbeInterval(startingForMs: number): number {
  return Math.min(
    CONNECTION_PROBE_STARTING_MAX_MS,
    Math.max(CONNECTION_PROBE_STARTING_MS, Math.round(startingForMs / 4)),
  );
}

/**
 * Re-probe quickly while a service has not answered yet, so a service started at the
 * same time as this page is noticed within a second; slow down after about two minutes
 * of silence. A starting service backs off (`startingProbeInterval`).
 */
export function connectionProbeInterval(query: {
  state: { data?: ConnectionAvailability; status: string; errorUpdateCount: number };
}): number {
  const { data, status, errorUpdateCount } = query.state;
  if (data?.starting) return startingProbeInterval(Date.now() - (data.startingSince ?? Date.now()));
  if (status === 'error' && errorUpdateCount < CONNECTION_PROBE_FAST_ATTEMPTS) {
    return CONNECTION_PROBE_STARTING_MS;
  }
  return CONNECTION_PROBE_POLL_MS;
}

export type ConnectionAvailabilityMap = Readonly<Record<string, ConnectionAvailability>>;

/** Nothing answered: say what that means and what to do, not just that it failed. */
export const NOT_REACHABLE_DETAIL = t`Nothing answered at this address yet. If the service was just started, this page connects by itself once it is up; otherwise start it or check the address.`;

const CHECKING_CONNECTION: ConnectionAvailability = {
  state: 'checking',
  label: t`Checking`,
  detail: t`Checking this service now.`,
};

export type ConnectionAvailabilityTarget =
  | string
  | Pick<ConnectionIdentityInput, 'endpoint' | 'infrastructure'>
  | undefined;

/**
 * Key for indexing availability maps and probe cache entries.
 * Non-infrastructure connections (and bare addresses) keep their legacy address
 * key so managed startup and local views share one probe; infrastructure
 * connections include `(targetId, serviceId)` so distinct SSH targets reusing
 * an address never inherit each other's availability or prior starting state.
 */
export function connectionAvailabilityId(target: ConnectionAvailabilityTarget): string {
  if (!target) return '';
  if (typeof target === 'string') return target;
  if (!target.infrastructure) return target.endpoint;
  return connectionIdentityKey({
    endpoint: target.endpoint,
    infrastructure: target.infrastructure,
  });
}

/** Return the latest probe result for a connection or bare address. */
export function connectionAvailability(
  availability: ConnectionAvailabilityMap,
  target: ConnectionAvailabilityTarget,
): ConnectionAvailability {
  return availability[connectionAvailabilityId(target)] ?? CHECKING_CONNECTION;
}

/** One probe per connection identity, shared by every view that shows its availability. */
export function connectionAvailabilityKey(target: ConnectionAvailabilityTarget) {
  if (!target || typeof target === 'string' || !target.infrastructure) {
    const endpoint = typeof target === 'string' ? target : (target?.endpoint ?? '');
    return queryKeys.key('connection-availability', endpoint);
  }
  return queryKeys.key(
    'connection-availability',
    target.endpoint,
    connectionAvailabilityId(target),
  );
}

/** Probe remembered services without changing the active connection. */
export function useConnectionAvailabilities(
  connections: readonly SavedConnection[],
): ConnectionAvailabilityMap {
  const { resolveConnection } = useConnectionSettings();
  const queryClient = useQueryClient();
  // `combine` is structurally shared, so the answers keep their identity until a
  // probe actually changes one and the menus reading them do not re-render per poll.
  const answers = useQueries({
    queries: connections.map((connection) => {
      const key = connectionAvailabilityKey(connection);
      return {
        queryKey: key,
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const resolved = await resolveConnection(connection);
          const previous = isSameConnectionIdentity(
            { endpoint: connection.endpoint, infrastructure: connection.infrastructure },
            { endpoint: resolved.endpoint, infrastructure: resolved.infrastructure },
          )
            ? queryClient.getQueryData<ConnectionAvailability>(key)
            : undefined;
          return probeConnection(resolved, signal, previous);
        },
        refetchInterval: connectionProbeInterval,
        retry: CONNECTION_PROBE_RETRIES,
        retryDelay: (attempt: number) =>
          Math.min(CONNECTION_PROBE_RETRY_BASE_MS * 2 ** attempt, CONNECTION_PROBE_RETRY_MAX_MS),
        staleTime: CONNECTION_PROBE_STALE_TIME_MS,
      };
    }),
    combine: (results) => results.map((query) => query.data ?? availabilityFromError(query.error)),
  });

  const fresh = useMemo(
    () =>
      connections.map((connection, index) => ({
        id: connectionAvailabilityId(connection),
        availability: answers[index] ?? CHECKING_CONNECTION,
      })),
    [connections, answers],
  );
  // A re-probe of a service that never answered clears the query's error, so
  // keep showing the last settled answer instead of flashing back to Checking.
  const [settled, setSettled] = useState<ConnectionAvailabilityMap>({});
  const activeIds = new Set(fresh.map(({ id }) => id));
  const hasStaleSettled = Object.keys(settled).some((id) => !activeIds.has(id));
  const changed = fresh.filter(
    ({ id, availability }) =>
      !isChecking(availability) && !sameAvailability(settled[id], availability),
  );
  if (hasStaleSettled || changed.length > 0) {
    const next: Record<string, ConnectionAvailability> = {};
    for (const id of activeIds) {
      if (settled[id]) next[id] = settled[id];
    }
    for (const { id, availability } of changed) {
      next[id] = availability;
    }
    setSettled(next);
  }
  return useMemo(
    () =>
      Object.fromEntries(
        fresh.map(({ id, availability }) => [
          id,
          isChecking(availability) ? (settled[id] ?? availability) : availability,
        ]),
      ),
    [fresh, settled],
  );
}

/**
 * Probe a service: its protocol versions, then its health. While the previous answer
 * was "starting", the versions are already known compatible, so only health is read.
 */
export async function probeConnection(
  settings: ConnectionSettings,
  signal: AbortSignal,
  previous?: ConnectionAvailability,
): Promise<ConnectionAvailability> {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  signal.addEventListener('abort', forwardAbort, { once: true });
  const timeout = globalThis.setTimeout(() => controller.abort(), CONNECTION_PROBE_TIMEOUT_MS);
  const wasStarting = previous?.starting === true;

  try {
    const repository = createRepository(settings);
    if (!wasStarting) {
      const capabilities = await repository.capabilities(controller.signal);
      if (!capabilities.gact_versions.includes(PROTOCOL_VERSION)) {
        return unavailableFromError(
          new ServiceVersionError(PROTOCOL_VERSION, capabilities.gact_versions),
        );
      }
    }

    try {
      const health = await repository.serviceHealth(controller.signal);
      if (health.readiness === 'failed') return failedStart(health.failure);
      if (health.readiness === 'starting') {
        return {
          state: 'checking',
          label: t`Starting`,
          detail: startingDetail(health.starting),
          starting: true,
          startingSince: (wasStarting ? previous?.startingSince : undefined) ?? Date.now(),
        };
      }
      if (health.healthy && isHistoryMode(health)) {
        return { state: 'degraded', label: HISTORY_MODE_LABEL, detail: HISTORY_MODE_DETAIL };
      }
      const defaultAgents = unavailableDefaultMarketplace(health);
      if (health.healthy && defaultAgents) {
        return { state: 'degraded', label: t`Limited`, detail: defaultAgents.text };
      }
      return health.healthy
        ? { state: 'healthy', label: t`Ready`, detail: t`Service is available.` }
        : {
            state: 'degraded',
            label: t`Limited`,
            detail: health.overall_status || t`Service is available with limitations.`,
          };
    } catch (error) {
      rethrowCancelledProbe(error, signal, controller.signal);
      // Without a capabilities read this run, nothing proves the service is reachable.
      if (wasStarting) throw error;
      // A compatible capabilities response already proves the service is reachable.
      return {
        state: 'degraded',
        label: t`Limited`,
        detail: t`The service responded, but its health status could not be verified.`,
      };
    }
  } catch (error) {
    rethrowCancelledProbe(error, signal, controller.signal);
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
    signal.removeEventListener('abort', forwardAbort);
  }
}

/** The service's own words when it gives no reason for a failed start. */
export const FAILED_START_DETAIL = t`The service could not start its conversations and tasks. Restart it; if this repeats, its log has the cause.`;

/**
 * A service whose start failed (`/v1/health` `readiness: failed`). It will not become
 * ready by itself, so it is not waited on: the person reads the service's own message,
 * which names the fix; the reason token stays in the technical details.
 */
export function failedStart(failure: ServiceStartFailure | undefined): ConnectionAvailability {
  return {
    state: 'unavailable',
    label: t`Can't start`,
    detail: failure?.message || FAILED_START_DETAIL,
    diagnostics: failure?.reason ? JSON.stringify({ reason: failure.reason }, null, 2) : undefined,
    reason: 'failed',
    startFailed: true,
  };
}

/** The probe gave up waiting: something may be listening, but it did not answer. */
export class ServiceTimeoutError extends Error {
  constructor() {
    super(t`The service did not respond in time.`);
    this.name = 'ServiceTimeoutError';
  }
}

function rethrowCancelledProbe(
  error: unknown,
  requestSignal: AbortSignal,
  probeSignal: AbortSignal,
): void {
  if (requestSignal.aborted) throw error;
  if (probeSignal.aborted) throw new ServiceTimeoutError();
}

/** Not answered yet. Compared by value: structural sharing may copy the object. */
function isChecking(availability: ConnectionAvailability): boolean {
  return sameAvailability(CHECKING_CONNECTION, availability) && !availability.starting;
}

function sameAvailability(
  left: ConnectionAvailability | undefined,
  right: ConnectionAvailability,
): boolean {
  return (
    left?.state === right.state &&
    left.label === right.label &&
    left.detail === right.detail &&
    left.diagnostics === right.diagnostics &&
    left.reason === right.reason &&
    left.starting === right.starting &&
    left.startFailed === right.startFailed
  );
}

function availabilityFromError(error: unknown): ConnectionAvailability {
  if (!error || (error instanceof Error && error.name === 'AbortError')) {
    return CHECKING_CONNECTION;
  }
  return unavailableFromError(error);
}

const INTERNAL_EXCEPTIONS: ReadonlySet<string> = new Set([
  'TypeError',
  'ReferenceError',
  'RangeError',
  'SyntaxError',
]);

/** The plain reason shown for a connection that failed on an unexpected exception. */
export const UNEXPECTED_CONNECT_ERROR = 'unexpected error';

/**
 * A programming exception raised while connecting (for example a missing desktop
 * bridge), as `Name: message` for technical details. It is never the reason a person
 * reads; domain failures return undefined.
 */
export function internalException(error: unknown): string | undefined {
  if (!(error instanceof Error) || !INTERNAL_EXCEPTIONS.has(error.name)) return undefined;
  return `${error.name}: ${error.message}`;
}

/**
 * An unavailable service, labelled by what actually happened: nothing answered, it did
 * not answer in time, it is a different version, or it answered with an error. The
 * primary text stays plain; protocol versions and raw errors go to `diagnostics`.
 */
export function unavailableFromError(error: unknown): ConnectionAvailability {
  if (error instanceof TransportError && error.code === 'network_unavailable') {
    return {
      state: 'unavailable',
      label: t`Not reachable`,
      detail: NOT_REACHABLE_DETAIL,
      reason: 'no-answer',
    };
  }
  if (error instanceof ServiceTimeoutError) {
    return {
      state: 'unavailable',
      label: t`Not responding`,
      detail: error.message,
      reason: 'timeout',
    };
  }
  if (error instanceof ServiceVersionError) {
    return {
      state: 'unavailable',
      label: t`Incompatible`,
      detail: error.message,
      diagnostics: JSON.stringify(error.details, null, 2),
      reason: 'incompatible',
    };
  }
  if (error instanceof TransportError && error.code === 'incompatible_capabilities') {
    return {
      state: 'unavailable',
      label: t`Incompatible`,
      detail: new ServiceVersionError(PROTOCOL_VERSION, []).message,
      diagnostics: JSON.stringify({ message: error.message, details: error.details }, null, 2),
      reason: 'incompatible',
    };
  }
  if (error instanceof TransportError && error.status !== undefined) {
    return {
      state: 'unavailable',
      label: t`Service error`,
      detail: error.message || t`The service reported an error.`,
      diagnostics: JSON.stringify(
        { status: error.status, code: error.code, details: error.details },
        null,
        2,
      ),
      reason: 'error',
    };
  }
  const internal = internalException(error);
  if (internal) {
    return {
      state: 'unavailable',
      label: t`Not available`,
      detail: UNEXPECTED_CONNECT_ERROR,
      diagnostics: internal,
      reason: 'failed',
    };
  }
  return {
    state: 'unavailable',
    label: t`Not available`,
    detail: error instanceof Error && error.message ? error.message : NOT_REACHABLE_DETAIL,
    diagnostics:
      error instanceof TransportError && error.details
        ? JSON.stringify(error.details, null, 2)
        : undefined,
    reason: 'failed',
  };
}
