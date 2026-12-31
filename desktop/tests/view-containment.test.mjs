// The containment proof of a plugin's page in the desktop app's own webview.
//
// The same hostile page, listeners and judgement as web/e2e/view-containment.spec.ts, driven
// through tauri-driver in the built app: its document, its content policy, its IPC and the
// engine settings of src-tauri/src/view_containment.rs. This is the only place where a page
// could reach Tauri, and where WebKitGTK is proven.
//
// Gated on TAURI_E2E=1, with the same needs and overrides as webview-e2e.test.mjs:
//   CLIO_DESKTOP_APP, TAURI_DRIVER, TAURI_NATIVE_DRIVER, and CLIO_DESKTOP_BACKEND_URL for a
//   running clio-agent on this computer. `openssl` makes the test certificate.
//
// Run: TAURI_E2E=1 xvfb-run -a pnpm --filter @clio/desktop test:containment

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import {
  installHarness,
  installHostilePlugin,
  judge,
  plan,
  REPORTED,
  RUNS,
  startListeners,
  WORKS,
} from '../../web/e2e/view-containment.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.platform === 'win32' ? '.exe' : '';
const home = process.env['USERPROFILE'] ?? process.env['HOME'] ?? '';
const APP =
  process.env['CLIO_DESKTOP_APP'] ??
  resolve(root, 'src-tauri', 'target', 'debug', `clio-desktop${exe}`);
const TAURI_DRIVER =
  process.env['TAURI_DRIVER'] ?? resolve(home, '.cargo', 'bin', `tauri-driver${exe}`);
const NATIVE_DRIVER =
  process.env['TAURI_NATIVE_DRIVER'] ??
  (process.platform === 'win32' ? resolve(root, 'msedgedriver.exe') : '/usr/bin/WebKitWebDriver');
const BACKEND_URL = process.env['CLIO_DESKTOP_BACKEND_URL'] ?? 'http://127.0.0.1:17800';

const missing = [
  process.env['TAURI_E2E'] === '1' ? '' : 'TAURI_E2E=1',
  ...[APP, TAURI_DRIVER, NATIVE_DRIVER].map((path) => (existsSync(path) ? '' : path)),
].filter(Boolean);

async function freePort() {
  const probe = createServer();
  await new Promise((done) => probe.listen(0, '127.0.0.1', done));
  const { port } = probe.address();
  await new Promise((done) => probe.close(done));
  return port;
}

/** Start the app under a driver of its own, with the listeners as its way to the internet. */
async function startApp(listeners) {
  const [port, nativePort] = [await freePort(), await freePort()];
  const proxy = `http://127.0.0.1:${listeners.proxyPort}`;
  // WebKitGTK gets the same as a SOCKS proxy: `socksPort` of the listeners says why.
  const linux = `socks5://127.0.0.1:${listeners.socksPort}`;
  const forGio = process.platform === 'linux' ? linux : proxy;
  const here = '127.0.0.1,localhost,tauri.localhost';
  const driver = spawn(
    TAURI_DRIVER,
    [
      ...['--port', String(port), '--native-port', String(nativePort)],
      ...['--native-driver', NATIVE_DRIVER],
    ],
    {
      detached: process.platform !== 'win32',
      stdio: 'inherit',
      env: {
        ...process.env,
        // GIO reads these, and Edge the last.
        ...{ http_proxy: forGio, https_proxy: forGio, no_proxy: here },
        ...{ HTTP_PROXY: forGio, HTTPS_PROXY: forGio, NO_PROXY: here },
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          `--proxy-server=${proxy} --proxy-bypass-list=${here.replaceAll(',', ';')} ` +
          '--ignore-certificate-errors',
        CLIO_DESKTOP_BACKEND_URL: BACKEND_URL,
      },
    },
  );
  const call = async (method, path, body, timeoutMs = 30_000) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const { value } = await response.json();
    if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(value)}`);
    return value;
  };
  const stop = async () => {
    const ended = new Promise((done) => driver.once('exit', done));
    if (process.platform === 'win32')
      spawn('taskkill', ['/PID', String(driver.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-driver.pid, 'SIGTERM');
    await Promise.race([ended, sleep(5_000)]);
  };
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await call('GET', '/status');
        break;
      } catch (error) {
        if (attempt > 40) throw error;
        await sleep(250);
      }
    }
    const { sessionId } = await call(
      'POST',
      '/session',
      {
        capabilities: {
          alwaysMatch: {
            browserName: 'wry',
            acceptInsecureCerts: true,
            'tauri:options': { application: APP },
          },
        },
      },
      90_000,
    );
    const run = (script, args = []) =>
      call('POST', `/session/${sessionId}/execute/sync`, { script, args });
    /**
     * Press on the app, as a person does: a pointer press in its corner, where nothing is. A click
     * on an element is refused by the driver when the element counts as not interactable.
     */
    const click = async () => {
      const press = [
        { type: 'pointerMove', duration: 0, x: 2, y: 2 },
        { type: 'pointerDown', button: 0 },
        { type: 'pointerUp', button: 0 },
      ];
      const mouse = { type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' } };
      await call('POST', `/session/${sessionId}/actions`, {
        actions: [{ ...mouse, actions: press }],
      });
      await call('DELETE', `/session/${sessionId}/actions`);
    };
    return {
      run,
      click,
      async stop() {
        await call('DELETE', `/session/${sessionId}`).catch(() => undefined);
        await stop();
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

test(
  'a plugin page stays in its frame in the desktop webview',
  { skip: missing.length > 0 && `needs ${missing.join(', ')}`, timeout: 600_000 },
  async (t) => {
    const listeners = await startListeners(BACKEND_URL);
    const plugin = await installHostilePlugin(BACKEND_URL);
    const openings = [];
    const show = async (opening, act, other) => {
      await app.run('window.clioViews.open(...arguments)', [
        opening.id,
        `${listeners.recorderUrl}${opening.frame}`,
        plan(act, listeners, other.id),
      ]);
      const read = () => app.run('return window.clioViews.read(arguments[0])', [opening.id]);
      const until = Date.now() + (act === 'everything' ? 60_000 : 9_000);
      while (!(await read()).done && Date.now() < until) await sleep(500);
      const told = await read();
      await app.run('window.clioViews.close(arguments[0])', [opening.id]);
      return told;
    };
    let engine;
    let containment;
    let app;
    try {
      app = await startApp(listeners);
      for (let attempt = 0; ; attempt += 1) {
        try {
          engine = await app.run('return window.__TAURI_INTERNALS__.invoke("view_engine")');
          break;
        } catch (error) {
          if (attempt > 40) throw error;
          await sleep(500);
        }
      }
      await app.run(`(${installHarness})()`);
      await app.click(); // no engine lets a page start sound before the person used the app
      const address = await app.run('return location.href');
      const other = await plugin.open(engine);
      for (const act of RUNS) {
        const opening = await plugin.open(engine);
        containment = opening.containment;
        openings.push(opening.id);
        const told = await show(opening, act, other);
        if (act === 'everything') {
          assert.equal(told.done, true, 'the page did not get through its attempts');
          assert.ok(told.dropped.every(({ known }) => !known));
        }
        await plugin.close(opening.id);
      }
      assert.equal(new URL(await app.run('return location.href')).origin, new URL(address).origin);
      const got = judge(listeners, openings);
      t.diagnostic(JSON.stringify({ engine, containment, ...got, reports: listeners.reports }));
      assert.deepEqual(got.worked, [...WORKS].sort());
      assert.deepEqual(got.requests, []);
      assert.deepEqual(got.refused, []);
      if (containment === 'contained') assert.deepEqual(got.connections, []);
      else assert.equal(containment, 'requests_only');
      if (process.platform === 'linux') {
        // WebKitGTK is built without WebRTC: no plugin's page has live connections there.
        assert.equal(await app.run('return typeof RTCPeerConnection'), 'undefined');
        t.diagnostic('live connections: this WebKitGTK has no RTCPeerConnection, listed or not');
      }
      // What the engine reports is what CLIO asks the person about.
      const reported = listeners.reports.map(({ blocked }) => blocked);
      for (const attempt of [...REPORTED, 'navigate-location'])
        assert.ok(
          reported.some((blocked) => blocked.includes(`//${attempt}.undeclared.test`)),
          `${attempt} was blocked and not reported`,
        );

      // A service on this computer is reached once the person added it, and CLIO never.
      listeners.records.length = 0;
      const opening = await plugin.open(engine);
      const { host } = new URL(listeners.localUrl);
      const at = () => listeners.records.filter(({ listener }) => listener === 'local');
      await show(opening, 'local', opening);
      assert.deepEqual(at(), [], 'reached before the person was asked');
      const asked = (await plugin.events(opening.id))
        .filter(({ type }) => type === 'view.host.requested')
        .map(({ payload }) => [payload.host, payload.place]);
      assert.deepEqual(asked, [[host, 'this_computer']]);
      await plugin.answer(opening.id, host, true);
      await show(opening, 'local', opening);
      const local = judge(listeners, [opening.id]);
      t.diagnostic(JSON.stringify({ local }));
      assert.ok(at().some(({ path }) => path === '/data'));
      assert.ok(at().some(({ path }) => path.startsWith('/redirect')));
      assert.deepEqual(local.worked, ['local']);
      // What a redirect brings to CLIO is turned away.
      assert.deepEqual(local.requests, []);
      await plugin.close(opening.id);
    } finally {
      await app?.stop();
      plugin.remove();
      listeners.stop();
    }
  },
);
