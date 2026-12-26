import { describe, expect, it, vi } from 'vitest';
import { BrowserClioTransport } from './browser-transport';

describe('BrowserClioTransport', () => {
  it('refuses a path that resolves to another origin, before sending the token', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    const transport = new BrowserClioTransport({
      endpoint: 'http://clio.test',
      token: 'secret',
      fetcher,
    });

    for (const path of ['https://attacker.example/x', 'http://clio.test:8080/x']) {
      await expect(
        transport.request({ method: 'GET', path, decode: (value) => value }),
      ).rejects.toMatchObject({ code: 'path_outside_endpoint' });
      const stream = transport.stream({ connection_id: 'c1', path })[Symbol.asyncIterator]();
      await expect(stream.next()).rejects.toMatchObject({ code: 'path_outside_endpoint' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('still accepts an absolute URL on its own origin', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}'));
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });

    await transport.request({
      method: 'GET',
      path: 'http://clio.test/v1/capabilities',
      decode: (value) => value,
    });
    expect(fetcher.mock.calls[0]?.[0]).toBe('http://clio.test/v1/capabilities');
  });

  it('decodes an empty 204 response without attempting JSON parsing', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });
    const decode = vi.fn(() => undefined);

    await expect(
      transport.request({ method: 'POST', path: '/v1/sessions/sess_1/cancel', decode }),
    ).resolves.toBeUndefined();

    expect(decode).toHaveBeenCalledWith(undefined);
    expect(fetcher).toHaveBeenCalledOnce();
    const [, options] = fetcher.mock.calls[0] ?? [];
    expect(options?.method).toBe('POST');
    expect(new Headers(options?.headers).get('X-GACT-Version')).toBe('0.3');
    expect(new Headers(options?.headers).get('X-Clio-Locale')).toBe('en');
  });

  it('returns authoritative text responses without attempting JSON parsing', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('export const answer = 42\n', { status: 200 }));
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });

    await expect(
      transport.request({
        method: 'GET',
        path: '/v1/workspaces/ws_1/files/read?path=answer.ts',
        responseType: 'text',
        decode: (value) => String(value),
      }),
    ).resolves.toBe('export const answer = 42\n');
  });

  it('preserves binary response bytes without decoding them as text', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 0, 255]);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { status: 200 }));
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });

    await expect(
      transport.request({
        method: 'GET',
        path: '/v1/artifacts/plot/bytes',
        responseType: 'bytes',
        decode: (value) => value,
      }),
    ).resolves.toEqual(bytes);
  });

  it('preserves structured server errors for typed recovery', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          error: {
            error: 'custody_not_cas',
            message: 'Fetch this artifact through its workspace.',
            details: { fetch_via: '/v1/workspaces/ws_1/files/read?path=answer.ts' },
          },
        },
        { status: 409, statusText: 'Conflict' },
      ),
    );
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });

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

  it("carries a starting service's readiness and its Retry-After header", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          error: {
            error: 'task_runtime_starting',
            message: 'Durable task services are starting.',
            details: { readiness: 'starting', starting: ['task_runtime'] },
          },
        },
        { status: 503, headers: { 'Retry-After': '2' } },
      ),
    );
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });

    await expect(
      transport.request({ method: 'GET', path: '/v1/workspaces', decode: (value) => value }),
    ).rejects.toMatchObject({
      status: 503,
      code: 'task_runtime_starting',
      details: { readiness: 'starting' },
      retryAfterMs: 2000,
    });
  });

  it('decodes an explicitly accepted non-success domain response', async () => {
    const body = { healthy: false, overall_status: 'unavailable', integrations: [] };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(body, { status: 503, statusText: 'Unavailable' }));
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });

    await expect(
      transport.request({
        method: 'GET',
        path: '/v1/health',
        acceptStatuses: [503],
        decode: (value) => value,
      }),
    ).resolves.toEqual(body);
  });

  it('preserves FastAPI detail-wrapped errors for typed recovery', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          detail: {
            error: {
              error: 'not_found',
              message: 'MCP App instance not found',
              recoverable: false,
            },
          },
        },
        { status: 404, statusText: 'Not Found' },
      ),
    );
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });

    const request = transport.request({
      method: 'GET',
      path: '/v1/sessions/sess_1/mcp-apps/app_1?data_ref=opaque-ref',
      decode: String,
    });

    await expect(request).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
      message: 'MCP App instance not found',
    });
  });

  it('cancels the response reader when a session stream is aborted', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise(() => undefined),
      cancel,
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 200 }));
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });
    const controller = new AbortController();
    const iterator = transport
      .stream({ connection_id: 'active', session_id: 'sess_1' }, undefined, controller.signal)
      [Symbol.asyncIterator]();

    const pending = iterator.next();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    controller.abort();

    await expect(pending).resolves.toEqual({ done: true, value: undefined });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('releases an open SSE stream on beforeunload without throwing', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise(() => undefined),
      cancel,
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 200 }));
    const unloadTarget = new EventTarget();
    const transport = new BrowserClioTransport({
      endpoint: 'http://clio.test',
      fetcher,
      unloadTarget,
    });
    const controller = new AbortController();
    const iterator = transport
      .stream({ connection_id: 'auth-global' }, undefined, controller.signal)
      [Symbol.asyncIterator]();

    const pending = iterator.next();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    unloadTarget.dispatchEvent(new Event('beforeunload'));

    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).resolves.toEqual({ done: true, value: undefined });
  });

  it('completes cleanly after unload grace on cancelled navigation so callers reconnect', async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        pull: () => new Promise(() => undefined),
        cancel,
      });
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 200 }));
      const unloadTarget = new EventTarget();
      const transport = new BrowserClioTransport({
        endpoint: 'http://clio.test',
        fetcher,
        unloadTarget,
      });
      const controller = new AbortController();
      const iterator = transport
        .stream({ connection_id: 'auth-global' }, 'cur_10', controller.signal)
        [Symbol.asyncIterator]();

      const pending = iterator.next();
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      const [, init] = fetcher.mock.calls[0] ?? [];
      expect(new Headers(init?.headers).get('Last-Event-ID')).toBe('cur_10');

      unloadTarget.dispatchEvent(new Event('beforeunload'));
      await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(2_000);

      await expect(pending).resolves.toEqual({ done: true, value: undefined });
      expect(controller.signal.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves starting refusal metadata and Retry-After on SSE streams', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          error: {
            error: 'task_runtime_starting',
            message: 'Durable task services are starting.',
            details: { readiness: 'starting', starting: ['task_runtime'] },
            retry_after_s: 1,
          },
        },
        { status: 503, headers: { 'Retry-After': '1' } },
      ),
    );
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });
    const iterator = transport
      .stream({ connection_id: 'auth-global' })
      [Symbol.asyncIterator]();

    await expect(iterator.next()).rejects.toMatchObject({
      status: 503,
      code: 'task_runtime_starting',
      details: { readiness: 'starting' },
      retryAfterMs: 1000,
    });
  });

  it('keeps genuine SSE startup failures distinct from starting refusals', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          error: {
            error: 'task_runtime_unavailable',
            message: 'Task runtime startup failed.',
            details: { readiness: 'failed' },
          },
        },
        { status: 503 },
      ),
    );
    const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });
    const iterator = transport
      .stream({ connection_id: 'auth-global' })
      [Symbol.asyncIterator]();

    await expect(iterator.next()).rejects.toMatchObject({
      status: 503,
      code: 'task_runtime_unavailable',
      details: { readiness: 'failed' },
      retryAfterMs: undefined,
    });
  });
});
