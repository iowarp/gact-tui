import {
  A2UI_VERSION,
  PROTOCOL_VERSION,
  TransportError,
  type ClioTransport,
  type StreamScope,
  type TransportFrame,
  type TransportRequest,
} from '@clio/core/v3';
import {
  classifyTransportRequest,
  scheduleBackgroundRead,
  trackPrimaryBootRead,
} from '../background-read-scheduler';
import { ACCESS_KEY_NEEDED, readAccessKey } from './access-key-store';
import { sameOriginUrl } from './endpoint-origin';
import { retryAfterMs } from './retry-after';
import { LOCALE_HEADER, requestLocale } from './request-locale';

const GACT_ACCEPT = PROTOCOL_VERSION;
const A2UI_ACCEPT = A2UI_VERSION;
const UNLOAD_RELEASE_GRACE_MS = 2_000;

function waitForUnloadGrace(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      finish();
    };
    const timer = globalThis.setTimeout(finish, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface BrowserTransportOptions {
  endpoint: string;
  token?: string;
  fetcher?: typeof fetch;
  now?: () => string;
  unloadTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

function endpointUrl(endpoint: string, path: string): string {
  const base = endpoint.endsWith('/') ? endpoint : `${endpoint}/`;
  return sameOriginUrl(base, new URL(path.replace(/^\/+/, ''), base).toString(), path);
}

function eventBoundary(buffer: string): { end: number; next: number } | undefined {
  const candidates = [
    { index: buffer.indexOf('\r\n\r\n'), length: 4 },
    { index: buffer.indexOf('\n\n'), length: 2 },
    { index: buffer.indexOf('\r\r'), length: 2 },
  ].filter((candidate) => candidate.index >= 0);
  candidates.sort((left, right) => left.index - right.index);
  const first = candidates[0];
  return first ? { end: first.index, next: first.index + first.length } : undefined;
}

function parseEventBlock(
  block: string,
): { cursor: string; eventName: string; data: unknown } | undefined {
  let cursor = '';
  let eventName = 'message';
  const data: string[] = [];

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    const separator = rawLine.indexOf(':');
    const field = separator < 0 ? rawLine : rawLine.slice(0, separator);
    const rawValue = separator < 0 ? '' : rawLine.slice(separator + 1);
    const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;
    if (field === 'id') cursor = value;
    if (field === 'event') eventName = value;
    if (field === 'data') data.push(value);
  }

  if (data.length === 0) return undefined;
  return { cursor, eventName, data: JSON.parse(data.join('\n')) as unknown };
}

export class BrowserClioTransport implements ClioTransport {
  private readonly endpoint: string;
  private readonly token?: string;
  private readonly fetcher: typeof fetch;
  private readonly now: () => string;
  private readonly unloadTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

  public constructor(options: BrowserTransportOptions) {
    this.endpoint = options.endpoint;
    this.token = options.token;
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.now = options.now ?? (() => new Date().toISOString());
    this.unloadTarget =
      options.unloadTarget ?? (typeof window !== 'undefined' ? window : undefined);
  }

  public async request<T>(request: TransportRequest<T>): Promise<T> {
    const headers = this.headers('application/json');
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      headers.set(name, value);
    }
    const rawBody = request.rawBody ? Uint8Array.from(request.rawBody).buffer : undefined;
    const url = endpointUrl(this.endpoint, request.path);
    const execute = async (): Promise<T> => {
      let response: Response;
      try {
        response = await this.fetcher(url, {
          method: request.method,
          signal: request.signal,
          keepalive: request.keepalive,
          headers,
          body: rawBody ?? (request.body === undefined ? undefined : JSON.stringify(request.body)),
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        throw new TransportError(
          `Unable to reach the service at ${this.endpoint}`,
          undefined,
          'network_unavailable',
        );
      }
      if (!response.ok && !request.acceptStatuses?.includes(response.status)) {
        const error = await decodeErrorResponse(response);
        this.noteRefusal(response.status, error.code);
        throw new TransportError(
          error.message || `Request failed with ${response.status} ${response.statusText}`,
          response.status,
          error.code,
          error.details,
          retryAfterMs(response.headers.get('Retry-After'), error.retryAfterS),
        );
      }
      request.onResponse?.({
        status: response.status,
        etag: response.headers.get('ETag') ?? undefined,
        header: (name) => response.headers.get(name) ?? undefined,
      });
      const value =
        response.status === 204 || response.status === 304
          ? undefined
          : request.responseType === 'text'
            ? await response.text()
            : request.responseType === 'bytes'
              ? new Uint8Array(await response.arrayBuffer())
              : ((await response.json()) as unknown);
      return request.decode(value);
    };

    const lane = classifyTransportRequest(request.method, url, this.endpoint);
    if (lane === 'primary') return trackPrimaryBootRead(this.endpoint, execute);
    if (lane === 'high' || lane === 'normal') {
      return scheduleBackgroundRead(this.endpoint, request.signal, execute, lane);
    }
    return execute();
  }

  public async *stream(
    scope: StreamScope,
    cursor?: string,
    signal?: AbortSignal,
  ): AsyncIterable<TransportFrame> {
    const path =
      scope.path ??
      (scope.session_id
        ? `/v1/sessions/${encodeURIComponent(scope.session_id)}/events`
        : '/v1/events');
    const headers = this.headers('text/event-stream');
    if (cursor) headers.set('Last-Event-ID', cursor);

    const url = endpointUrl(this.endpoint, path);
    const streamController = new AbortController();
    let releasedForUnload = false;
    let cancelActiveReader: (() => void) | undefined;
    const onCallerAbort = () => {
      streamController.abort();
      cancelActiveReader?.();
    };
    const onPageUnload = () => {
      releasedForUnload = true;
      streamController.abort();
      cancelActiveReader?.();
    };
    if (signal?.aborted) {
      streamController.abort();
    } else {
      signal?.addEventListener('abort', onCallerAbort, { once: true });
    }
    const unloadTarget = this.unloadTarget;
    unloadTarget?.addEventListener('beforeunload', onPageUnload);
    unloadTarget?.addEventListener('pagehide', onPageUnload);

    let response: Response;
    try {
      response = await this.fetcher(url, { headers, signal: streamController.signal });
    } catch (error) {
      signal?.removeEventListener('abort', onCallerAbort);
      unloadTarget?.removeEventListener('beforeunload', onPageUnload);
      unloadTarget?.removeEventListener('pagehide', onPageUnload);
      if (releasedForUnload && !signal?.aborted) {
        await waitForUnloadGrace(UNLOAD_RELEASE_GRACE_MS, signal);
        return;
      }
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new TransportError(
        `Unable to reach the service at ${this.endpoint}`,
        undefined,
        'network_unavailable',
      );
    }
    if (!response.ok) {
      signal?.removeEventListener('abort', onCallerAbort);
      unloadTarget?.removeEventListener('beforeunload', onPageUnload);
      unloadTarget?.removeEventListener('pagehide', onPageUnload);
      const error = await decodeErrorResponse(response);
      this.noteRefusal(response.status, error.code);
      throw new TransportError(
        error.message || `Live connection failed with ${response.status} ${response.statusText}`,
        response.status,
        error.code,
        error.details,
        retryAfterMs(response.headers.get('Retry-After'), error.retryAfterS),
      );
    }
    if (!response.body) {
      signal?.removeEventListener('abort', onCallerAbort);
      unloadTarget?.removeEventListener('beforeunload', onPageUnload);
      unloadTarget?.removeEventListener('pagehide', onPageUnload);
      throw new TransportError(
        `Live connection failed with ${response.status} ${response.statusText}`,
        response.status,
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let readerCancelled = false;
    const cancelReader = () => {
      if (readerCancelled) return;
      readerCancelled = true;
      void reader.cancel().catch(() => {
        // The fetch may reject the reader before cancellation settles. The
        // caller's AbortSignal remains the authoritative shutdown reason.
      });
    };
    cancelActiveReader = cancelReader;
    try {
      if (signal?.aborted) {
        cancelReader();
        // i18n-ignore: AbortError reason, developer output
        throw new DOMException('The operation was aborted', 'AbortError');
      }
      if (releasedForUnload) {
        cancelReader();
      } else {
        for (;;) {
          let chunk: ReadableStreamReadResult<Uint8Array>;
          try {
            chunk = await reader.read();
          } catch (error) {
            if (releasedForUnload && !signal?.aborted) break;
            throw error;
          }
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          let boundary = eventBoundary(buffer);
          while (boundary) {
            const event = parseEventBlock(buffer.slice(0, boundary.end));
            buffer = buffer.slice(boundary.next);
            if (event) {
              yield {
                cursor: event.cursor,
                eventName: event.eventName,
                data: event.data,
                receivedAt: this.now(),
              };
            }
            boundary = eventBoundary(buffer);
          }
        }
      }
    } finally {
      cancelActiveReader = undefined;
      signal?.removeEventListener('abort', onCallerAbort);
      unloadTarget?.removeEventListener('beforeunload', onPageUnload);
      unloadTarget?.removeEventListener('pagehide', onPageUnload);
      cancelReader();
      reader.releaseLock();
    }
    if (releasedForUnload && !signal?.aborted) {
      await waitForUnloadGrace(UNLOAD_RELEASE_GRACE_MS, signal);
    }
  }

  /** Let the app ask for the service's access key when that is why it refused. */
  private noteRefusal(status: number, code: string | undefined): void {
    if (status !== 401 || code !== 'authentication_required' || typeof window === 'undefined')
      return;
    window.dispatchEvent(new CustomEvent<string>(ACCESS_KEY_NEEDED, { detail: this.endpoint }));
  }

  private headers(accept: string): Headers {
    const headers = new Headers({
      Accept: accept,
      'Content-Type': 'application/json',
      'X-GACT-Version': GACT_ACCEPT,
      'X-A2UI-Version': A2UI_ACCEPT,
      [LOCALE_HEADER]: requestLocale(),
    });
    const token = this.token ?? readAccessKey(this.endpoint);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  }
}

async function decodeErrorResponse(
  response: Response,
): Promise<{ code?: string; message?: string; details?: unknown; retryAfterS?: unknown }> {
  try {
    type Envelope = {
      error?: unknown;
      code?: unknown;
      message?: unknown;
      details?: unknown;
      detail?: unknown;
      retry_after_s?: unknown;
    };
    const value = (await response.clone().json()) as {
      detail?: string | Envelope | { error?: string | Envelope } | null;
      error?: string | Envelope;
      code?: unknown;
      message?: unknown;
      details?: unknown;
      retry_after_s?: unknown;
    } | null;
    if (!value || typeof value !== 'object') return {};
    // A plain HTTP error states its reason as a bare `detail` string.
    if (typeof value.detail === 'string' && !value.error) return { message: value.detail };
    const detail = value.detail && typeof value.detail === 'object' ? value.detail : undefined;
    const envelope: Envelope | undefined =
      value.error && typeof value.error === 'object'
        ? value.error
        : typeof value.error === 'string'
          ? value
          : detail?.error && typeof detail.error === 'object'
            ? detail.error
            : typeof detail?.error === 'string'
              ? detail
              : undefined;
    if (!envelope || typeof envelope !== 'object') return {};
    const details = envelope.details ?? envelope.detail;
    const detailRetryAfterS =
      details && typeof details === 'object'
        ? (details as { retry_after_s?: unknown }).retry_after_s
        : undefined;
    return {
      code:
        typeof envelope.error === 'string'
          ? envelope.error
          : typeof envelope.code === 'string'
            ? envelope.code
            : undefined,
      message: typeof envelope.message === 'string' ? envelope.message : undefined,
      details,
      retryAfterS: envelope.retry_after_s ?? detailRetryAfterS,
    };
  } catch {
    return {};
  }
}
