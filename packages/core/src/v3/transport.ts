export interface TransportResponseMeta {
  status: number;
  etag?: string;
  /** A response header, by its name in any case. */
  header: (name: string) => string | undefined;
}

export interface TransportRequest<T> {
  // No HEAD: nothing in this client issues one, and a method the repositories
  // never use is a shape every transport has to keep answering for.
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  rawBody?: Uint8Array;
  headers?: Record<string, string>;
  responseType?: 'json' | 'text' | 'bytes';
  /**
   * Non-success statuses whose response body is still an authoritative domain
   * payload. For example, the health endpoint returns its structured report
   * with HTTP 503 when a dependency needs attention.
   */
  acceptStatuses?: readonly number[];
  /**
   * Optional callback invoked with the response's status and headers before `decode`,
   * used by conditional reads (`If-None-Match` / `304 Not Modified`) and by raw bodies,
   * whose size and version are in headers.
   */
  onResponse?: (meta: TransportResponseMeta) => void;
  decode: (value: unknown) => T;
  signal?: AbortSignal;
  /**
   * Whole-request budget in milliseconds for a request that outlives an
   * ordinary read — a synchronous server-side conversion, a large transfer.
   *
   * Only a transport that enforces a timeout of its own honours it: the desktop
   * bridge does, and would otherwise fail such a request on its default budget;
   * the browser transport leaves the wait to `fetch` and the abort signal.
   * {@link NO_TIME_LIMIT} waits as long as it takes.
   */
  timeoutMs?: number;
  /**
   * Let the request finish after the page unloads (a small final report sent on
   * `pagehide`). The browser transport sends it with `fetch` `keepalive`; the
   * desktop bridge's native request already outlives the page.
   */
  keepalive?: boolean;
}

/**
 * `timeoutMs` of a request that can wait for a person: a plugin's behavior may ask them before
 * the service answers it.
 */
export const NO_TIME_LIMIT = 0;

export interface StreamScope {
  connection_id: string;
  workspace_id?: string;
  session_id?: string;
  run_id?: string;
  /**
   * An explicit event-stream path (e.g. an infrastructure operation's
   * `/v1/infrastructure/operations/{id}/events`); overrides the session or
   * global stream the other fields select.
   */
  path?: string;
}

export interface TransportFrame {
  cursor: string;
  eventName: string;
  data: unknown;
  receivedAt: string;
}

export interface ClioTransport {
  request<T>(request: TransportRequest<T>): Promise<T>;
  stream(scope: StreamScope, cursor?: string, signal?: AbortSignal): AsyncIterable<TransportFrame>;
}

/** Result of a conditional GET (`If-None-Match` / `304 Not Modified`). */
export type ConditionalReadResult<T> =
  | { status: 304; etag?: string }
  | { status: 200; data: T; etag?: string };

/** Execute a conditional GET that treats HTTP 304 as an unchanged response. */
export async function conditionalRequest<T>(
  transport: ClioTransport,
  request: Omit<TransportRequest<T>, 'acceptStatuses' | 'onResponse'>,
  ifNoneMatch?: string,
): Promise<ConditionalReadResult<T>> {
  let responseStatus = 200;
  let responseEtag: string | undefined;
  const headers = ifNoneMatch
    ? { ...request.headers, 'If-None-Match': ifNoneMatch }
    : request.headers;
  const decoded = await transport.request<T | undefined>({
    ...request,
    headers,
    acceptStatuses: [304],
    onResponse: (meta) => {
      responseStatus = meta.status;
      responseEtag = meta.etag;
    },
    decode: (value) => (responseStatus === 304 ? undefined : request.decode(value)),
  });
  if (responseStatus === 304) {
    return { status: 304, etag: responseEtag ?? ifNoneMatch };
  }
  return { status: 200, data: decoded as T, etag: responseEtag };
}

/** A bounded HTTP projection page, separate from execution ownership. */
export interface CursorPage<T> {
  items: T[];
  cursor: string | null;
  total: number | null;
  revision: number;
  latest_updated_at?: string | null;
}

export interface CursorPageOptions {
  cursor?: string;
  limit?: number;
  activeOnly?: boolean;
  order?: 'oldest' | 'newest';
  updatedSince?: string;
}

/** Encode only requested paging options, retaining first-page compatibility. */
export function cursorPageQuery(options: CursorPageOptions): URLSearchParams {
  const query = new URLSearchParams();
  if (options.cursor) query.set('cursor', options.cursor);
  if (options.limit !== undefined) query.set('limit', String(options.limit));
  if (options.activeOnly !== undefined) query.set('active_only', String(options.activeOnly));
  if (options.order) query.set('order', options.order);
  if (options.updatedSince) query.set('updated_since', options.updatedSince);
  return query;
}

/** Explicit array reads follow every page; interactive views request individual pages. */
export async function readCursorPages<T>(
  read: (cursor?: string) => Promise<CursorPage<T>>,
): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    items.push(...page.items);
    cursor = page.cursor ?? undefined;
    if (cursor && seen.has(cursor))
      throw new Error('The response pagination cursor did not advance');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return items;
}

export class TransportError extends Error {
  public constructor(
    message: string,
    public readonly status?: number,
    public readonly code?: string,
    public readonly details?: unknown,
    /** How long the service asked the client to wait before retrying (`Retry-After`). */
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'TransportError';
  }
}
