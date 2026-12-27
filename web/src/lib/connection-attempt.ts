import { TransportError } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  matchesKnownConnection,
  type KnownConnection,
  type ManagedConnectionContext,
} from '@/hooks/use-known-connections';
import {
  probeConnection,
  ServiceTimeoutError,
  unavailableFromError,
  type ConnectionAvailability,
  type UnavailableReason,
} from '@/hooks/use-connection-availability';
import { normalizeEndpoint, type ConnectionSettings } from '@/lib/connection';
import { queryKeys } from '@/lib/query-keys';
import {
  CONNECTION_PROBE_TIMEOUT_MS,
  CONNECTION_RETRY_MAX_MS,
  CONNECTION_RETRY_MIN_MS,
  CONNECTION_WAIT_FOR_START_MS,
  QUERY_RETRY_COUNT,
  STARTING_READ_RETRIES,
  STARTING_READ_WAIT_MS,
} from '@/lib/runtime-limits';
import { ph, t } from '@lingui/core/macro';

/** The connect attempt as the page's mutation exposes it. */
export interface ConnectAttempt {
  isError: boolean;
  isPending: boolean;
  error: Error | null;
  variables?: ConnectionSettings;
  submittedAt: number;
  mutate: (settings: ConnectionSettings) => void;
}

function attemptedEndpoint(attempt: ConnectAttempt): string | undefined {
  if (!attempt.variables) return undefined;
  try {
    return normalizeEndpoint(attempt.variables.endpoint);
  } catch {
    return undefined;
  }
}

function reachable(availability: ConnectionAvailability | undefined): boolean {
  return availability?.state === 'healthy' || availability?.state === 'degraded';
}

/** A service that neither answers nor reports it is starting: it cannot be opened yet. */
export function availabilityFailed(availability: ConnectionAvailability | undefined): boolean {
  return availability?.state === 'unavailable' && !availability.starting;
}

/**
 * A row's badge after a connect attempt. A failed attempt is the row's state only until
 * the background probe has news: a service that answers (or reports it is starting)
 * shows that, not the older failure.
 */
export function availabilityAfterAttempt(
  connection: KnownConnection,
  attempt: ConnectAttempt,
  managed?: ManagedConnectionContext,
): ConnectionAvailability {
  if (!attempt.isError || !matchesKnownConnection(connection, attempt.variables, managed)) {
    return connection.availability;
  }
  if (
    reachable(connection.availability) ||
    (connection.availability.starting && !serviceStartFailed(attempt.error))
  ) {
    return connection.availability;
  }
  return unavailableFromError(attempt.error);
}

/** The connect attempt's error, when that attempt was for this service. */
export function attemptErrorFor(
  connection: KnownConnection,
  attempt: ConnectAttempt,
  managed?: ManagedConnectionContext,
): Error | undefined {
  return attempt.isError && matchesKnownConnection(connection, attempt.variables, managed)
    ? (attempt.error ?? undefined)
    : undefined;
}

/** Nothing answered at the address, as opposed to a service that answered with a refusal. */
export function noAnswer(error: Error | null | undefined): boolean {
  return error instanceof TransportError && error.code === 'network_unavailable';
}

/**
 * The request never reached the agent, in the browser or through the Desktop host. The
 * connection line already reports this, so a surface shouldn't add its own error for it.
 */
export function serviceUnreachable(error: Error | null | undefined): boolean {
  return (
    noAnswer(error) ||
    (error instanceof TransportError &&
      error.status === undefined &&
      error.code === 'native_transport_failed')
  );
}

/**
 * A failed service row's one line: the cause that was actually observed, in plain words.
 * "No answer" is only a network failure and names the address, since the row leads with
 * the agent's name; version numbers stay in the diagnostics. When the attempt's own error
 * line below the list already says why (a refused token, an incompatible version), the
 * row keeps to "Can't connect".
 */
export function knownServiceFailure(
  connection: KnownConnection,
  availability: ConnectionAvailability,
  attempt: ConnectAttempt,
  managed?: ManagedConnectionContext,
): string {
  const error = attemptErrorFor(connection, attempt, managed);
  if (error && !noAnswer(error)) return t`Can't connect`;
  const reason: UnavailableReason = availability.reason ?? 'failed';
  switch (reason) {
    case 'no-answer':
      return t`Can't connect: no answer from ${ph({ host: hostOf(connection.endpoint) })}`;
    case 'timeout':
      return t`Can't connect: no response in time`;
    case 'incompatible':
      return t`Can't connect: incompatible version`;
    case 'error':
      return t`Can't connect: the service reported an error`;
    default:
      return t`Can't connect: ${ph({ cause: availability.detail })}`;
  }
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

function reportedReadiness(details: unknown): unknown {
  return details && typeof details === 'object'
    ? (details as { readiness?: unknown }).readiness
    : undefined;
}

/**
 * The service answered that its startup failed (`task_runtime_unavailable`,
 * `details.readiness: "failed"`): it will not become ready until restarted.
 */
export function serviceStartFailed(error: Error | null | undefined): boolean {
  if (!(error instanceof TransportError)) return false;
  return reportedReadiness(error.details) === 'failed' || error.code === 'task_runtime_unavailable';
}

/**
 * The service answered with confirmed runtime startup evidence: a `/v1/*` error with
 * `code: "task_runtime_starting"` or `details.readiness: "starting"`. A bare HTTP 503
 * (for example from a reverse proxy or outage) without runtime evidence is not startup,
 * and a failure (`task_runtime_unavailable`, `details.readiness: "failed"`) is never a start.
 */
export function serviceStillStarting(error: Error | null | undefined): boolean {
  if (!(error instanceof TransportError)) return false;
  if (serviceStartFailed(error)) return false;
  return error.code === 'task_runtime_starting' || reportedReadiness(error.details) === 'starting';
}

/**
 * Positive `Retry-After` delay (ms) reported on a `TransportError`, excluding definitive
 * startup failures (`serviceStartFailed`). Used as a floor so ordinary refusals still
 * honor server retry guidance without inheriting startup-only retry budgets or skipping backoff.
 */
export function explicitRetryAfterMs(error: unknown): number | undefined {
  if (!(error instanceof TransportError) || serviceStartFailed(error)) return undefined;
  if (
    typeof error.retryAfterMs !== 'number' ||
    !Number.isFinite(error.retryAfterMs) ||
    error.retryAfterMs <= 0
  ) {
    return undefined;
  }
  return error.retryAfterMs;
}

/**
 * Explicit retry delay asked for by a confirmed still-starting service (`task_runtime_starting`
 * or `details.readiness: "starting"` with a positive `Retry-After` header or `retry_after_s`).
 * Returns `undefined` for genuine failures, generic/proxy errors, and starting responses that
 * named no retry delay.
 */
export function startupRetryAfterMs(error: unknown): number | undefined {
  if (!serviceStillStarting(error instanceof Error ? error : undefined)) return undefined;
  const retryAfterMs = explicitRetryAfterMs(error);
  return retryAfterMs !== undefined ? Math.max(CONNECTION_RETRY_MIN_MS, retryAfterMs) : undefined;
}

/**
 * Delay before automatic connect retry number `retry` (0-based): honors an explicit
 * positive `Retry-After` without exponential drift (floored at `CONNECTION_RETRY_MIN_MS`),
 * otherwise backs off from 250 ms doubling to 2 s.
 */
export function connectRetryDelayMs(retry: number, retryAfterMs?: number): number {
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.max(CONNECTION_RETRY_MIN_MS, retryAfterMs);
  }
  return Math.min(
    CONNECTION_RETRY_MAX_MS,
    CONNECTION_RETRY_MIN_MS * 2 ** Math.max(0, retry),
  );
}

/**
 * Whether a read refused because the service is still starting (503 `task_runtime_starting`)
 * remains within its startup wait window (`STARTING_READ_WAIT_MS`). Keeps the ~3 minute
 * coverage intact when the server requests a 1 s `Retry-After` instead of the 2 s ceiling.
 */
export function shouldRetryStartingRead(failures: number, error: unknown): boolean {
  if (!(error instanceof Error) || !serviceStillStarting(error)) return false;
  const hintMs = startupRetryAfterMs(error);
  const limit =
    hintMs !== undefined
      ? Math.max(QUERY_RETRY_COUNT, Math.ceil(STARTING_READ_WAIT_MS / hintMs))
      : STARTING_READ_RETRIES;
  return failures < limit;
}

/**
 * Default retry for reads: a service still starting is waited out across the startup
 * window, so lists fill in by themselves after a restart; any other failure gets the
 * ordinary single retry.
 */
export function retryRead(failures: number, error: Error): boolean {
  if (serviceStartFailed(error)) return false;
  return serviceStillStarting(error)
    ? shouldRetryStartingRead(failures, error)
    : failures < QUERY_RETRY_COUNT;
}

/**
 * Delay before retrying a read: confirmed startup honors explicit `Retry-After` without
 * drift; ordinary reads use normal backoff floored by any explicit server `Retry-After`
 * so they never poll sooner than instructed.
 */
export function readRetryDelayMs(failures: number, error: Error): number {
  if (serviceStillStarting(error)) {
    return connectRetryDelayMs(failures, (error as TransportError).retryAfterMs);
  }
  const backoff = Math.min(1_000 * 2 ** failures, 30_000);
  const retryAfterMs = explicitRetryAfterMs(error);
  return retryAfterMs !== undefined ? Math.max(backoff, retryAfterMs) : backoff;
}

/**
 * One run of automatic retries. Retries resend the failed attempt's own `variables`, so
 * a new `variables` object — or a manual retry submission not initiated by this hook —
 * starts a new chain with a fresh waiting window and backoff.
 */
interface RetryChain {
  variables: ConnectionSettings;
  startedAt: number;
  retries: number;
  lastSubmittedAt: number;
  awaitingAutoRetry: boolean;
}

/**
 * Whether a failed attempt is a service still coming up rather than a failure: it is
 * starting (503 `task_runtime_starting`, or its probe says so). The page then waits and
 * connects by itself instead of showing an error. A service that has not answered yet is
 * shown as a failure but is still retried once its probe sees it answer. Only those
 * transient failures are retried, after a backoff that
 * honours the service's `Retry-After` and within `CONNECTION_WAIT_FOR_START_MS` of the
 * chain's first failure; anything else (an
 * incompatible protocol, a rejected token) is shown once.
 *
 * `retrying` is true while a retry is scheduled, so a boot screen can stay up between
 * attempts instead of flashing the form.
 */
export function useConnectionWaiting(
  attempt: ConnectAttempt,
  known: readonly KnownConnection[],
  managed?: ManagedConnectionContext,
): { waiting: boolean; retrying: boolean; availability?: ConnectionAvailability } {
  const { error, isError, isPending, mutate, submittedAt, variables } = attempt;
  const attemptEndpoint = attemptedEndpoint(attempt);
  const attemptAvailability = known.find((connection) =>
    matchesKnownConnection(connection, variables, managed),
  )?.availability;
  const endpoint = isError ? attemptEndpoint : undefined;
  const availability = isError ? attemptAvailability : undefined;
  const starting = isError && serviceStillStarting(error);
  const notAnswered =
    isError && error instanceof TransportError && error.code === 'network_unavailable';
  const transient = starting || notAnswered;

  const [chain, setChain] = useState<RetryChain | null>(null);
  const sameChainSubmission =
    chain !== null &&
    variables !== undefined &&
    chain.variables === variables &&
    (chain.lastSubmittedAt === submittedAt || chain.awaitingAutoRetry);

  let current: RetryChain | undefined;
  if (isError && transient && variables) {
    if (sameChainSubmission) {
      current =
        chain.lastSubmittedAt !== submittedAt || chain.awaitingAutoRetry
          ? { ...chain, lastSubmittedAt: submittedAt, awaitingAutoRetry: false }
          : chain;
      if (current !== chain) setChain(current);
    } else {
      current = {
        variables,
        startedAt: submittedAt,
        retries: 0,
        lastSubmittedAt: submittedAt,
        awaitingAutoRetry: false,
      };
      setChain(current);
    }
  } else if (isPending && sameChainSubmission) {
    current =
      chain.lastSubmittedAt !== submittedAt
        ? { ...chain, lastSubmittedAt: submittedAt, awaitingAutoRetry: false }
        : chain;
    if (current !== chain) setChain(current);
  } else if (chain !== null) {
    setChain(null);
  }

  const activeWindowStart =
    isError && transient
      ? (current?.startedAt ?? submittedAt)
      : isPending && current
        ? current.startedAt
        : null;
  const expired = useWaitExpired(activeWindowStart);
  const canRetry = transient && (starting || reachable(availability)) && !expired;
  const delayMs = connectRetryDelayMs(
    current?.retries ?? 0,
    error instanceof TransportError ? error.retryAfterMs : undefined,
  );
  const probeSettled =
    availability !== undefined &&
    !availability.starting &&
    (reachable(availability) || Boolean(availability.startFailed));
  const [attemptBaseline, setAttemptBaseline] = useState<{
    submittedAt: number;
    availability: ConnectionAvailability | undefined;
  }>({ submittedAt, availability: attemptAvailability });
  if (attemptBaseline.submittedAt !== submittedAt) {
    setAttemptBaseline({ submittedAt, availability: attemptAvailability });
  }
  const baselineAvailability =
    attemptBaseline.submittedAt === submittedAt
      ? attemptBaseline.availability
      : attemptAvailability;
  // Wake immediately only when a *fresh* settled probe (ready or startup-failed)
  // arrives after this attempt started, without resetting the timer on continuing
  // `starting` polls or hot-spinning against a stale pre-attempt probe.
  const freshProbeSettled = probeSettled && baselineAvailability !== availability;
  const retried = useRef<number | null>(null);

  useEffect(() => {
    if (!endpoint || !variables || isPending || !canRetry || activeWindowStart === null) return;
    if (retried.current === submittedAt) return; // once per failed attempt
    if (activeWindowStart + CONNECTION_WAIT_FOR_START_MS <= Date.now()) return;
    const timer = globalThis.setTimeout(() => {
      if (activeWindowStart + CONNECTION_WAIT_FOR_START_MS <= Date.now()) return;
      retried.current = submittedAt;
      setChain((previous) =>
        previous?.variables === variables
          ? { ...previous, retries: previous.retries + 1, awaitingAutoRetry: true }
          : previous,
      );
      mutate(variables);
    }, freshProbeSettled ? 0 : delayMs);
    return () => globalThis.clearTimeout(timer);
  }, [
    activeWindowStart,
    canRetry,
    delayMs,
    endpoint,
    freshProbeSettled,
    isPending,
    mutate,
    submittedAt,
    variables,
  ]);

  if (!endpoint) return { waiting: false, retrying: false };
  return {
    // Only a transient failure whose service says it is starting is waited on visibly.
    // A definitive failure (such as `task_runtime_unavailable`) must surface immediately
    // even while the background availability probe still holds a stale `starting` answer.
    waiting: transient && !expired && (starting || Boolean(availability?.starting)),
    retrying: Boolean(variables) && canRetry,
    availability,
  };
}

/**
 * Whether the agent that served this page answers at its own origin (#739 B7). An
 * agent-served page with nothing remembered then connects by itself; when nothing
 * answers the person gets the manual form. A service still starting counts as answered.
 * The agent that served the page is there, so one that has not answered yet (busy
 * starting, or restarting) is asked again for as long as a start is waited on.
 */
export function useServedEndpointProbe(endpoint: string | undefined): {
  pending: boolean;
  answered: boolean;
} {
  const probe = useQuery({
    queryKey: queryKeys.key('served-endpoint-probe', endpoint ?? ''),
    queryFn: async ({ signal }) => {
      try {
        const availability = await probeConnection({ endpoint: endpoint ?? '' }, signal);
        // A service whose start failed did answer: connecting to it shows why.
        return availability.state !== 'unavailable' || Boolean(availability.startFailed);
      } catch (error) {
        if (notAnsweredYet(error)) throw error;
        return serviceStillStarting(error as Error);
      }
    },
    enabled: Boolean(endpoint),
    retry: (failures, error) => notAnsweredYet(error) && failures < SERVED_PROBE_RETRIES,
    retryDelay: (failures) => connectRetryDelayMs(failures),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  return {
    pending: Boolean(endpoint) && probe.isPending,
    answered: Boolean(endpoint) && probe.data === true,
  };
}

/** Probes of the page's own agent that fit in the window a start is waited on. */
const SERVED_PROBE_RETRIES = Math.ceil(
  CONNECTION_WAIT_FOR_START_MS / (CONNECTION_PROBE_TIMEOUT_MS + CONNECTION_RETRY_MAX_MS),
);

/** The probe got no answer at all: it timed out, or nothing was listening yet. */
function notAnsweredYet(error: unknown): boolean {
  return (
    error instanceof ServiceTimeoutError ||
    (error instanceof TransportError && error.code === 'network_unavailable')
  );
}

/**
 * True once an active waiting window (`startedAt`) has reached `CONNECTION_WAIT_FOR_START_MS`.
 * Schedules only the remaining time from `startedAt` so pending-retry transitions or re-entry
 * never extend the cutoff, and cancels cleanly when the window ends (`startedAt === null`).
 */
function useWaitExpired(startedAt: number | null): boolean {
  const [expiredFor, setExpiredFor] = useState<number | null>(null);
  useEffect(() => {
    if (startedAt === null || expiredFor === startedAt) return;
    const remainingMs = Math.max(0, startedAt + CONNECTION_WAIT_FOR_START_MS - Date.now());
    const timer = globalThis.setTimeout(() => setExpiredFor(startedAt), remainingMs);
    return () => globalThis.clearTimeout(timer);
  }, [expiredFor, startedAt]);
  return startedAt !== null && expiredFor === startedAt;
}
