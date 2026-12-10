import {
  TransportError,
  type ClioTransport,
  type StreamScope,
  type TransportFrame,
  type TransportRequest,
} from '@clio/core/v3';

export type PracticeRouteHandler = (
  request: TransportRequest<unknown>,
  match: RegExpMatchArray | null,
) => unknown | Promise<unknown>;

export interface PracticeRoute {
  method: TransportRequest<unknown>['method'];
  pattern: string | RegExp;
  handle: PracticeRouteHandler;
}

export type PracticeStreamHandler = (
  scope: StreamScope,
  cursor?: string,
  signal?: AbortSignal,
) => AsyncIterable<TransportFrame>;

function stripQuery(path: string): string {
  const index = path.indexOf('?');
  return index === -1 ? path : path.slice(0, index);
}

/**
 * In-memory `ClioTransport` for CLIO School practice stages.
 * Every request is answered by an explicit in-memory route; unmatched routes
 * reject with 404 and never reach `fetch`, `WebSocket`, or Tauri `invoke`.
 */
export class PracticeTransport implements ClioTransport {
  private readonly routes: readonly PracticeRoute[];
  private readonly streamHandler?: PracticeStreamHandler;

  public constructor(routes: readonly PracticeRoute[], streamHandler?: PracticeStreamHandler) {
    this.routes = routes;
    this.streamHandler = streamHandler;
  }

  public async request<T>(request: TransportRequest<T>): Promise<T> {
    const cleanPath = stripQuery(request.path);
    for (const route of this.routes) {
      if (route.method !== request.method) continue;
      if (typeof route.pattern === 'string') {
        if (route.pattern === request.path || route.pattern === cleanPath) {
          const raw = await route.handle(request as TransportRequest<unknown>, null);
          return request.decode(raw);
        }
      } else {
        const match = request.path.match(route.pattern) ?? cleanPath.match(route.pattern);
        if (match) {
          const raw = await route.handle(request as TransportRequest<unknown>, match);
          return request.decode(raw);
        }
      }
    }
    throw new TransportError(
      `Practice transport does not handle ${request.method} ${request.path}`,
      404,
      'practice_unhandled',
    );
  }

  public async *stream(
    scope: StreamScope,
    cursor?: string,
    signal?: AbortSignal,
  ): AsyncIterable<TransportFrame> {
    if (this.streamHandler) {
      yield* this.streamHandler(scope, cursor, signal);
      return;
    }
    if (signal?.aborted) return;
    await new Promise<void>((resolve) => {
      if (!signal) {
        resolve();
        return;
      }
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  }
}
