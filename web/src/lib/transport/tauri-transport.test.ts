import { describe, expect, it } from 'vitest';
import { TauriClioTransport, type TauriBridge } from './tauri-transport';
import { GACT_HTTP_TIMEOUT_MS, GACT_HTTP_TRANSFER_TIMEOUT_MS } from '@/lib/runtime-limits';

/** An answer as the native command gives it: the head's length, the head, the body. */
function frame<T>(answer: {
  status: number;
  status_text: string;
  headers: Record<string, string>;
  body: string | Uint8Array;
}): T {
  const { body, ...head } = answer;
  const [headBytes, bodyBytes] = [JSON.stringify(head), body].map((part) =>
    typeof part === 'string' ? new TextEncoder().encode(part) : part,
  ) as [Uint8Array, Uint8Array];
  const whole = new Uint8Array(4 + headBytes.length + bodyBytes.length);
  new DataView(whole.buffer).setUint32(0, headBytes.length);
  whole.set(headBytes, 4);
  whole.set(bodyBytes, 4 + headBytes.length);
  return whole.buffer as T;
}

type Arguments = Record<string, unknown> | Uint8Array;

class FakeBridge implements TauriBridge {
  public calls: Array<{
    command: string;
    args?: Record<string, unknown>;
    raw?: Uint8Array;
  }> = [];
  private handler?: (event: { payload: unknown }) => void;

  /** A raw payload's request is in its header, percent-encoded. */
  protected record(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): void {
    if (!(args instanceof Uint8Array)) this.calls.push({ command, args });
    else {
      const req = JSON.parse(
        decodeURIComponent(options!.headers['x-gact-request']!),
      ) as Record<string, unknown>;
      this.calls.push({ command, args: { req }, raw: args });
    }
  }

  public async invoke<T>(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): Promise<T> {
    this.record(command, args, options);
    if (command === 'gact_http') {
      return frame<T>({
        status: 200,
        status_text: 'OK',
        headers: { 'content-type': 'application/json' },
        body: '{"ok":true}',
      });
    }
    if (command === 'gact_sse_open') {
      queueMicrotask(() => {
        this.handler?.({
          payload: {
            client_id: 'test-client',
            message: {
              kind: 'event',
              id: '44',
              data: JSON.stringify({
                protocol_version: '0.3',
                type: 'stream.live',
                occurred_at: '2026-08-22T12:00:00Z',
                scope: { connection_id: 'local' },
                payload: {},
              }),
            },
          },
        });
      });
      return 7 as T;
    }
    return undefined as T;
  }

  public async listen<T>(
    _event: string,
    handler: (event: { payload: T }) => void,
  ): Promise<() => void> {
    this.handler = handler as (event: { payload: unknown }) => void;
    return () => {
      this.handler = undefined;
    };
  }
}

class TextBridge extends FakeBridge {
  public override async invoke<T>(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): Promise<T> {
    if (command === 'gact_http') {
      this.record(command, args, options);
      return frame<T>({
        status: 200,
        status_text: 'OK',
        headers: { 'content-type': 'text/plain' },
        body: '# Notes\n',
      });
    }
    return super.invoke(command, args, options);
  }
}

class ErrorBridge extends FakeBridge {
  public override async invoke<T>(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): Promise<T> {
    if (command === 'gact_http') {
      this.record(command, args, options);
      return frame<T>({
        status: 409,
        status_text: 'Conflict',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          error: {
            error: 'custody_not_cas',
            message: 'Fetch this artifact through its workspace.',
            details: { fetch_via: '/v1/workspaces/ws_1/files/read?path=answer.ts' },
          },
        }),
      });
    }
    return super.invoke(command, args, options);
  }
}

class StartingBridge extends FakeBridge {
  public override async invoke<T>(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): Promise<T> {
    if (command === 'gact_http') {
      this.record(command, args, options);
      return frame<T>({
        status: 503,
        status_text: 'Service Unavailable',
        headers: { 'content-type': 'application/json', 'retry-after': '1' },
        body: JSON.stringify({
          error: {
            error: 'task_runtime_starting',
            message: 'Durable task services are starting.',
            details: { readiness: 'starting', starting: ['task_runtime'] },
            retry_after_s: 1,
          },
        }),
      });
    }
    return super.invoke(command, args, options);
  }
}

class UnavailableHealthBridge extends FakeBridge {
  public override async invoke<T>(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): Promise<T> {
    if (command === 'gact_http') {
      this.record(command, args, options);
      return frame<T>({
        status: 503,
        status_text: 'Service Unavailable',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          healthy: false,
          overall_status: 'unavailable',
          integrations: [],
        }),
      });
    }
    return super.invoke(command, args, options);
  }
}

class BinaryBridge extends FakeBridge {
  public override async invoke<T>(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): Promise<T> {
    if (command === 'gact_http') {
      this.record(command, args, options);
      return frame<T>({
        status: 200,
        status_text: 'OK',
        headers: { 'content-type': 'image/png' },
        body: new Uint8Array([137, 80, 78, 71, 0, 255]),
      });
    }
    return super.invoke(command, args, options);
  }
}

class FailingBridge extends FakeBridge {
  public constructor(private readonly failure: string) {
    super();
  }

  public override async invoke<T>(
    command: string,
    args?: Arguments,
    options?: { headers: Record<string, string> },
  ): Promise<T> {
    if (command === 'gact_http') {
      this.record(command, args, options);
      throw new Error(this.failure);
    }
    return super.invoke(command, args, options);
  }
}

function timeoutOf(bridge: FakeBridge): number | undefined {
  return (bridge.calls[0]?.args?.req as { timeout_ms?: number } | undefined)?.timeout_ms;
}

describe('TauriClioTransport', () => {
  it('refuses a path that resolves to another origin, before calling the bridge', async () => {
    const bridge = new FakeBridge();
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1:17800',
      token: 'secret',
      bridge,
    });

    await expect(
      transport.request({
        method: 'GET',
        path: 'https://attacker.example/steal',
        decode: (value) => value,
      }),
    ).rejects.toMatchObject({ code: 'path_outside_endpoint' });
    expect(bridge.calls.filter((call) => call.command === 'gact_http')).toEqual([]);
  });

  it('routes negotiated REST through the Rust bridge', async () => {
    const bridge = new FakeBridge();
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      token: 'secret',
      bridge,
    });

    await expect(
      transport.request({ method: 'GET', path: '/v1/capabilities', decode: (value) => value }),
    ).resolves.toEqual({ ok: true });

    const request = bridge.calls[0]?.args?.req as {
      headers: Record<string, string>;
      url: string;
    };
    expect(request.url).toBe('http://127.0.0.1/v1/capabilities');
    expect(request.headers.Authorization).toBe('Bearer secret');
    expect(request.headers['X-GACT-Version']).toBe('0.3');
    expect(request.headers['X-A2UI-Version']).toBe('0.9.1');
    expect(request.headers['X-Clio-Locale']).toBe('en');
  });

  it('preserves text responses from the Rust bridge', async () => {
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new TextBridge(),
    });

    await expect(
      transport.request({
        method: 'GET',
        path: '/v1/workspaces/ws/files/read?path=NOTES.md',
        responseType: 'text',
        decode: (value) => String(value),
      }),
    ).resolves.toBe('# Notes\n');
  });

  it('preserves structured errors from the Rust bridge for typed recovery', async () => {
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new ErrorBridge(),
    });

    const request = transport.request({
      method: 'GET',
      path: '/v1/artifacts/art_1/bytes',
      responseType: 'text',
      decode: String,
    });

    await expect(request).rejects.toMatchObject({
      status: 409,
      code: 'custody_not_cas',
      details: { fetch_via: '/v1/workspaces/ws_1/files/read?path=answer.ts' },
    });
  });

  it("carries a starting service's readiness and Retry-After from the Rust bridge", async () => {
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new StartingBridge(),
    });

    await expect(
      transport.request({ method: 'GET', path: '/v1/workspaces', decode: (value) => value }),
    ).rejects.toMatchObject({
      status: 503,
      code: 'task_runtime_starting',
      details: { readiness: 'starting' },
      retryAfterMs: 1000,
    });
  });

  it('decodes an explicitly accepted non-success domain response', async () => {
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new UnavailableHealthBridge(),
    });

    await expect(
      transport.request({
        method: 'GET',
        path: '/v1/health',
        acceptStatuses: [503],
        decode: (value) => value,
      }),
    ).resolves.toEqual({ healthy: false, overall_status: 'unavailable', integrations: [] });
  });

  it('gives a binary body as the bytes the service sent', async () => {
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new BinaryBridge(),
    });

    await expect(
      transport.request({
        method: 'GET',
        path: '/v1/artifacts/plot/bytes',
        responseType: 'bytes',
        decode: (value) => value,
      }),
    ).resolves.toEqual(new Uint8Array([137, 80, 78, 71, 0, 255]));
  });

  it('gives an ordinary call the ordinary budget', async () => {
    const bridge = new FakeBridge();
    const transport = new TauriClioTransport({ endpoint: 'http://127.0.0.1', bridge });

    await transport.request({ method: 'GET', path: '/v1/capabilities', decode: (value) => value });

    expect(timeoutOf(bridge)).toBe(GACT_HTTP_TIMEOUT_MS);
  });

  it('gives a byte transfer in either direction the transfer budget', async () => {
    const uploadBridge = new FakeBridge();
    await new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: uploadBridge,
    }).request({
      method: 'PATCH',
      path: '/v1/workspaces/ws_1/resources/res_1/content',
      rawBody: new Uint8Array([1, 2, 3]),
      decode: () => undefined,
    });
    expect(timeoutOf(uploadBridge)).toBe(GACT_HTTP_TRANSFER_TIMEOUT_MS);
    expect(uploadBridge.calls[0]?.raw).toEqual(new Uint8Array([1, 2, 3]));
    expect(uploadBridge.calls[0]?.args?.req).toMatchObject({ method: 'PATCH' });

    const downloadBridge = new BinaryBridge();
    await new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: downloadBridge,
    }).request({
      method: 'GET',
      path: '/v1/artifacts/plot/bytes',
      responseType: 'bytes',
      decode: (value) => value,
    });
    expect(timeoutOf(downloadBridge)).toBe(GACT_HTTP_TRANSFER_TIMEOUT_MS);
  });

  it('lets a request that knows its own shape name its budget', async () => {
    const bridge = new FakeBridge();
    const transport = new TauriClioTransport({ endpoint: 'http://127.0.0.1', bridge });

    await transport.request({
      method: 'POST',
      path: '/v1/artifacts/art_1/renditions',
      body: { format: 'pdf' },
      timeoutMs: 600_000,
      decode: (value) => value,
    });

    expect(timeoutOf(bridge)).toBe(600_000);
  });

  it('distinguishes a bridge refusal from a dead connection', async () => {
    const oversized = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new FailingBridge(
        'gact_http_response_too_large: response exceeds the 67108864-byte bridge limit',
      ),
    });

    await expect(
      oversized.request({ method: 'GET', path: '/v1/huge', decode: (value) => value }),
    ).rejects.toMatchObject({ code: 'native_response_too_large' });

    const unreachable = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new FailingBridge('gact_http_transport_error: connection refused'),
    });

    await expect(
      unreachable.request({ method: 'GET', path: '/v1/capabilities', decode: (value) => value }),
    ).rejects.toMatchObject({ code: 'native_transport_failed' });

    const unknown = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge: new FailingBridge('the webview went away'),
    });

    await expect(
      unknown.request({ method: 'GET', path: '/v1/capabilities', decode: (value) => value }),
    ).rejects.toMatchObject({ code: 'native_transport_failed' });
  });

  it('turns the keyed Rust SSE event into the shared transport frame', async () => {
    const bridge = new FakeBridge();
    const transport = new TauriClioTransport({
      endpoint: 'http://127.0.0.1',
      bridge,
      clientId: () => 'test-client',
      now: () => '2026-08-22T12:00:01Z',
    });
    const iterator = transport
      .stream({ connection_id: 'local', session_id: 'sess_1' }, '43')
      [Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: {
        cursor: '44',
        eventName: 'stream.live',
        data: {
          protocol_version: '0.3',
          type: 'stream.live',
          occurred_at: '2026-08-22T12:00:00Z',
          scope: { connection_id: 'local' },
          payload: {},
        },
        receivedAt: '2026-08-22T12:00:01Z',
      },
    });
    await iterator.return?.();

    const open = bridge.calls.find((call) => call.command === 'gact_sse_open');
    const headers = (open?.args?.headers ?? {}) as Record<string, string>;
    expect(headers['Last-Event-ID']).toBe('43');
    expect(bridge.calls.some((call) => call.command === 'gact_sse_close')).toBe(true);
  });
});
