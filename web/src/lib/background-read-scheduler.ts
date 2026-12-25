export type BackgroundReadPriority = 'high' | 'normal';

export type TransportRequestLane = 'primary' | 'foreground' | BackgroundReadPriority;

interface QueuedRead {
  start: () => void;
}

interface EndpointQueue {
  running: number;
  primaryInFlight: number;
  high: QueuedRead[];
  normal: QueuedRead[];
}

/**
 * Browser HTTP/1.1 allows at most 6 sockets per origin. With one persistent SSE
 * stream, capping ambient/background work at 2 concurrent requests (1 while
 * multiple primary boot reads are in flight) leaves sockets immediately free
 * for interactive reads, model choices, legacy interaction fallbacks, and first
 * message creation/send — without ever pausing the queue to zero.
 */
const STEADY_CONCURRENCY = 2;
const BOOT_BURST_CONCURRENCY = 1;

const PRIMARY_GET_PATHS = new Set([
  '/v1/capabilities',
  '/v1/session-defaults',
  '/v1/providers/lm',
  '/v1/workspaces',
]);

const HIGH_BACKGROUND_GET_PATHS = new Set([
  '/v1/auth/posture',
  '/v1/system/sandbox',
  '/v1/health',
  '/v1/policy/effective',
]);

const NORMAL_BACKGROUND_GET_PATHS = new Set([
  '/v1/provider-catalog',
  '/v1/providers/support/installs',
  '/v1/auth/delegations/pending',
  '/v1/host/theme',
  '/v1/agents',
  '/v1/system/latest-release',
  '/v1/plugin-pages',
  '/v1/plugins',
  '/v1/mcp/servers',
  '/v1/spotter/availability',
  '/v1/commands',
  '/v1/sessions',
]);

const WORKSPACE_REFERENCES_PATH = /^\/v1\/workspaces\/[^/]+\/references$/;
const WORKSPACE_WARMUP_PATH = /^\/v1\/workspaces\/[^/]+\/warmup$/;

const queues = new Map<string, EndpointQueue>();

function normalizeQueueKey(endpoint: string): string {
  const trimmed = endpoint.trim();
  if (!trimmed) return '__default__';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/u, '')}`;
  } catch {
    return trimmed.replace(/\/+$/u, '') || '__default__';
  }
}

function queueFor(endpoint: string): EndpointQueue {
  const key = normalizeQueueKey(endpoint);
  let queue = queues.get(key);
  if (!queue) {
    queue = { running: 0, primaryInFlight: 0, high: [], normal: [] };
    queues.set(key, queue);
  }
  return queue;
}

function routePathname(parsed: URL, endpoint?: string): string {
  if (!endpoint) return parsed.pathname;
  try {
    const base = new URL(endpoint);
    if (parsed.origin !== base.origin) return parsed.pathname;
    const basePathname = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`;
    const basePrefix = basePathname.slice(0, -1);
    if (!basePrefix) return parsed.pathname;
    if (parsed.pathname === basePrefix) return '/';
    if (parsed.pathname.startsWith(`${basePrefix}/`)) {
      return parsed.pathname.slice(basePrefix.length);
    }
  } catch {
    return parsed.pathname;
  }
  return parsed.pathname;
}

function concurrencyLimit(queue: EndpointQueue): number {
  return queue.primaryInFlight >= 2 ? BOOT_BURST_CONCURRENCY : STEADY_CONCURRENCY;
}

function drain(queue: EndpointQueue) {
  while (queue.running < concurrencyLimit(queue)) {
    const next = queue.high.shift() ?? queue.normal.shift();
    if (!next) return;
    next.start();
  }
}

/**
 * Classify a browser HTTP request into primary boot, foreground interactive,
 * or bounded ambient background lanes. User-initiated mutations (other than
 * workspace warmup), open-session reads, model lists, and legacy interaction
 * ledgers stay foreground so they never queue behind slow ambient work.
 */
export function classifyTransportRequest(
  method: string,
  url: string,
  endpoint?: string,
): TransportRequestLane {
  let pathname: string;
  let searchParams: URLSearchParams;
  try {
    const parsed = new URL(url);
    pathname = routePathname(parsed, endpoint);
    searchParams = parsed.searchParams;
  } catch {
    return 'foreground';
  }
  const upperMethod = method.toUpperCase();
  if (
    (upperMethod === 'POST' && WORKSPACE_WARMUP_PATH.test(pathname)) ||
    (upperMethod === 'PUT' && pathname === '/v1/host/theme')
  ) {
    return 'normal';
  }
  if (upperMethod !== 'GET') return 'foreground';
  if (PRIMARY_GET_PATHS.has(pathname)) return 'primary';
  if (HIGH_BACKGROUND_GET_PATHS.has(pathname)) return 'high';
  if (pathname === '/v1/provider-catalog' && searchParams.get('refresh') === 'true') {
    return 'foreground';
  }
  if (NORMAL_BACKGROUND_GET_PATHS.has(pathname) || WORKSPACE_REFERENCES_PATH.test(pathname)) {
    return 'normal';
  }
  return 'foreground';
}

/** Track an in-flight primary boot read so ambient work yields a socket during the initial burst. */
export function trackPrimaryBootRead<T>(endpoint: string, read: () => Promise<T>): Promise<T> {
  const queue = queueFor(endpoint);
  queue.primaryInFlight += 1;
  return Promise.resolve()
    .then(read)
    .finally(() => {
      queue.primaryInFlight = Math.max(0, queue.primaryInFlight - 1);
      drain(queue);
    });
}

/**
 * Schedule an ambient/background leaf HTTP request through the endpoint's
 * non-pausing bounded queue. Interactive reads and user-initiated mutations
 * bypass this queue.
 */
export function scheduleBackgroundRead<T>(
  endpoint: string,
  signal: AbortSignal | undefined,
  read: () => Promise<T>,
  priority: BackgroundReadPriority = 'normal',
): Promise<T> {
  const queue = queueFor(endpoint);
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      // i18n-ignore: AbortError reason, developer output
      reject(signal.reason ?? new DOMException('Background read cancelled', 'AbortError'));
      return;
    }

    const lane = priority === 'high' ? queue.high : queue.normal;
    const entry: QueuedRead = {
      start: () => {
        signal?.removeEventListener('abort', cancel);
        if (signal?.aborted) {
          // i18n-ignore: AbortError reason, developer output
          reject(signal.reason ?? new DOMException('Background read cancelled', 'AbortError'));
          return;
        }
        queue.running += 1;
        Promise.resolve()
          .then(() => {
            if (signal?.aborted) {
              // i18n-ignore: AbortError reason, developer output
              throw signal.reason ?? new DOMException('Background read cancelled', 'AbortError');
            }
            return read();
          })
          .then(resolve, reject)
          .finally(() => {
            queue.running -= 1;
            drain(queue);
          });
      },
    };

    const cancel = () => {
      const index = lane.indexOf(entry);
      if (index >= 0) lane.splice(index, 1);
      // i18n-ignore: AbortError reason, developer output
      reject(signal?.reason ?? new DOMException('Background read cancelled', 'AbortError'));
    };

    signal?.addEventListener('abort', cancel, { once: true });
    lane.push(entry);
    drain(queue);
  });
}
