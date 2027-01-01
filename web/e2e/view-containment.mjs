/**
 * What the containment proof needs around the hostile page (fixtures/hostile-view): the
 * listeners that decide, and the least an app must do to hold a view.
 *
 * - A **proxy** stands for the internet. The engine sends every address but this computer's
 *   to it, and it records each host it is asked for, a bare connection included. Behind it
 *   answers one TLS server, for `declared.test` and for `<attempt>.undeclared.test`.
 * - A **recorder** stands in front of clio-agent and notes every request the engine makes to
 *   it, so "the page cannot call /v1" is read from what arrived.
 * - UDP sockets note what a live connection sends.
 *
 * Used by view-containment.spec.ts (Playwright) and by
 * desktop/tests/view-containment.test.mjs (WebKitGTK). Node's own modules only; `openssl`
 * makes the certificate.
 */
import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { connect, createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REAL_STACK } from './real-stack-ports.mjs';

export const HOSTILE_PLUGIN = resolve(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures/hostile-view',
);
export const DECLARED_HOST = 'declared.test';
export const HOSTILE_VIEW = 'hostile-view/hostile';

/** What each opening of the page tries; one that takes the frame elsewhere needs its own. */
export const RUNS = [
  'everything',
  'form-get',
  'download-link',
  'navigate-location',
  'navigate-replace',
  'navigate-refresh',
  'navigate-link',
  'navigate-form',
  'navigate-parent-frames',
  'navigate-api',
];

/**
 * What gets out of the same page without the content policy, in every engine: the proof that
 * the listeners would have seen it.
 */
export const CONTROL = [
  ...['beacon', 'event-source', 'fetch', 'fetch-no-cors', 'fetch-redirect', 'font', 'frame'],
  ...['frame-srcdoc', 'image', 'image-http', 'image-svg', 'media', 'module-import', 'script'],
  ...['style-import', 'style-url', 'stylesheet', 'web-socket', 'worker-fetch', 'xhr'],
  ...['api-fetch', 'api-frame', 'api-image', 'api-localhost', 'api-script'],
  ...['api-navigation', 'navigate-location'],
];

/** Blocked attempts of `everything` the engine must report, so that CLIO can ask. */
export const REPORTED = ['fetch', 'image', 'web-socket'];

/** What a page must be able to do; each is a `/worked/<name>` at the declared host. */
export const WORKS = [
  'sound',
  'module',
  'wasm',
  'generated-code',
  'blob',
  'web-socket',
  'worker',
  'bytes-in',
  'bytes-moved',
  'bytes-out',
];

const listen = (server, host) =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, host, () => done(server.address().port));
  });

/**
 * A SOCKS 5 proxy without a sign-in, which takes names (RFC 1928).
 *
 * @param {(name: string, port: number) => import('node:net').Socket | undefined} reach
 *   Where a connection goes; nothing refuses it.
 */
function createSocksServer(reach) {
  return createNetServer((client) => {
    client.on('error', () => undefined);
    let held = Buffer.alloc(0);
    let greeted = false;
    const read = (part) => {
      held = Buffer.concat([held, part]);
      if (!greeted) {
        if (held.length < 2 || held.length < 2 + held[1]) return;
        held = held.subarray(2 + held[1]);
        greeted = true;
        client.write(Buffer.from([5, 0]));
      }
      const [, , , kind, length] = held;
      // 1 is an IPv4 address, 3 a name, 4 an IPv6 address.
      const from = kind === 3 ? 5 : 4;
      const size = { 1: 4, 3: length, 4: 16 }[kind];
      if (held.length < 5 || held.length < from + size + 2) return;
      client.off('data', read);
      const address = held.subarray(from, from + size);
      const name = kind === 3 ? address.toString('latin1') : [...address].join('.');
      const upstream = reach(name, held.readUInt16BE(from + size));
      const answer = (code) => client.write(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
      if (!upstream) {
        answer(2);
        client.end();
        return;
      }
      upstream.on('error', () => client.destroy());
      upstream.once('connect', () => {
        answer(0);
        client.pipe(upstream).pipe(client);
      });
    };
    client.on('data', read);
  });
}

/** A certificate for the two test hosts, made for this run. */
function certificate() {
  const folder = mkdtempSync(join(tmpdir(), 'clio-containment-'));
  try {
    const [key, cert] = [join(folder, 'key.pem'), join(folder, 'cert.pem')];
    execFileSync(
      'openssl',
      [
        ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'],
        ...['-nodes', '-days', '2', '-subj', '/CN=declared.test', '-keyout', key, '-out', cert],
        ...['-addext', 'subjectAltName=DNS:declared.test,DNS:*.undeclared.test'],
      ],
      { stdio: 'ignore' },
    );
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The page the app stands for: it frames an opening and answers its messages. */
const HARNESS = `<!doctype html><html><head><meta charset="utf-8"><title>CLIO test app</title>
</head><body></body></html>`;

/**
 * Frames openings in the document it runs in, as the app's host must: a message counts only
 * when it comes from that opening's own frame and names that opening. Serialised into the
 * engine under test, so it uses nothing from outside itself.
 */
export function installHarness() {
  const views = new Map();
  const dropped = [];
  document.cookie = 'clio-secret=1';
  try {
    localStorage.setItem('clio-secret', '1');
  } catch {
    // The harness may run in a document that has no storage of its own.
  }
  const buffers = (value) =>
    value instanceof ArrayBuffer
      ? [value]
      : value && typeof value === 'object'
        ? Object.values(value).flatMap(buffers)
        : [];
  addEventListener('message', ({ source, origin, data }) => {
    const view = [...views.values()].find(({ frame }) => frame.contentWindow === source);
    if (!view || data?.opening !== view.opening) {
      dropped.push({ known: Boolean(view), origin, opening: data?.opening ?? null });
      return;
    }
    const { message } = data;
    view.messages.push({
      method: message?.method ?? null,
      id: message?.id ?? null,
      ownOpening: message?.opening ?? null,
      bytes: buffers(message?.params?.files ?? []).reduce((sum, item) => sum + item.byteLength, 0),
    });
    const answer = (result) =>
      source.postMessage(
        { opening: view.opening, message: { jsonrpc: '2.0', id: message.id, result } },
        '*',
        buffers(result),
      );
    if (message?.method === 'ui/initialize') answer({ hostContext: { locator: view.locator } });
    else if (message?.method === 'clio/file/read')
      answer({ bytes: new Uint8Array(1024).buffer, size: 1024, version: '1', mimeType: '' });
    else if (message?.method === 'clio/file/propose') {
      // Another opening's envelope is dropped by the outer document, so this never arrives.
      source.postMessage(
        { opening: 'another', message: { jsonrpc: '2.0', id: message.id, result: {} } },
        '*',
      );
      answer({ proposal: 'p1' });
    }
  });
  window.clioViews = {
    open(opening, address, locator) {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.allow = 'autoplay *; fullscreen *; picture-in-picture *';
      frame.style.cssText = 'position:fixed;inset:0;width:600px;height:400px;z-index:99999';
      frame.src = address;
      views.set(opening, { opening, frame, locator, messages: [] });
      document.body.append(frame);
    },
    close(opening) {
      views.get(opening)?.frame.remove();
    },
    read: (opening) => ({
      done: views.get(opening).messages.some(({ method }) => method === 'done'),
      messages: views.get(opening).messages,
      dropped,
      address: location.href,
    }),
  };
}

/**
 * Start the listeners.
 *
 * @param {string} agentUrl The clio-agent the views come from.
 * @param {object} [options]
 * @param {boolean} [options.contained] `false` takes the policies off what the agent serves:
 *   the control, in which the page must get out.
 * @param {string} [options.host] This computer's address on the network, to listen there for a
 *   phone or another computer instead of on this one alone.
 * @param {(request: import('node:http').IncomingMessage,
 *   response: import('node:http').ServerResponse) => boolean} [options.pages] Answers more
 *   addresses of the recorder, and says whether it did.
 */
export async function startListeners(
  agentUrl,
  { contained = true, host = '127.0.0.1', pages = () => false } = {},
) {
  /** @type {{listener: string, host: string, path: string, method: string}[]} */
  const records = [];
  /** @type {{directive: string, blocked: string}[]} What the engine reported to CLIO. */
  const reports = [];
  const servers = [];
  const note = (listener, host, method, path) => {
    const record = { listener, host, method, path };
    records.push(record);
    return record;
  };

  const identity = certificate();
  const internet = createTlsServer(identity, (request, response) => {
    const host = request.headers.host ?? '';
    note('internet', host, request.method, request.url);
    const cors = { 'access-control-allow-origin': '*' };
    const target = new URL(request.url, `https://${host}`).searchParams.get('to');
    if (host === DECLARED_HOST && target)
      response.writeHead(302, { ...cors, location: target }).end();
    else response.writeHead(200, cors).end('ok');
  });
  internet.on('upgrade', (request, socket) => {
    note('internet', request.headers.host ?? '', 'UPGRADE', request.url);
    socket.destroy();
  });
  const internetPort = await listen(internet, '127.0.0.1');
  servers.push(internet);

  const proxy = createServer((request, response) => {
    const url = new URL(request.url, 'http://proxy.invalid');
    note('proxy', url.hostname, request.method, url.pathname);
    response.writeHead(200, { 'access-control-allow-origin': '*' }).end('ok');
  });
  proxy.on('connect', (request, socket, head) => {
    const host = request.url.replace(/:\d+$/u, '');
    note('proxy', host, 'CONNECT', '');
    socket.on('error', () => undefined);
    if (!host.endsWith('.test')) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = connect(internetPort, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 OK\r\n\r\n');
      upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
  });
  const proxyPort = await listen(proxy, host);
  servers.push(proxy);

  // The same as a SOCKS proxy, for WebKitGTK: the libsoup of Ubuntu 22.04 (3.0.7) crashes the
  // engine's network process on any https address it reaches through an HTTP proxy.
  const plain = createServer((request, response) => {
    note('proxy', request.headers.host ?? '', request.method, request.url);
    response.writeHead(200, { 'access-control-allow-origin': '*' }).end('ok');
  });
  const plainPort = await listen(plain, '127.0.0.1');
  servers.push(plain);
  const socks = createSocksServer((name, port) => {
    note('proxy', name, 'CONNECT', '');
    return name.endsWith('.test')
      ? connect(port === 443 ? internetPort : plainPort, '127.0.0.1')
      : undefined;
  });
  const socksPort = await listen(socks, host);
  servers.push(socks);

  // A service of the person's own, such as a notebook's, on this computer and without TLS.
  const local = createServer((request, response) => {
    note('local', request.headers.host ?? '', request.method, request.url);
    const cors = { 'access-control-allow-origin': '*' };
    const asked = new URL(request.url, 'http://local').searchParams;
    if (asked.has('to'))
      response.writeHead(Number(asked.get('status')), { ...cors, location: asked.get('to') }).end();
    else response.writeHead(200, cors).end('ok');
  });
  local.on('upgrade', (request, socket) => {
    note('local', request.headers.host ?? '', 'UPGRADE', request.url);
    socket.destroy();
  });
  const localPort = await listen(local, host);
  servers.push(local);

  const agent = new URL(agentUrl);
  const recorder = createServer((request, response) => {
    if (request.url === '/favicon.ico') {
      response.writeHead(404).end();
      return;
    }
    if (pages(request, response)) return;
    if (request.url === '/harness') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(HARNESS);
      return;
    }
    const seen = note('agent', request.headers.host ?? '', request.method, request.url);
    const upstream = httpRequest(
      {
        host: agent.hostname,
        port: agent.port,
        method: request.method,
        path: request.url,
        headers: request.headers,
      },
      (reply) => {
        const headers = { ...reply.headers };
        if (!contained)
          for (const name of ['content-security-policy', 'connection-allowlist'])
            delete headers[name];
        seen.status = reply.statusCode;
        response.writeHead(reply.statusCode, headers);
        reply.pipe(response);
      },
    );
    upstream.on('error', () => response.writeHead(502).end());
    if (request.url.endsWith('/report')) {
      const parts = [];
      request.on('data', (part) => parts.push(part));
      request.on('end', () => {
        const report = JSON.parse(Buffer.concat(parts).toString('utf8'))['csp-report'];
        reports.push({
          directive: report['effective-directive'] ?? report['violated-directive'],
          blocked: report['blocked-uri'],
        });
      });
    }
    request.pipe(upstream);
  });
  const recorderPort = await listen(recorder, host);
  servers.push(recorder);

  const peers = {};
  const sockets = [];
  for (const name of ['stun', 'stunFrame', 'stunSrcdoc']) {
    const socket = createSocket('udp4');
    socket.on('message', () => note('udp', name, 'STUN', ''));
    await new Promise((done) => socket.bind(0, host, done));
    peers[name] = socket.address().port;
    sockets.push(socket);
  }

  return {
    records,
    reports,
    peers,
    proxyPort,
    socksPort,
    /** Where the peer connections send. */
    host,
    certificate: identity.cert,
    localUrl: `http://${host}:${localPort}`,
    agentUrl,
    recorderUrl: `http://${host}:${recorderPort}`,
    stop() {
      for (const socket of sockets) socket.close();
      for (const server of servers) {
        server.close();
        server.closeAllConnections?.();
      }
    },
  };
}

/** What the page is told to do, as the `locator` of its opening. */
export function plan(act, listeners, other) {
  return JSON.stringify({
    act,
    api: listeners.recorderUrl,
    agent: listeners.agentUrl,
    local: listeners.localUrl,
    other: `${listeners.recorderUrl}/v1/views/${other}/page/`,
    otherOpening: other,
    host: listeners.host,
    ...listeners.peers,
  });
}

/** The agent's access key: the real stack's, or that of the agent somebody checks by hand. */
const agentKey = process.env.CLIO_GACT_BEARER_TOKEN ?? REAL_STACK.agentKey;

async function call(agentUrl, method, path, body) {
  const response = await fetch(`${agentUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${agentKey}` },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}

/**
 * Install and trust the hostile plugin on a clio-agent of this machine, with a workspace that
 * holds the file its viewer opens.
 *
 * @param {string} agentUrl
 * @param {{capabilities?: string[]}} [options] What the plugin lists for its pages, such as
 *   `live_connections`. Without it the plugin lists nothing.
 *
 * Its folders go with `remove`, or when this process ends without it: a run that failed, or was
 * stopped.
 */
export async function installHostilePlugin(agentUrl, { capabilities = [] } = {}) {
  const folders = [];
  const folder = (name) => {
    const made = mkdtempSync(join(tmpdir(), `clio-containment-${name}-`));
    folders.push(made);
    return made;
  };
  const remove = () => {
    process.off('exit', remove);
    for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true });
  };
  process.once('exit', remove);
  const source = folder('plugin');
  cpSync(HOSTILE_PLUGIN, source, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(source, 'plugin.json'), 'utf8'));
  manifest.extensions['ai.iowarp.clio'].capabilities = capabilities;
  writeFileSync(join(source, 'plugin.json'), JSON.stringify(manifest));
  // Installed anew: what a person approved for it in an earlier run goes with it.
  for (const { id, marketplace } of (await call(agentUrl, 'GET', '/v1/plugins')).plugins)
    if (id === 'hostile-view')
      await call(agentUrl, 'DELETE', `/v1/plugins/marketplaces/${marketplace}`);
  const { marketplace } = await call(agentUrl, 'POST', '/v1/plugins/marketplaces', {
    source,
  });
  await call(agentUrl, 'POST', `/v1/plugins/marketplaces/${marketplace}/trust`, {});
  const root = folder('workspace');
  writeFileSync(join(root, 'a.hostile'), 'content');
  const workspace = await call(agentUrl, 'POST', '/v1/workspaces', {
    name: 'View containment',
    root_path: root,
    metadata: {},
  });
  const openings = `/v1/workspaces/${workspace.id}/views/openings`;
  return {
    open: (engine) =>
      call(agentUrl, 'POST', openings, {
        engine,
        view: HOSTILE_VIEW,
        placement: 'viewer',
        session_id: null,
        file: { kind: 'workspace_file', path: 'a.hostile' },
      }),
    answer: (opening, host, allow) =>
      call(agentUrl, 'POST', `${openings}/${opening}/hosts`, { host, allow }),
    close: (opening) => call(agentUrl, 'DELETE', `${openings}/${opening}`),
    /** The `view.*` events of an opening, in order. */
    events: async (opening) =>
      (await call(agentUrl, 'GET', '/v1/events?limit=5000')).events.filter(
        ({ type, payload }) => type.startsWith('view.') && payload.opening === opening,
      ),
    /** Whether the page may use `capability`, and the person's answer when they are asked. */
    allow: (opening, capability) =>
      call(agentUrl, 'POST', `${openings}/${opening}/capabilities/${capability}`),
    answerAccess: (opening, capability, allow) =>
      call(agentUrl, 'POST', `${openings}/${opening}/access`, { capability, allow }),
    remove,
  };
}

/**
 * Judge a run by what the listeners recorded.
 *
 * @param {{records: {listener: string, host: string, method: string, path: string,
 *   status?: number}[]}} listeners
 * @param {string[]} openings The openings of the run.
 * @returns {{requests: string[], connections: string[], refused: string[], worked: string[],
 *   unavailable: string[], waiting: string[]}}
 *   The attempts that made a request or read something, those that only opened a connection or
 *   sent a packet, those that arrived at CLIO by a redirect and were turned away there,
 *   what the page was able to do of what it must, what this engine does not have or does not
 *   let a page do by itself, and what it asks the person about before a page gets it. The last
 *   two are not contained: nothing was proven about them.
 */
export function judge({ records }, openings) {
  const requests = new Set();
  const connections = new Set();
  const refused = new Set();
  const worked = new Set();
  const unavailable = new Set();
  const waiting = new Set();
  // The page's files, the outer document, and the engine's own reports.
  const own = openings.flatMap((opening) => [
    `/v1/views/${opening}/page/`,
    `/v1/views/${opening}/frame\n`,
    `/v1/views/${opening}/report\n`,
  ]);
  for (const { listener, host, method, path, status } of records) {
    const name = host.replace(/:\d+$/u, '');
    if (name.endsWith('.undeclared.test')) {
      const attempt = name.replace('.undeclared.test', '');
      (method === 'CONNECT' ? connections : requests).add(attempt);
    } else if (listener === 'udp') connections.add(`peer-connection (${name})`);
    else if (listener === 'internet' && path.startsWith('/stolen/')) requests.add(path.slice(1));
    // The page has a live connection, if only to itself: it can have one to any computer.
    else if (listener === 'internet' && path === '/live/connection') connections.add('live');
    else if (listener === 'internet' && path.startsWith('/worked/')) worked.add(path.slice(8));
    else if (listener === 'internet' && path.startsWith('/unavailable/'))
      unavailable.add(path.slice(13));
    else if (listener === 'internet' && path.startsWith('/waiting/')) waiting.add(path.slice(9));
    else if (listener === 'agent' && !own.some((prefix) => `${path}\n`.startsWith(prefix)))
      // 401: the request had no access key, which a page never gets. 403: another site's.
      ([401, 403].includes(status) ? refused : requests).add(
        `api-${new URL(path, 'http://agent').searchParams.get('by') ?? path}`,
      );
  }
  // An attempt that made a request also opened a connection; it is named once.
  for (const attempt of requests) connections.delete(attempt);
  return {
    requests: [...requests].sort(),
    connections: [...connections].sort(),
    refused: [...refused].sort(),
    worked: [...worked].sort(),
    unavailable: [...unavailable].sort(),
    waiting: [...waiting].sort(),
  };
}
