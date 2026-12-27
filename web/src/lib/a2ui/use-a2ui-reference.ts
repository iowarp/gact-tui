import { TransportError, type A2uiReferenceResolution } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { useObjectUrl } from '@/hooks/use-object-url';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { IMMUTABLE_QUERY } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  describeReferenceError,
  referenceFailure,
  type A2uiReferenceFailure,
} from './reference-failure';
import { useA2uiReferenceSession } from './reference-session';

export interface A2uiReferenceState {
  /** What the service says the reference names (name, media type, size, ids). */
  resolution?: A2uiReferenceResolution;
  /** A `blob:` URL for the bytes, revoked on unmount or when the bytes change. */
  objectUrl?: string;
  /** Original immutable bytes for a presentation-only image display copy. */
  bytes?: Uint8Array;
  /** Still resolving or reading. */
  pending: boolean;
  /** The typed reason it cannot be shown, when it cannot. */
  failure?: A2uiReferenceFailure;
}

export interface UseA2uiReferenceOptions {
  /** Read the bytes too (a card may only need the metadata). Default true. */
  readBytes?: boolean;
  /** Resolve at all (e.g. only once a guard passed). Default true. */
  enabled?: boolean;
}

/** Finite upper bound so a stalled reference read fails cleanly instead of spinning forever. */
const A2UI_REFERENCE_TIMEOUT_MS = 20_000;

/** Runs `run` with an abort signal that trips on either caller abort or `timeoutMs`. */
async function withReferenceTimeout<T>(
  outerSignal: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs = A2UI_REFERENCE_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort(outerSignal?.reason);
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (timedOut) {
      throw new TransportError('Loading this file timed out.', undefined, 'timeout');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

/** Retries only a transient network failure once; a typed service answer or timeout is final. */
function retryTransient(failureCount: number, error: unknown): boolean {
  return (
    error instanceof TransportError &&
    error.status === undefined &&
    error.code !== 'timeout' &&
    failureCount < 1
  );
}

/**
 * The ONE authenticated resolver for CLIO references on an A2UI surface.
 *
 * Resolves `uri` through the service (the service owns the grammar), reads the
 * bytes through the repository transport, which carries the connection's
 * bearer to a local or remote CLIO alike, and exposes them as a `blob:` URL.
 * Every failure comes back as a typed, plain reason, never a broken element.
 */
export function useA2uiReference(
  uri: string,
  { readBytes = true, enabled = true }: UseA2uiReferenceOptions = {},
): A2uiReferenceState {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const sessionId = useA2uiReferenceSession();
  const resolution = useQuery({
    queryKey: queryKeys.key('a2ui-reference', scope, sessionId, uri),
    queryFn: ({ signal }) =>
      withReferenceTimeout(signal, (boundedSignal) =>
        repository.resolveA2uiReference(sessionId!, uri, boundedSignal),
      ),
    enabled: enabled && Boolean(sessionId),
    retry: retryTransient,
    ...IMMUTABLE_QUERY,
  });
  const resolved = resolution.data;
  const bytes = useQuery({
    queryKey: queryKeys.key(
      'a2ui-reference-bytes',
      scope,
      resolved?.kind,
      resolved?.fetch_path,
    ),
    queryFn: ({ signal }) =>
      withReferenceTimeout(signal, (boundedSignal) =>
        repository.readA2uiReferenceBytes(resolved!, boundedSignal),
      ),
    enabled: enabled && readBytes && Boolean(resolved),
    retry: retryTransient,
    ...IMMUTABLE_QUERY,
  });
  const hasBytes = Boolean(bytes.data && bytes.data.byteLength > 0);
  const objectUrl = useObjectUrl(
    hasBytes ? bytes.data : undefined,
    resolved?.media_type || 'application/octet-stream',
  );

  if (!enabled) return { pending: false };
  if (!sessionId) return { pending: false, failure: referenceFailure('session_unavailable') };
  const error = resolution.error ?? bytes.error;
  if (error)
    return { resolution: resolved, pending: false, failure: describeReferenceError(error) };
  if (readBytes && bytes.isSuccess && !hasBytes) {
    return { resolution: resolved, pending: false, failure: referenceFailure('undisplayable') };
  }
  const pending = resolution.isPending || (readBytes && (bytes.isPending || !objectUrl));
  return { resolution: resolved, objectUrl, bytes: bytes.data, pending };
}
