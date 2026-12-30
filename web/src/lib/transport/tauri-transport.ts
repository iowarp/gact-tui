import {
  A2UI_VERSION,
  PROTOCOL_VERSION,
  TransportError,
  type ClioTransport,
  type StreamScope,
  type TransportFrame,
  type TransportRequest,
} from '@clio/core/v3';
import { GACT_HTTP_TIMEOUT_MS, GACT_HTTP_TRANSFER_TIMEOUT_MS } from '@/lib/runtime-limits';
import { sameOriginUrl } from './endpoint-origin';
import { headerValue, retryAfterMs } from './retry-after';
import { LOCALE_HEADER, requestLocale } from './request-locale';

/** What the native command answers with ahead of the body (`gact_http_response.rs`). */
interface RustHttpResponseHead {
  status: number;
  status_text: string;
  headers: Record<string, string>;
}

/**
 * The header that says what a raw payload is the body of (`gact_http.rs`): the request as
 * JSON, percent-encoded because a header holds ASCII.
 */
const REQUEST_HEADER = 'x-gact-request';

/**
 * Leading token of every error the Rust bridge returns, mapped to the reason the
 * frontend shows. Defined in `desktop/src-tauri/src/gact_http.rs`; a request the
 * server answered and a connection that never opened must not read alike.
 */
const NATIVE_ERROR_REASONS: Record<string, string> = {
  gact_http_response_too_large: 'native_response_too_large',
  gact_http_response_unreadable: 'native_response_unreadable',
  gact_http_request_body_invalid: 'native_request_invalid',
  gact_http_unsupported_method: 'native_request_invalid',
  gact_http_transport_error: 'native_transport_failed',
};

interface SseBridgeMessage {
  kind: 'open' | 'event' | 'error' | 'closed';
  data?: string;
  id?: string;
  message?: string;
  status?: number;
  status_text?: string;
  headers?: Record<string, string>;
  body?: string;
  code?: string;
  details?: unknown;
  retry_after_ms?: number;
  retry_after_s?: number;
}

interface SseBridgePayload {
  client_id: string;
  message: SseBridgeMessage;
}

interface TauriEvent<T> {
  payload: T;
}

export interface TauriBridge {
  /** `args` are a command's named arguments, or raw bytes with `headers` beside them. */
  invoke<T>(
    command: string,
    args?: Record<string, unknown> | Uint8Array,
    options?: { headers: Record<string, string> },
  ): Promise<T>;
  listen<T>(event: string, handler: (event: TauriEvent<T>) => void): Promise<() => void>;
}

const defaultBridge: TauriBridge = {
  invoke: async <T>(
    command: string,
    args?: Record<string, unknown> | Uint8Array,
    options?: { headers: Record<string, string> },
  ) => {
    const api = await import('@tauri-apps/api/core');
    return api.invoke<T>(command, args, options);
  },
  listen: async <T>(event: string, handler: (event: TauriEvent<T>) => void) => {
    const api = await import('@tauri-apps/api/event');
    return api.listen<T>(event, handler);
  },
};

export interface TauriTransportOptions {
  endpoint: string;
  token?: string;
  bridge?: TauriBridge;
  now?: () => string;
  clientId?: () => string;
}

function endpointUrl(endpoint: string, path: string): string {
  const base = endpoint.endsWith('/') ? endpoint : `${endpoint}/`;
  return sameOriginUrl(base, new URL(path, base).toString(), path);
}

function abortError(): DOMException {
  // i18n-ignore: AbortError reason, developer output
  return new DOMException('The operation was aborted', 'AbortError');
}

export class TauriClioTransport implements ClioTransport {
  private readonly endpoint: string;
  private readonly token?: string;
  private readonly bridge: TauriBridge;
  private readonly now: () => string;
  private readonly clientId: () => string;

  public constructor(options: TauriTransportOptions) {
    this.endpoint = options.endpoint;
    this.token = options.token;
    this.bridge = options.bridge ?? defaultBridge;
    this.now = options.now ?? (() => new Date().toISOString());
    this.clientId =
      options.clientId ??
      (() => `clio-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`);
  }

  public async request<T>(request: TransportRequest<T>): Promise<T> {
    if (request.signal?.aborted) throw abortError();
    const req = {
      method: request.method,
      url: endpointUrl(this.endpoint, request.path),
      headers: mergeHeaders(this.headers('application/json'), request.headers),
      timeout_ms: requestTimeoutMs(request),
      ...(request.rawBody || request.body === undefined
        ? {}
        : { body: JSON.stringify(request.body) }),
    };
    let response: RustHttpResponseHead;
    let body: Uint8Array;
    try {
      const answer = await (request.rawBody
        ? this.bridge.invoke<ArrayBuffer>('gact_http', request.rawBody, {
            headers: { [REQUEST_HEADER]: encodeURIComponent(JSON.stringify(req)) },
          })
        : this.bridge.invoke<ArrayBuffer>('gact_http', { req }));
      [response, body] = readFrame(answer);
    } catch (error) {
      if (request.signal?.aborted) throw abortError();
      const message = error instanceof Error ? error.message : String(error ?? '');
      throw new TransportError(
        message || 'Native request failed',
        undefined,
        nativeErrorReason(message),
      );
    }
    if (request.signal?.aborted) throw abortError();
    if (
      (response.status < 200 || response.status >= 300) &&
      !request.acceptStatuses?.includes(response.status)
    ) {
      const error = decodeErrorBody(decodeText(body));
      throw new TransportError(
        error.message || `Request failed with ${response.status} ${response.status_text}`,
        response.status,
        error.code,
        error.details,
        retryAfterMs(headerValue(response.headers, 'Retry-After'), error.retryAfterS),
      );
    }
    request.onResponse?.({
      status: response.status,
      etag: headerValue(response.headers, 'ETag'),
      header: (name) => headerValue(response.headers, name),
    });
    const value =
      response.status === 204 || response.status === 304 || !body.byteLength
        ? undefined
        : request.responseType === 'bytes'
          ? body.slice()
          : request.responseType === 'text'
            ? decodeText(body)
            : JSON.parse(decodeText(body));
    return request.decode(value);
  }

  public async *stream(
    scope: StreamScope,
    cursor?: string,
    signal?: AbortSignal,
  ): AsyncIterable<TransportFrame> {
    if (signal?.aborted) throw abortError();
    const path =
      scope.path ??
      (scope.session_id
        ? `/v1/sessions/${encodeURIComponent(scope.session_id)}/events`
        : '/v1/events');
    const url = endpointUrl(this.endpoint, path);
    const clientId = this.clientId();
    const queued: TransportFrame[] = [];
    let wake: (() => void) | undefined;
    let failure: Error | undefined;
    let closed = false;
    let streamId: number | undefined;

    const notify = () => {
      wake?.();
      wake = undefined;
    };
    const unlisten = await this.bridge.listen<SseBridgePayload>('gact:sse', (event) => {
      if (event.payload.client_id !== clientId) return;
      const message = event.payload.message;
      if (message.kind === 'event' && message.data !== undefined) {
        try {
          const data = JSON.parse(message.data) as unknown;
          const record =
            data && typeof data === 'object'
              ? (data as {
                  type?: unknown;
                  kind?: unknown;
                  push_kind?: unknown;
                  connected_sites?: unknown;
                })
              : undefined;
          const eventName =
            typeof record?.type === 'string'
              ? record.type
              : typeof record?.kind === 'string'
                ? record.kind
                : typeof record?.push_kind === 'string'
                  ? record.push_kind
                  : Array.isArray(record?.connected_sites)
                    ? 'ready'
                    : '';
          if (!eventName) throw new Error('Native SSE frame has no event type');
          queued.push({
            cursor: message.id ?? '',
            eventName,
            data,
            receivedAt: this.now(),
          });
        } catch (error) {
          failure = error instanceof Error ? error : new Error('Native SSE frame is invalid');
        }
      } else if (message.kind === 'error') {
        failure = decodeSseBridgeError(message);
      } else if (message.kind === 'closed') {
        closed = true;
      }
      notify();
    });

    const onAbort = () => {
      closed = true;
      notify();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      streamId = await this.bridge.invoke<number>('gact_sse_open', {
        url,
        headers: this.headers('text/event-stream', cursor),
        clientId,
      });
      for (;;) {
        if (signal?.aborted) throw abortError();
        if (failure) throw failure;
        const frame = queued.shift();
        if (frame) {
          yield frame;
          continue;
        }
        if (closed) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      unlisten();
      if (streamId !== undefined) void this.bridge.invoke('gact_sse_close', { id: streamId });
    }
  }

  private headers(accept: string, cursor?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: accept,
      'Content-Type': 'application/json',
      'X-GACT-Version': PROTOCOL_VERSION,
      'X-A2UI-Version': A2UI_VERSION,
      [LOCALE_HEADER]: requestLocale(),
    };
    // i18n-ignore: HTTP header value
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (cursor) headers['Last-Event-ID'] = cursor;
    return headers;
  }
}

/**
 * The request's own headers win over the defaults, matched without case: the
 * native bridge holds headers in an unordered map and sets them by name, so
 * `X-A2UI-Version` and `x-a2ui-version` side by side would send either one.
 */
function mergeHeaders(
  defaults: Record<string, string>,
  overrides: Record<string, string> | undefined,
): Record<string, string> {
  if (!overrides) return defaults;
  const merged = { ...defaults };
  for (const [name, value] of Object.entries(overrides)) {
    for (const existing of Object.keys(merged)) {
      if (existing.toLowerCase() === name.toLowerCase()) delete merged[existing];
    }
    merged[name] = value;
  }
  return merged;
}

/**
 * Budget for one bridged request.
 *
 * A caller that knows its own shape names it. Otherwise the class the transport
 * can actually see decides: bytes in either direction are a transfer, and
 * everything else is an ordinary call.
 */
function requestTimeoutMs(request: TransportRequest<unknown>): number {
  if (request.timeoutMs !== undefined) return request.timeoutMs;
  const transfersBytes = request.rawBody !== undefined || request.responseType === 'bytes';
  return transfersBytes ? GACT_HTTP_TRANSFER_TIMEOUT_MS : GACT_HTTP_TIMEOUT_MS;
}

function nativeErrorReason(message: string): string {
  const token = message.split(':', 1)[0]?.trim() ?? '';
  return NATIVE_ERROR_REASONS[token] ?? 'native_transport_failed';
}

/**
 * The head and body of one answer: four bytes with the head's length, the head as JSON, the
 * body. The buffer comes from Tauri's `ipc:` address; a webview that cannot use that hands
 * over the same bytes as an array of numbers.
 */
function readFrame(answer: ArrayBuffer | readonly number[]): [RustHttpResponseHead, Uint8Array] {
  const frame = new Uint8Array(answer);
  const end = 4 + new DataView(frame.buffer).getUint32(0);
  return [
    JSON.parse(decodeText(frame.subarray(4, end))) as RustHttpResponseHead,
    frame.subarray(end),
  ];
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function decodeErrorBody(body: string): {
  code?: string;
  message?: string;
  details?: unknown;
  retryAfterS?: unknown;
} {
  try {
    type Envelope = {
      error?: unknown;
      code?: unknown;
      message?: unknown;
      details?: unknown;
      detail?: unknown;
      retry_after_s?: unknown;
    };
    const value = JSON.parse(body) as
      | {
          detail?: string | Envelope | { error?: string | Envelope } | null;
          error?: string | Envelope;
          code?: unknown;
          message?: unknown;
          details?: unknown;
          retry_after_s?: unknown;
        }
      | null;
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

function decodeSseBridgeError(message: SseBridgeMessage): TransportError {
  const decoded = message.body ? decodeErrorBody(message.body) : {};
  const status =
    typeof message.status === 'number' && Number.isFinite(message.status)
      ? message.status
      : undefined;
  const explicitRetryMs =
    typeof message.retry_after_ms === 'number' &&
    Number.isFinite(message.retry_after_ms) &&
    message.retry_after_ms >= 0
      ? message.retry_after_ms
      : retryAfterMs(
          headerValue(message.headers, 'Retry-After'),
          decoded.retryAfterS ?? message.retry_after_s,
        );
  const code =
    decoded.code ?? message.code ?? (status === undefined ? 'native_stream_failed' : undefined);
  const details = decoded.details ?? message.details;
  const text =
    decoded.message ||
    message.message ||
    (status !== undefined
      ? `Native live connection failed with ${status}${message.status_text ? ` ${message.status_text}` : ''}`
      : 'Native live connection failed');
  return new TransportError(text, status, code, details, explicitRetryMs);
}
