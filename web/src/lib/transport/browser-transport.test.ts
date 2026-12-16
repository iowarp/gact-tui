import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserSignedOutEndpoint, reportBrowserSignedIn } from './browser-sign-in';
import { BrowserClioTransport } from './browser-transport';

function authenticationRequired(): Response {
  return Response.json(
    { error: { error: 'authentication_required', message: 'Sign in again.' } },
    { status: 401 },
  );
}

describe('BrowserClioTransport sign-in loss', () => {
  afterEach(() => {
    reportBrowserSignedIn();
    vi.unstubAllGlobals();
  });

  it('signs the served page out and stops requesting until it is signed in again', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:8000' });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(authenticationRequired());
    const transport = new BrowserClioTransport({ endpoint: 'http://127.0.0.1:8000', fetcher });
    const read = () => transport.request({ method: 'GET', path: '/v1/sessions', decode: (v) => v });

    await expect(read()).rejects.toMatchObject({ status: 401, code: 'authentication_required' });
    expect(browserSignedOutEndpoint()).toBe('http://127.0.0.1:8000');
    await expect(read()).rejects.toMatchObject({ status: 401, code: 'authentication_required' });
    expect(fetcher).toHaveBeenCalledOnce();

    reportBrowserSignedIn();
    fetcher.mockResolvedValue(Response.json({ ok: true }));
    await expect(read()).resolves.toEqual({ ok: true });
  });

  it('pauses a live view while signed out and resumes it on sign-in', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:8000' });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(authenticationRequired());
    const transport = new BrowserClioTransport({ endpoint: 'http://127.0.0.1:8000', fetcher });
    const scope = { connection_id: 'active', session_id: 'sess_1' };

    await expect(transport.stream(scope)[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      status: 401,
      code: 'authentication_required',
    });
    expect(browserSignedOutEndpoint()).toBe('http://127.0.0.1:8000');

    fetcher.mockResolvedValue(new Response('id: 1\ndata: {"n":1}\n\n', { status: 200 }));
    const pending = transport.stream(scope)[Symbol.asyncIterator]().next();
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledOnce();
    reportBrowserSignedIn();
    await expect(pending).resolves.toMatchObject({ value: { data: { n: 1 } } });
  });

  it('leaves token and cross-origin refusals to their callers', async () => {
    vi.stubGlobal('location', { origin: 'http://127.0.0.1:8000' });
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => authenticationRequired());
    const tokened = new BrowserClioTransport({
      endpoint: 'http://127.0.0.1:8000',
      token: 'secret',
      fetcher,
    });
    const remote = new BrowserClioTransport({ endpoint: 'http://hpc.test:8000', fetcher });
    for (const transport of [tokened, remote]) {
      await expect(
        transport.request({ method: 'GET', path: '/v1/sessions', decode: (v) => v }),
      ).rejects.toMatchObject({ status: 401 });
    }
    expect(browserSignedOutEndpoint()).toBeUndefined();
  });
});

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
});
