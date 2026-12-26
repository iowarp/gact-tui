import { startupRetryAfterMs } from '@/lib/connection-attempt';
import { STREAM_RECONNECT_BASE_MS, STREAM_RECONNECT_MAX_MS } from '@/lib/runtime-limits';

export interface ReconnectStep {
  waitMs: number;
  nextBackoffMs: number;
}

/** Waits out a reconnect backoff, resolving immediately once the stream aborts. */
export function abortableDelay(controller: AbortController, milliseconds: number): Promise<void> {
  if (controller.signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timeout);
      resolve();
    };
    const timeout = window.setTimeout(() => {
      controller.signal.removeEventListener('abort', onAbort);
      resolve();
    }, milliseconds);
    controller.signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Doubles the current backoff, stopping at the configured ceiling. */
export function nextReconnectDelay(current: number): number {
  return Math.min(STREAM_RECONNECT_MAX_MS, current * 2);
}

/**
 * Picks the wait before the next stream reconnect attempt.
 *
 * Explicit startup retry guidance (`503 task_runtime_starting` with positive `Retry-After`
 * / `retry_after_s`) is honored directly without exponential drift or polling sooner than
 * instructed. Ordinary disconnects, clean closes, genuine failures, and refusals without
 * retry guidance keep the normal exponential backoff ladder.
 */
export function streamReconnectStep(currentBackoffMs: number, error?: unknown): ReconnectStep {
  const startupHintMs = startupRetryAfterMs(error);
  if (startupHintMs !== undefined) {
    return {
      waitMs: Math.max(STREAM_RECONNECT_BASE_MS, startupHintMs),
      nextBackoffMs: STREAM_RECONNECT_BASE_MS,
    };
  }
  return {
    waitMs: currentBackoffMs,
    nextBackoffMs: nextReconnectDelay(currentBackoffMs),
  };
}
