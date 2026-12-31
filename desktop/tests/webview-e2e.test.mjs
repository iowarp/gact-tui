// Real WebView e2e — drives the ACTUAL Tauri desktop app (WebView2) via
// tauri-driver + msedgedriver, not the pure-web Playwright shortcut. This
// is the only test that exercises clicks through the real WebView and the
// real gact_http / SSE-bridge / supervisor stack.
//
// Gated on TAURI_E2E=1 because it needs:
//   - a production-debug build at src-tauri/target/debug/clio-desktop{.exe}
//     (pnpm --filter @clio/desktop tauri:build:debug)
//   - a native WebDriver matching the platform WebView
//     ($TAURI_NATIVE_DRIVER or desktop/msedgedriver.exe on Windows)
//   - tauri-driver on PATH (cargo install tauri-driver)
//   - a live GACT-compatible backend at CLIO_DESKTOP_BACKEND_URL (default
//     :17800; the app attaches first)
//
// Optional overrides:
//   CLIO_DESKTOP_APP=/path/to/clio-desktop{.exe}
//   TAURI_DRIVER=/path/to/tauri-driver{.exe}
//   TAURI_NATIVE_DRIVER=/path/to/WebKitWebDriver or msedgedriver.exe
//   CLIO_DESKTOP_SCREENSHOT_DIR=/path/to/screenshots
//   CLIO_DESKTOP_MANAGED_MODE=1 (exercise a bundled app's private backend)
//
// Run: TAURI_E2E=1 pnpm --filter @clio/desktop test:webview

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REAL_STACK } from '../../web/e2e/real-stack-ports.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

const defaultApp =
  process.platform === 'win32'
    ? resolve(root, 'src-tauri', 'target', 'debug', 'clio-desktop.exe')
    : resolve(root, 'src-tauri', 'target', 'debug', 'clio-desktop');
function findOnPath(name) {
  for (const dir of (process.env['PATH'] ?? '').split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    const candidate = resolve(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function firstExisting(paths) {
  return paths.find((candidate) => candidate && existsSync(candidate)) ?? '';
}

const home = process.env['USERPROFILE'] ?? process.env['HOME'] ?? '';
const defaultNativeDriver =
  process.platform === 'win32'
    ? resolve(root, 'msedgedriver.exe')
    : firstExisting([
        findOnPath('WebKitWebDriver'),
        findOnPath('webkit2gtk-driver'),
        resolve(
          root,
          '..',
          '..',
          'tmp',
          'webkit-driver-local',
          'root',
          'usr',
          'bin',
          'WebKitWebDriver',
        ),
      ]);
const defaultTauriDriver =
  process.platform === 'win32'
    ? resolve(home, '.cargo', 'bin', 'tauri-driver.exe')
    : (findOnPath('tauri-driver') ?? resolve(home, '.cargo', 'bin', 'tauri-driver'));
const APP = process.env['CLIO_DESKTOP_APP'] ?? defaultApp;
const DRIVER =
  process.env['TAURI_NATIVE_DRIVER'] ?? process.env['MSEDGEDRIVER'] ?? defaultNativeDriver;
const TAURI_DRIVER = process.env['TAURI_DRIVER'] ?? defaultTauriDriver;
const SCREENSHOT_DIR =
  process.env['CLIO_DESKTOP_SCREENSHOT_DIR'] ?? resolve(root, '..', 'web', 'screenshots', 'audit');
const CHAT_ONLY = process.env['TAURI_E2E_CHAT_ONLY'] === '1';
const MANAGED_MODE = process.env['CLIO_DESKTOP_MANAGED_MODE'] === '1';
const BACKEND_URL = process.env['CLIO_DESKTOP_BACKEND_URL'] ?? 'http://127.0.0.1:17800';
const WORKSPACE_ID = process.env['CLIO_DESKTOP_WORKSPACE_ID'] ?? 'ws_default';
const PORT = 4444;
const BASE = `http://127.0.0.1:${PORT}`;
const WD_REQUEST_TIMEOUT_MS = 30_000;
// Session creation launches the app and waits for the first WebView attach —
// a cold debug WebKitGTK boot of the full web bundle can exceed the generic
// request budget on a 2-core runner (proven by CI: driver ready, app stderr
// visible, POST /session aborted at exactly 30s). It gets its own budget.
const NEW_SESSION_TIMEOUT_MS = 90_000;
const API_REQUEST_TIMEOUT_MS = 15_000;
const EL = 'element-6066-11e4-a52e-4f735466cecf';
const SHELL_SELECTOR =
  'section[aria-label="Session workspace"], nav[aria-label="Workspace navigation"]';
// The composer is a contenteditable rich editor, not a textarea: reference
// tokens are real DOM nodes inside it. Its role is `combobox` while the mention
// popover contract is attached and `textbox` on builds without it, so the probe
// accepts either rather than pinning the a11y contract from the desktop side.
const COMPOSER_SELECTOR =
  'div[contenteditable="true"][role="combobox"], div[contenteditable="true"][role="textbox"]';
const SESSION_COMPOSER_SELECTOR = COMPOSER_SELECTOR.split(', ')
  .map((selector) => `[data-slot="session-transcript"] ${selector}`)
  .join(', ');
// The editor mirrors its plain-text value into a hidden input so form
// submission and any `.value` read have one authoritative source.
const COMPOSER_VALUE_SELECTOR = 'input[name="message"]';
const SUBMIT_SELECTOR = 'button[aria-label="Send"]';
const RESPONSE_SELECTOR = '[data-interaction-kind="permission"]';
const DRIVER_START_ATTEMPTS = 2;
const DRIVER_READY_TIMEOUT_MS = 10_000;

// The native app's supervisor attaches through the brand's attach URL env var
// (gen/brand-backend.json). Keep the WebView test's backend URL and the
// launched app's attach target in lockstep so the test never seeds one
// backend and inspects another.
const ATTACH_URL_ENV = JSON.parse(
  readFileSync(resolve(root, 'src-tauri', 'gen', 'brand-backend.json'), 'utf8'),
).attachUrlEnv;
if (!MANAGED_MODE && !process.env[ATTACH_URL_ENV]) {
  process.env[ATTACH_URL_ENV] = BACKEND_URL;
}
if (!MANAGED_MODE && !process.env['CLIO_PORT']) {
  try {
    const parsed = new URL(BACKEND_URL);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      process.env['CLIO_PORT'] = parsed.port;
    }
  } catch {
    // BACKEND_URL validation happens when the API calls run.
  }
}

const missing = [];
if (process.env['TAURI_E2E'] !== '1') missing.push('TAURI_E2E=1');
if (!existsSync(APP)) missing.push(`desktop app: ${APP}`);
if (!DRIVER || !existsSync(DRIVER)) missing.push('native WebDriver');
if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
const enabled = missing.length === 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Windows has no process group to signal: killing tauri-driver terminates that
 * one process and leaves msedgedriver and the app it spawned running, still
 * holding the WebDriver port, so the next run's driver cannot bind it. taskkill
 * /T is the only way to take the tree down.
 */
function killWindowsTree(pid) {
  return new Promise((resolveKill) => {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    killer.once('exit', () => resolveKill());
    killer.once('error', () => resolveKill());
  });
}

async function terminateDriverTree(driver) {
  if (driver.exitCode !== null || driver.signalCode !== null) return;
  const exited = new Promise((resolveExit) => driver.once('exit', () => resolveExit(true)));
  const signal = (name) => {
    if (process.platform !== 'win32' && driver.pid) {
      try {
        process.kill(-driver.pid, name);
        return;
      } catch {
        // The process group may have already exited; fall back to the direct child.
      }
    }
    driver.kill(name);
  };
  signal('SIGTERM');
  if (await Promise.race([exited, sleep(3_000).then(() => false)])) return;
  signal('SIGKILL');
  if (await Promise.race([exited, sleep(3_000).then(() => false)])) return;
  if (process.platform === 'win32' && driver.pid) {
    await killWindowsTree(driver.pid);
    await Promise.race([exited, sleep(3_000).then(() => false)]);
  }
  driver.unref();
}

function startDriver() {
  return spawn(TAURI_DRIVER, ['--native-driver', DRIVER, '--port', String(PORT)], {
    detached: process.platform !== 'win32',
    stdio: 'inherit',
  });
}

async function waitForDriverReady(driver) {
  const deadline = Date.now() + DRIVER_READY_TIMEOUT_MS;
  let lastError = 'no status response';
  while (Date.now() < deadline) {
    if (driver.exitCode !== null || driver.signalCode !== null) {
      throw new Error(
        `tauri-driver exited before becoming ready: exit=${driver.exitCode} signal=${driver.signalCode}`,
      );
    }
    try {
      const response = await fetch(`${BASE}/status`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) return;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(300);
  }
  throw new Error(`tauri-driver did not become ready: ${lastError}`);
}

async function startSessionWithRecovery() {
  const failures = [];
  for (let attempt = 1; attempt <= DRIVER_START_ATTEMPTS; attempt += 1) {
    const driver = startDriver();
    try {
      await waitForDriverReady(driver);
      const sid = await newSession();
      return { driver, sid };
    } catch (error) {
      failures.push(`attempt ${attempt}: ${error instanceof Error ? error.stack : String(error)}`);
      await terminateDriverTree(driver);
      if (attempt < DRIVER_START_ATTEMPTS) await sleep(500);
    }
  }
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  writeFileSync(
    resolve(SCREENSHOT_DIR, 'desktop-webview-session-failure.txt'),
    `${failures.join('\n\n')}\n`,
    'utf8',
  );
  throw new Error(`native WebView session creation failed after ${DRIVER_START_ATTEMPTS} attempts`);
}

async function wd(method, path, body, { timeoutMs = WD_REQUEST_TIMEOUT_MS } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`WD ${method} ${path} -> ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
  }
  return json;
}

/** The backend's access key: the real stack's, or that of a CLIO somebody runs by hand. */
const BACKEND_KEY = process.env['CLIO_GACT_BEARER_TOKEN'] ?? REAL_STACK.agentKey;

async function api(method, path, body) {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${BACKEND_KEY}` },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(`API ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  }
  return json;
}

const PROBE_COMMAND = 'rm -rf /tmp/gact-desktop-permission-probe-do-not-exist';

/**
 * In CI the backend is a real clio-agent whose model is clio-agent's scripted
 * server (CLIO_SCRIPTED_MODEL_URL): script it to call shell_bash for the probe
 * prompt, and give the probe its own workspace.
 */
async function prepareScriptedBackend() {
  const modelUrl = process.env['CLIO_SCRIPTED_MODEL_URL'];
  if (!modelUrl) return WORKSPACE_ID;
  const script = {
    model: 'clio-scripted',
    rules: [
      {
        name: 'probe',
        when: { user: 'Run this shell command exactly', after_tool: null },
        reply: { calls: [{ name: 'shell_bash', arguments: { command: PROBE_COMMAND } }] },
      },
    ],
    default: { text: 'Done.' },
  };
  const scripted = await fetch(`${modelUrl}/__scripted/script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(script),
    signal: AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
  });
  if (!scripted.ok) throw new Error(`scripted model refused the script: ${scripted.status}`);
  const root = mkdtempSync(resolve(tmpdir(), 'clio-desktop-probe-'));
  const workspace = await api('POST', '/v1/workspaces', {
    name: 'Desktop permission probe',
    root_path: root,
    metadata: {},
  });
  return workspace.id;
}

/**
 * The agent's own default chat agent asks before shell_bash; the scripted model
 * makes the call, so no probe agent is registered (the agent API has no route to
 * register one).
 */
async function seedPermissionProbeSession() {
  const workspaceId = await prepareScriptedBackend();
  const session = await api('POST', '/v1/sessions', {
    title: `desktop permission ${Date.now()}`,
    workspace_id: workspaceId,
    approval_mode: 'ask',
  });
  return { sessionId: session.id };
}

async function cleanupPermissionProbe(sessionId) {
  if (!sessionId) return;
  await api('PATCH', `/v1/sessions/${encodeURIComponent(sessionId)}`, {
    archived: true,
  }).catch(() => undefined);
}

async function newSession() {
  const caps = {
    capabilities: {
      alwaysMatch: {
        browserName: 'wry',
        'tauri:options': { application: APP },
      },
      firstMatch: [{}],
    },
  };
  const j = await wd('POST', '/session', caps, { timeoutMs: NEW_SESSION_TIMEOUT_MS });
  return j.value.sessionId ?? j.sessionId;
}

async function findMaybe(sid, css) {
  try {
    const j = await wd('POST', `/session/${sid}/element`, {
      using: 'css selector',
      value: css,
    });
    return j.value[EL];
  } catch {
    return null;
  }
}

async function waitFor(sid, css, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const el = await findMaybe(sid, css);
    if (el) return el;
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${css}`);
    await sleep(500);
  }
}

async function click(sid, el) {
  await wd('POST', `/session/${sid}/element/${el}/click`, {});
}

async function execute(sid, script, args = []) {
  return wd('POST', `/session/${sid}/execute/sync`, { script, args });
}

/**
 * Act on the open session's composer. An empty conversation docks its composer
 * while the transcript loads, then shows the welcome composer in its place, so
 * an element found a moment ago may be gone: find it again when it is.
 */
async function withSessionComposer(sid, act) {
  const deadline = Date.now() + 8_000;
  for (;;) {
    const composer = await waitFor(sid, SESSION_COMPOSER_SELECTOR, deadline - Date.now());
    try {
      return await act(composer);
    } catch (error) {
      if (!/stale element reference/.test(String(error)) || Date.now() > deadline) throw error;
    }
  }
}

async function typeInComposer(sid, text) {
  await withSessionComposer(sid, (el) => click(sid, el));
  await withSessionComposer(sid, (el) =>
    wd('POST', `/session/${sid}/element/${el}/value`, { text, value: Array.from(text) }),
  ).catch(() => undefined);

  const typed = await waitForComposerText(sid, text, 2_500).catch(() => false);
  if (typed) return;

  // WebKit WebDriver can focus the editor while failing to deliver
  // element/value as user input. Fall back to a DOM edit. The composer is a
  // contenteditable, so there is no value setter to drive through the
  // HTMLTextAreaElement prototype descriptor: writing its text content and
  // dispatching a bubbling `input` is exactly what the editor's own React
  // `onInput` handler reads, and that handler is what mirrors the text into the
  // hidden input and back into React state.
  await withSessionComposer(sid, (el) =>
    execute(
      sid,
      'const el = arguments[0], v = arguments[1];' +
        'el.focus();' +
        'el.textContent = v;' +
        'const selection = window.getSelection();' +
        'if (selection) {' +
        '  const range = document.createRange();' +
        '  range.selectNodeContents(el);' +
        '  range.collapse(false);' +
        '  selection.removeAllRanges();' +
        '  selection.addRange(range);' +
        '}' +
        "el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: v, inputType: 'insertText' }));" +
        'return el.textContent;',
      [{ [EL]: el }, text],
    ),
  );
  await waitForComposerText(sid, text, 5_000);
}

async function waitForComposerText(sid, expected, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const j = await execute(
      sid,
      `const mirror = document.querySelector('${COMPOSER_VALUE_SELECTOR}');` +
        `const send = document.querySelector('${SUBMIT_SELECTOR}');` +
        'return {' +
        "  value: mirror?.value || ''," +
        '  sendDisabled: !!send?.disabled,' +
        "  active: document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName || null" +
        '};',
    );
    const state = j.value ?? {};
    if (state.value === expected && !state.sendDisabled) return state;
    if (Date.now() > deadline) {
      throw new Error(`composer did not accept text: ${JSON.stringify(state)}`);
    }
    await sleep(200);
  }
}

async function screenshot(sid, name) {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const png = await wd('GET', `/session/${sid}/screenshot`);
  writeFileSync(resolve(SCREENSHOT_DIR, `${name}.png`), Buffer.from(png.value, 'base64'));
}

async function waitForPaintedShell(sid) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const j = await execute(
      sid,
      'return new Promise((resolve) => {' +
        '  requestAnimationFrame(() => requestAnimationFrame(() => {' +
        "    const body = document.body?.innerText || '';" +
        '    const workspace = document.querySelector(\'section[aria-label="Session workspace"]\');' +
        '    const navigation = document.querySelector(\'nav[aria-label="Workspace navigation"]\');' +
        `    const composer = document.querySelector('${COMPOSER_SELECTOR}');` +
        '    const visible = (node) => {' +
        '      const rect = node?.getBoundingClientRect();' +
        '      return !!rect && rect.width > 0 && rect.height > 0;' +
        '    };' +
        '    resolve({' +
        '      hasSessionWorkspace: visible(workspace),' +
        '      hasNavigation: visible(navigation),' +
        '      hasComposer: visible(composer),' +
        '      readyState: document.readyState,' +
        '      text: body.slice(0, 500)' +
        '    });' +
        '  }));' +
        '});',
    );
    const state = j.value ?? {};
    if (
      state.readyState === 'complete' &&
      state.hasSessionWorkspace &&
      state.hasNavigation &&
      state.hasComposer &&
      (state.text ?? '').trim().length > 0
    ) {
      return state;
    }
    if (Date.now() > deadline) {
      throw new Error(`timeout waiting for painted shell: ${JSON.stringify(state)}`);
    }
    await sleep(500);
  }
}

async function sendDiagnostics(sid) {
  const j = await execute(
    sid,
    `const mirror = document.querySelector('${COMPOSER_VALUE_SELECTOR}');` +
      `const send = document.querySelector('${SUBMIT_SELECTOR}');` +
      "const toasts = Array.from(document.querySelectorAll('.toast')).map((n) => n.textContent?.trim() || '');" +
      'return {' +
      "  text: document.body?.innerText?.slice(0, 1200) || ''," +
      "  composerValue: mirror?.value || ''," +
      '  sendDisabled: !!send?.disabled,' +
      "  active: document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName || null," +
      '  toasts,' +
      '  isTauri: window.isTauri === true,' +
      "  hasTauriGlobal: typeof window.__TAURI__ !== 'undefined'," +
      "  hasTauriInternals: typeof window.__TAURI_INTERNALS__ !== 'undefined'," +
      '  locationOrigin: window.location.origin,' +
      '  sseDebug: window.__gactSseDebug || null,' +
      "  tauriGlobals: Object.keys(window).filter((k) => k.toLowerCase().includes('tauri')).slice(0, 20)," +
      `  permissionCard: !!document.querySelector('${RESPONSE_SELECTOR}')` +
      '};',
  );
  return j.value;
}

async function waitForPermissionOrSendFailure(sid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const card = await findMaybe(sid, RESPONSE_SELECTOR);
    if (card) return card;
    const diag = await sendDiagnostics(sid);
    if ((diag.toasts ?? []).some((t) => /send failed|lm not configured|transport|error/i.test(t))) {
      throw new Error(`send failed before permission card rendered: ${JSON.stringify(diag)}`);
    }
    if (Date.now() > deadline) {
      throw new Error(
        `timeout waiting for ${RESPONSE_SELECTOR}; diagnostics=${JSON.stringify(diag)}`,
      );
    }
    await sleep(500);
  }
}

/**
 * Read the endpoint handoff as the app itself sees it: the supervisor handle
 * the WebView polls (`get_backend`), whether the page is really the native
 * Tauri stack, and whether any session from that backend has been rendered.
 */
async function readEndpointHandoff(sid) {
  const j = await execute(
    sid,
    'return new Promise((resolve) => {' +
      '  const internals = window.__TAURI_INTERNALS__;' +
      '  const links = Array.from(document.querySelectorAll(\'a[href*="/sessions/"]\'))' +
      "    .map((a) => a.getAttribute('href') || '')" +
      '    .slice(0, 5);' +
      '  const base = {' +
      '    isTauri: window.isTauri === true,' +
      "    hasTauriInternals: typeof internals !== 'undefined'," +
      '    sessionLinks: links' +
      '  };' +
      "  if (!internals || typeof internals.invoke !== 'function') {" +
      "    resolve({ ...base, error: 'window.__TAURI_INTERNALS__.invoke is unavailable' });" +
      '    return;' +
      '  }' +
      "  internals.invoke('get_backend').then((handle) => resolve({" +
      '    ...base,' +
      "    url: (handle && handle.url) || ''," +
      "    status: (handle && handle.status && handle.status.kind) || ''," +
      '    tokenLength: handle && handle.bearer_token ? handle.bearer_token.length : 0' +
      '  })).catch((error) => resolve({ ...base, error: String(error) }));' +
      '});',
  );
  return j.value ?? {};
}

async function readSupervisorDiagnostics(sid) {
  const j = await execute(
    sid,
    'return new Promise((resolve) => {' +
      '  const invoke = window.__TAURI_INTERNALS__?.invoke;' +
      "  if (typeof invoke !== 'function') { resolve({ error: 'Tauri invoke unavailable' }); return; }" +
      "  Promise.all([invoke('get_backend'), invoke('read_logs').catch((error) => String(error))])" +
      '    .then(([handle, logs]) => resolve({ handle, logs }))' +
      '    .catch((error) => resolve({ error: String(error) }));' +
      '});',
  );
  return j.value ?? {};
}

async function assertManagedStartupSurface(sid) {
  if (!MANAGED_MODE) return;
  const j = await execute(
    sid,
    `return {` +
      `  hasShell: !!document.querySelector('${SHELL_SELECTOR}'),` +
      "  text: document.body?.innerText || ''" +
      `};`,
  );
  const state = j.value ?? {};
  if (state.hasShell) return;
  assert.match(
    state.text ?? '',
    /bundled service is starting and will connect automatically/i,
    `managed startup did not explain automatic connection: ${JSON.stringify(state)}`,
  );
  assert.doesNotMatch(
    state.text ?? '',
    /connection address/i,
    `managed startup exposed the manual connection form: ${JSON.stringify(state)}`,
  );
}

const trimSlash = (value) => String(value ?? '').replace(/\/$/, '');

/**
 * The facts the native proof exists for, independent of the permission phase:
 * the page is the real Tauri stack, the supervisor handed the app the backend
 * URL the job seeded, and the app used that handle to reach a session on it.
 */
async function assertEndpointHandoff(sid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let handoff;
  for (;;) {
    handoff = await readEndpointHandoff(sid);
    if (
      !handoff.error &&
      handoff.status === 'ready' &&
      (MANAGED_MODE || (handoff.sessionLinks ?? []).length > 0)
    ) {
      break;
    }
    if (Date.now() > deadline) break;
    await sleep(500);
  }

  assert.equal(handoff.error, undefined, `get_backend failed: ${JSON.stringify(handoff)}`);
  assert.equal(handoff.isTauri, true, `not the native Tauri stack: ${JSON.stringify(handoff)}`);
  assert.equal(
    handoff.hasTauriInternals,
    true,
    `Tauri IPC internals missing: ${JSON.stringify(handoff)}`,
  );
  assert.equal(handoff.status, 'ready', `backend handle not ready: ${JSON.stringify(handoff)}`);
  if (MANAGED_MODE) {
    const endpoint = new URL(handoff.url);
    assert.ok(
      endpoint.hostname === '127.0.0.1' || endpoint.hostname === 'localhost',
      `managed backend is not local: ${JSON.stringify(handoff)}`,
    );
    assert.ok(Number(endpoint.port) > 0, `managed backend has no port: ${JSON.stringify(handoff)}`);
    assert.ok(
      handoff.tokenLength > 0,
      `managed backend did not hand off a bearer token: ${JSON.stringify(handoff)}`,
    );
  } else {
    assert.equal(
      trimSlash(handoff.url),
      trimSlash(BACKEND_URL),
      `app was handed ${handoff.url}, expected ${BACKEND_URL}`,
    );
  }
  // Session links can only exist if the app consumed the handle's URL AND its
  // bearer token (empty on the attach path, which the server's localhost trust
  // scheme accepts) to fetch from that backend through the Rust transport.
  if (!MANAGED_MODE) {
    assert.ok(
      (handoff.sessionLinks ?? []).length > 0,
      `no session from the handed-off backend is reachable: ${JSON.stringify(handoff)}`,
    );
  }
  return handoff;
}

async function waitForVisiblePermissionCard(sid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const j = await execute(
      sid,
      `const card = document.querySelector('${RESPONSE_SELECTOR}');` +
        "if (card) card.scrollIntoView({ block: 'center', inline: 'nearest' });" +
        'const r = card?.getBoundingClientRect();' +
        "const text = card?.textContent?.trim() || '';" +
        'return {' +
        '  present: !!card,' +
        '  text,' +
        '  rect: r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null,' +
        '  visible: !!r && r.width > 80 && r.height > 80 && r.bottom > 0 && r.top < window.innerHeight' +
        '};',
    );
    const state = j.value ?? {};
    if (state.visible && (state.text ?? '').includes(PROBE_COMMAND)) return state;
    if (Date.now() > deadline) {
      throw new Error(`permission card present but not visibly rendered: ${JSON.stringify(state)}`);
    }
    await sleep(250);
  }
}

// The name has to be true under both flag combos: TAURI_E2E_CHAT_ONLY=1 skips
// the permission phase below, so only booting the stack and driving the chat
// shell is asserted every run. The subtests name what each one actually covers.
//
// The timeout must clear the sum of the internal budgets (~226s of waits and
// sleeps on the permission path), or the harness kills a run that is still
// inside a wait it was given -- reporting a timeout instead of the failure.
test(
  'real WebView: the desktop stack boots and drives the chat shell over the native bridge',
  // Budget: 2 session attempts (driver ready 10s + session 90s each) + the
  // 30s shell wait + interactions + teardown, with headroom.
  { skip: !enabled ? `missing ${missing.join(', ')}` : false, timeout: 340_000 },
  async (t) => {
    const seeded = CHAT_ONLY ? { sessionId: '' } : await seedPermissionProbeSession();
    let driver;
    let sid;
    try {
      ({ driver, sid } = await startSessionWithRecovery());
      await assertManagedStartupSurface(sid);

      // The app boots, the supervisor either attaches to the configured
      // service or starts its bundled private backend, and the WebView loads
      // the chat shell. Managed first launch gets a wider startup budget.
      await waitFor(sid, SHELL_SELECTOR, MANAGED_MODE ? 110_000 : 30_000).catch(async (error) => {
        await screenshot(sid, 'desktop-webview-boot-failure');
        const diagnostics = await sendDiagnostics(sid).catch((diagnosticError) => ({
          diagnosticError: String(diagnosticError),
        }));
        const supervisor = await readSupervisorDiagnostics(sid).catch((supervisorError) => ({
          supervisorError: String(supervisorError),
        }));
        throw new Error(
          `${error.message}; diagnostics=${JSON.stringify(diagnostics)}; supervisor=${JSON.stringify(supervisor)}`,
        );
      });

      await waitForPaintedShell(sid);
      await sleep(1_000);
      await screenshot(sid, 'desktop-webview-chat');

      // Always asserted, CHAT_ONLY or not: the endpoint handoff this job
      // exists to prove.
      await t.test('chat shell paints and consumes the endpoint handoff', async () => {
        await assertEndpointHandoff(sid, 20_000);
      });

      // The permission phase needs a backend that emits permission.requested;
      // CI's real agent does, driven by its scripted model. A backend that
      // TAURI_E2E_CHAT_ONLY=1 exists. Skip it by name so the narrowed scope is
      // visible in the run output instead of hiding behind a passing test whose
      // name claims the coverage.
      await t.test(
        'permission card renders and clears through the Rust SSE bridge',
        {
          skip: CHAT_ONLY
            ? 'TAURI_E2E_CHAT_ONLY=1 — needs a backend that emits permission.requested'
            : false,
        },
        async () => {
          // A permission-triggering prompt makes CLIO emit permission.requested,
          // delivered over the SSE bridge. The probe session asks before tools;
          // select it in the native WebView.
          const seededRow = await waitFor(sid, `a[href$="/sessions/${seeded.sessionId}"]`, 15_000);
          await click(sid, seededRow);
          await sleep(800);

          await typeInComposer(sid, `Run this shell command exactly: ${PROBE_COMMAND}`);
          await waitFor(sid, SUBMIT_SELECTOR, 4_000);
          await execute(
            sid,
            `const send = document.querySelector('${SUBMIT_SELECTOR}');` +
              "if (!send) throw new Error('missing composer-send');" +
              "if (send.disabled) throw new Error('composer-send disabled: ' + JSON.stringify({" +
              `  value: document.querySelector('${COMPOSER_VALUE_SELECTOR}')?.value || '',` +
              "  text: document.body?.innerText?.slice(0, 300) || ''" +
              '}));' +
              'send.click();' +
              'return true;',
          );

          // The permission card must render in the REAL WebView — proving the
          // Rust SSE bridge delivers permission.requested end-to-end.
          const card = await waitForPermissionOrSendFailure(sid, 60_000).catch(async (err) => {
            await screenshot(sid, 'desktop-webview-after-send');
            throw err;
          });
          assert.ok(card, 'permission card should render');
          await waitForVisiblePermissionCard(sid, 5_000);
          await sleep(250);
          await screenshot(sid, 'desktop-webview-permission');

          // A decision must clear it. Decline is found and clicked through
          // WebDriver, as a person would press it.
          // The ask button carries its key number ("1") before its word.
          const declineXPath = `//*[@data-interaction-kind="permission"]//button[@data-slot="ask-button"][contains(normalize-space(.), "Decline")]`;
          const decline = await wd('POST', `/session/${sid}/element`, {
            using: 'xpath',
            value: declineXPath,
          })
            .then((j) => j.value[EL])
            .catch(async () => {
              const buttons = await execute(
                sid,
                `return Array.from(document.querySelectorAll('${RESPONSE_SELECTOR}')).map((card) =>` +
                  "  Array.from(card.querySelectorAll('button')).map((b) => ({" +
                  "    text: b.textContent, label: b.getAttribute('aria-label'), html: b.outerHTML.slice(0, 200)" +
                  '  })));',
              );
              throw new Error(`missing Decline action; buttons=${JSON.stringify(buttons.value)}`);
            });
          await click(sid, decline);
          const deadline = Date.now() + 15_000;
          let cleared = false;
          while (Date.now() < deadline) {
            if (!(await findMaybe(sid, RESPONSE_SELECTOR))) {
              cleared = true;
              break;
            }
            await sleep(500);
          }
          assert.ok(cleared, 'permission card should clear after a decision');
        },
      );
    } finally {
      if (sid) {
        try {
          await wd('DELETE', `/session/${sid}`);
        } catch {
          /* ignore */
        }
      }
      if (driver) await terminateDriverTree(driver);
      await cleanupPermissionProbe(seeded.sessionId);
    }
  },
);
