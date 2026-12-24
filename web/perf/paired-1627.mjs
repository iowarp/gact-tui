// Paired hosted proof for iowarp/clio-agent#1627: this Web build against the real,
// corrected clio-agent (CLIO_AGENT_CHECKOUT). Every plugin response comes from the
// real API. Sources are synthetic git repositories served by a local git daemon:
// two marketplaces ship the same plugin id, one is pinned, and a private-local
// plugin is authored through the API. Writes screenshots and proof.json to --out.
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outIndex = process.argv.indexOf('--out');
const outDir = resolve(webRoot, outIndex > 0 ? process.argv[outIndex + 1] : 'test-results/paired-1627');
mkdirSync(outDir, { recursive: true });
const checkout = process.env.CLIO_AGENT_CHECKOUT;
if (!checkout || !existsSync(join(checkout, 'scripts', 'scripted_model_server.py'))) {
  console.error('paired-1627: set CLIO_AGENT_CHECKOUT to a synced clio-agent checkout');
  process.exit(2);
}
const root = resolve(process.env.PAIRED_DIR ?? join(tmpdir(), `clio-paired-1627-${process.pid}`));
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });

const PORT = { agent: 18880, other: 18890, model: 18882, core: 19430, git: 19418, ui: 4183 };
const agentUrl = `http://127.0.0.1:${PORT.agent}`;
const otherUrl = `http://127.0.0.1:${PORT.other}`;
const uiUrl = `http://127.0.0.1:${PORT.ui}`;
const sources = join(root, 'sources');
const FRESH = '[data-sonner-toast]:not([data-proof-seen])';
const SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';

const checks = [];
const transcript = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};

// ---------------------------------------------------------------- processes
const children = new Map();
function start(name, command, args, options = {}) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      for (const line of chunk.split(/\r?\n/u)) if (line) process.stdout.write(`[${name}] ${line}\n`);
    });
  }
  children.set(name, child);
  return child;
}
async function stopChild(name, budget = 45_000) {
  const child = children.get(name);
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + budget;
  while (child.exitCode === null && child.signalCode === null) {
    if (Date.now() > deadline) {
      child.kill('SIGKILL');
      break;
    }
    await sleep(250);
  }
  children.delete(name);
}
async function waitFor(label, probe, budget) {
  const deadline = Date.now() + budget;
  for (;;) {
    if (await probe().catch(() => false)) return;
    if (Date.now() > deadline) throw new Error(`${label} not ready within ${budget / 1000}s`);
    await sleep(500);
  }
}

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'paired proof',
  GIT_AUTHOR_EMAIL: 'proof@example.invalid',
  GIT_COMMITTER_NAME: 'paired proof',
  GIT_COMMITTER_EMAIL: 'proof@example.invalid',
};
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' }).trim();
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

function writeMarketplace(name, { description, version }) {
  const dir = join(sources, name);
  write(join(dir, 'ai.iowarp.clio', 'marketplace.json'), JSON.stringify({ name, description: `Synthetic ${name}` }, null, 2));
  const plugin = join(dir, 'plugins', 'same-plugin');
  write(
    join(plugin, 'plugin.json'),
    JSON.stringify({ $schema: SCHEMA, name: 'same-plugin', version, description }, null, 2),
  );
  write(join(plugin, 'skills', 'same-skill', 'SKILL.md'), `---\nname: same-skill\ndescription: ${description}\n---\n\n${description}\n`);
  return dir;
}
function commitMarketplace(name, fields, message) {
  const dir = writeMarketplace(name, fields);
  if (!existsSync(join(dir, '.git'))) git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

const home = join(root, 'home');
const agentEnv = {
  ...process.env,
  CLIO_AGENT_HOME: home,
  CLIO_RUNTIME_STATE_DIR: join(root, 'runtime'),
  XDG_CONFIG_HOME: join(root, 'xdg', 'config'),
  XDG_DATA_HOME: join(root, 'xdg', 'data'),
  XDG_STATE_HOME: join(root, 'xdg', 'state'),
  XDG_CACHE_HOME: join(root, 'xdg', 'cache'),
  CLIO_LOG: join(root, 'agent.log'),
  CLIO_CORE_PORT: String(PORT.core),
  CLIO_ARC_CTE_FILE_CAPACITY: '256MB',
  CLIO_DEFAULT_MARKETPLACE: join(checkout, 'external', 'clio-agent-marketplace'),
  CLIO_LM_PROVIDER: 'lm_studio',
  CLIO_LM_API_BASE: `http://127.0.0.1:${PORT.model}/v1`,
  CLIO_LM_MODEL: 'clio-scripted',
  CLIO_GACT_CORS_ORIGINS: [uiUrl, `http://localhost:${PORT.ui}`].join(','),
};
for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']) {
  mkdirSync(agentEnv[key], { recursive: true });
}
mkdirSync(home, { recursive: true });
// A second, unrelated service for the separate connection. It shares the node's
// clio-core daemon (as every local agent does) but has its own home and state.
const otherRoot = join(root, 'other');
const otherEnv = {
  ...agentEnv,
  CLIO_AGENT_HOME: join(otherRoot, 'home'),
  CLIO_RUNTIME_STATE_DIR: join(otherRoot, 'runtime'),
  XDG_CONFIG_HOME: join(otherRoot, 'xdg', 'config'),
  XDG_DATA_HOME: join(otherRoot, 'xdg', 'data'),
  XDG_STATE_HOME: join(otherRoot, 'xdg', 'state'),
  XDG_CACHE_HOME: join(otherRoot, 'xdg', 'cache'),
  CLIO_LOG: join(otherRoot, 'agent.log'),
};
for (const key of ['CLIO_AGENT_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']) {
  mkdirSync(otherEnv[key], { recursive: true });
}

async function startAgent(name = 'agent', port = PORT.agent, env = agentEnv) {
  const startedAt = Date.now();
  start(name, 'uv', ['run', '--no-sync', 'clio-agent', 'serve', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: checkout,
    env,
  });
  await waitFor(
    `${name} task runtime`,
    async () => {
      const health = await (await fetch(`http://127.0.0.1:${port}/v1/health`)).json();
      return Boolean(health?.boot?.marks && 'task_runtime_ready' in health.boot.marks);
    },
    420_000,
  );
  console.log(`${name} ready in ${Math.round((Date.now() - startedAt) / 1000)}s`);
}

// ---------------------------------------------------------------- real API
async function api(method, path, body) {
  const response = await fetch(`${agentUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  transcript.push({ via: 'api', method, path, body, status: response.status, response: data });
  return { status: response.status, data };
}
async function apiOk(method, path, body) {
  const result = await api(method, path, body);
  if (result.status >= 300) throw new Error(`${method} ${path}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}
const marketplaces = async () => (await apiOk('GET', '/v1/plugins/marketplaces')).marketplaces;
const installedCommit = async (name) => (await marketplaces()).find((row) => row.name === name)?.commit ?? '';
const updateStatus = async (name) =>
  (await apiOk('GET', '/v1/plugins/marketplaces/updates')).marketplaces?.find((row) => row.name === name);
function findFile(dir, tail) {
  if (!existsSync(dir)) return '';
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(path, tail);
      if (found) return found;
    } else if (path.replaceAll('\\', '/').endsWith(tail)) return path;
  }
  return '';
}

// ---------------------------------------------------------------- run
let failure;
let lastPage;
try {
  mkdirSync(sources, { recursive: true });
  commitMarketplace('mkt-alpha', { description: 'Alpha source copy.', version: '1.1.0' }, 'alpha 1.1.0');
  commitMarketplace('mkt-beta', { description: 'Beta source copy r0.', version: '2.0.0' }, 'beta 2.0.0');
  start('git', 'git', ['daemon', '--export-all', '--reuseaddr', `--base-path=${sources}`, '--listen=127.0.0.1', `--port=${PORT.git}`, sources]);
  await waitFor('git daemon', async () => {
    git(root, 'ls-remote', `git://127.0.0.1:${PORT.git}/mkt-alpha`, 'HEAD');
    return true;
  }, 30_000);

  const scriptFile = join(root, 'script.json');
  writeFileSync(scriptFile, JSON.stringify({ rules: [], default: { text: 'Ready.' } }));
  const python = process.env.PAIRED_PYTHON ?? 'python3';
  start('model', python, [join(checkout, 'scripts', 'scripted_model_server.py'), '--script', scriptFile, '--port', String(PORT.model)]);
  await waitFor('scripted model', async () => (await fetch(`http://127.0.0.1:${PORT.model}/v1/models`)).ok, 60_000);
  await startAgent();
  start('ui', 'pnpm', ['exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT.ui), '--strictPort'], { cwd: webRoot });
  await waitFor('vite preview', async () => (await fetch(uiUrl)).ok, 60_000);

  // Install both same-id sources and the private-local plugin through the real API.
  for (const name of ['mkt-alpha', 'mkt-beta']) {
    await apiOk('POST', '/v1/plugins/marketplaces', { source: `git://127.0.0.1:${PORT.git}/${name}`, name });
    await apiOk('POST', `/v1/plugins/marketplaces/${name}/trust`);
  }
  await apiOk('PATCH', '/v1/plugins/marketplaces/mkt-alpha', { pinned: true });
  await apiOk('POST', '/v1/plugins/local', {
    name: 'my-notes',
    files: {
      'plugin.json': JSON.stringify({ $schema: SCHEMA, name: 'my-notes', version: '1.0.0', description: 'Private notes plugin.' }),
      'skills/notes/SKILL.md': '---\nname: notes\ndescription: Private notes.\n---\nprecious-user-data\n',
    },
  });
  await api('POST', '/v1/plugins/marketplaces/private-local/trust');
  const plugins = (await apiOk('GET', '/v1/plugins')).plugins ?? [];
  const sameRefs = plugins.filter((row) => row.id === 'same-plugin').map((row) => row.ref).sort();
  check('real API lists one same-plugin per source', JSON.stringify(sameRefs) === JSON.stringify(['mkt-alpha/same-plugin', 'mkt-beta/same-plugin']), sameRefs.join(', '));
  const pages = await api('GET', '/v1/plugin-pages');
  check('plugin pages answer', pages.status === 200, `status ${pages.status}`);

  const browser = await chromium.launch();
  let revision = 0;
  for (const [locale, width] of [
    ['en', 1280],
    ['el', 1280],
    ['el', 390],
  ]) {
    revision += 1;
    await outcomesPass(browser, locale, width, revision);
  }
  await crossClientPass(browser, revision);
  await lifecyclePass(browser);
  await browser.close();
} catch (error) {
  failure = error;
  check('proof ran to completion', false, String(error?.stack ?? error));
  if (lastPage && !lastPage.isClosed()) {
    await lastPage.screenshot({ path: join(outDir, 'failure.png'), fullPage: true }).catch(() => undefined);
    const text = await lastPage.locator('body').innerText().catch(() => '');
    writeFileSync(join(outDir, 'failure.txt'), `${lastPage.url()}\n\n${text}`);
  }
} finally {
  writeFileSync(join(outDir, 'proof.json'), JSON.stringify({ agent: process.env.CLIO_AGENT_REF ?? '', checks, transcript }, null, 2));
  for (const name of ['ui', 'other', 'agent', 'model', 'git']) await stopChild(name);
}
const failed = checks.filter((row) => !row.ok);
console.log(`${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length || failure ? 1 : 0);

// ---------------------------------------------------------------- browser
async function openContext(browser, locale, width, endpoint = agentUrl) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 800 },
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: locale === 'en' ? 'en-US' : 'el-GR',
  });
  context.setDefaultTimeout(20_000);
  await context.addInitScript(
    ({ endpoint, locale }) => {
      localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
      localStorage.setItem('clio.locale.v1', locale);
    },
    { endpoint, locale },
  );
  const page = await context.newPage();
  lastPage = page;
  const tag = `${locale}-${width}`;
  const seen = { inspect: [], errors: [], reads: [] };
  page.on('pageerror', (error) => seen.errors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/v1/plugins/inspect') seen.inspect.push(url.searchParams.get('ref') ?? '');
    if (request.method() === 'GET' && /^\/v1\/(plugins|plugin-pages|agents|capabilities)/u.test(url.pathname)) {
      seen.reads.push({ at: Date.now(), origin: url.origin, path: url.pathname + url.search });
    }
  });
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/v1/plugins/marketplaces')) return;
    const method = response.request().method();
    if (method === 'GET' && !url.pathname.endsWith('/updates')) return;
    if (method === 'OPTIONS') return;
    let body;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    transcript.push({ via: `ui ${tag}`, method, path: url.pathname, status: response.status(), response: body });
  });
  const ui = {
    page,
    tag,
    mobile,
    en: locale === 'en',
    seen,
    shot: (name) => page.screenshot({ path: join(outDir, `${tag}--${name}.png`) }),
    row: (text) => page.locator('[data-slot="item-row"]').filter({ hasText: text }).filter({ visible: true }).first(),
    titles: () => page.locator(`${FRESH} [data-title]`).allInnerTexts(),
    // Marks the toasts already shown so checks read only the ones an action adds.
    clearToasts: () => page.locator('[data-sonner-toast]').evaluateAll((nodes) => nodes.forEach((node) => node.setAttribute('data-proof-seen', ''))),
    open: async () => {
      await page.goto(`${uiUrl}/settings/plugins?locale=${locale}`);
      await page.locator('[data-slot="item-row"]').first().waitFor({ timeout: 60_000 });
    },
    tab: async (type) => {
      const segment = page.locator(`[data-segment-value="${type}"]`).filter({ visible: true }).first();
      if (!(await segment.count())) return false;
      await segment.click();
      await page.waitForTimeout(500);
      return true;
    },
    select: (ref) =>
      page.evaluate((selectPluginRef) => {
        const index = (window.history.state?.idx ?? 0) + 1;
        window.history.pushState({ usr: { selectPluginRef }, key: `paired${index}`, idx: index }, '', window.location.pathname + window.location.search);
        window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      }, ref),
    update: async (name, rowText) => {
      const scoped = ui.row(rowText).locator(`button[aria-label$=" ${name}"]`);
      const target = (await scoped.count()) ? scoped.first() : page.locator(`button[aria-label$=" ${name}"]`).first();
      // The row action is hover-revealed; a dispatched click reaches it at every width.
      await target.dispatchEvent('click');
    },
    toast: async (text) => {
      const toast = page.locator(FRESH).filter({ hasText: text }).first();
      const shown = await toast.waitFor({ timeout: 30_000 }).then(() => true, () => false);
      return {
        shown,
        type: shown ? await toast.getAttribute('data-type') : '',
        text: shown ? (await toast.innerText()).replace(/\s+/gu, ' ') : '(no toast)',
      };
    },
  };
  return { context, ui };
}

async function outcomesPass(browser, locale, width, revision) {
  const { context, ui } = await openContext(browser, locale, width);
  const { page, tag, en } = ui;
  await ui.open();
  await ui.row('Alpha source copy.').waitFor({ timeout: 60_000 });
  const betaText = `Beta source copy r${revision - 1}.`;
  await ui.row(betaText).waitFor();
  await page.waitForTimeout(500);
  await ui.shot('01-same-id-sources');
  check(`${tag} both same-id sources listed with their own descriptions`, true);

  // Identity: an ambiguous bare id opens nothing; an exact ref opens that source.
  ui.seen.inspect.length = 0;
  await ui.select('same-plugin');
  await page.waitForTimeout(2000);
  check(`${tag} ambiguous bare id selects no source`, ui.seen.inspect.length === 0, ui.seen.inspect.join(', '));
  await ui.select('mkt-beta/same-plugin');
  const betaVersion = `2.${revision - 1}.0`;
  const opened = await page.getByText(betaVersion).first().waitFor().then(() => true, () => false);
  check(
    `${tag} exact ref opens mkt-beta`,
    opened && ui.seen.inspect.includes('mkt-beta/same-plugin') && !ui.seen.inspect.includes('mkt-alpha/same-plugin'),
    ui.seen.inspect.join(', '),
  );
  await page.waitForTimeout(400);
  await ui.shot('02-exact-ref-mkt-beta');
  // An open detail pane turns the list into names-only rows; reopen the full list.
  await ui.open();
  await ui.row(betaText).waitFor();

  // Pinned: a new upstream commit is not taken.
  const pinnedCommit = await installedCommit('mkt-alpha');
  commitMarketplace('mkt-alpha', { description: `Alpha upstream r${revision}.`, version: `1.${revision + 1}.0` }, `alpha r${revision}`);
  const alphaCheck = await updateStatus('mkt-alpha');
  check(`${tag} check reports mkt-alpha pinned`, alphaCheck?.status === 'pinned', JSON.stringify(alphaCheck));
  await ui.clearToasts();
  await ui.update('mkt-alpha', 'Alpha source copy.');
  const pinned = await ui.toast(pinnedCommit.slice(0, 7));
  check(`${tag} pinned update toast names the kept commit`, pinned.shown && pinned.type !== 'success', pinned.text);
  if (en) check(`${tag} pinned title`, (await ui.titles()).some((title) => title.trim() === 'mkt-alpha stays pinned'), pinned.text);
  check(`${tag} pinned source keeps its commit`, (await installedCommit('mkt-alpha')) === pinnedCommit);
  check(`${tag} pinned row still shows the installed copy`, (await ui.row('Alpha source copy.').count()) === 1 && (await page.getByText(`Alpha upstream r${revision}.`).count()) === 0);
  await page.waitForTimeout(300);
  await ui.shot('03-pinned');

  // No-op: nothing new upstream.
  const betaCommit = await installedCommit('mkt-beta');
  await ui.clearToasts();
  await ui.update('mkt-beta', betaText);
  const noop = await ui.toast(betaCommit.slice(0, 7));
  check(`${tag} no-op toast names the current commit`, noop.shown && noop.type !== 'success', noop.text);
  if (en) check(`${tag} no-op title`, (await ui.titles()).some((title) => title.trim() === 'mkt-beta is already up to date'), noop.text);
  await page.waitForTimeout(300);
  await ui.shot('04-no-op');

  // Check versus update: the check reports an update and changes nothing; the update applies it.
  const nextText = `Beta source copy r${revision}.`;
  const nextCommit = commitMarketplace('mkt-beta', { description: nextText, version: `2.${revision}.0` }, `beta r${revision}`);
  const betaCheck = await updateStatus('mkt-beta');
  check(`${tag} check reports mkt-beta update available`, betaCheck?.status === 'update_available', JSON.stringify(betaCheck));
  check(`${tag} check leaves mkt-beta installed commit`, (await installedCommit('mkt-beta')) === betaCommit);
  if (await ui.tab('marketplaces')) {
    await ui.row('mkt-beta').waitFor();
    await page.waitForTimeout(800);
    await ui.shot('05-check-update-available');
    await ui.tab('plugins');
  }
  await ui.row(betaText).waitFor();
  await ui.clearToasts();
  await ui.update('mkt-beta', betaText);
  const applied = await ui.toast('mkt-beta');
  check(`${tag} update toast is a success`, applied.shown && applied.type === 'success', applied.text);
  if (en) check(`${tag} update title`, (await ui.titles()).some((title) => title.trim() === 'Updated mkt-beta'), applied.text);
  check(`${tag} update installs the new commit`, (await installedCommit('mkt-beta')) === nextCommit);
  const fresh = await ui.row(nextText).waitFor({ timeout: 20_000 }).then(() => true, () => false);
  check(`${tag} list shows the updated copy without reload`, fresh);
  await page.waitForTimeout(300);
  await ui.shot('06-updated');

  // Error: the source is unreachable.
  renameSync(join(sources, 'mkt-beta'), join(sources, 'mkt-beta-offline'));
  try {
    await ui.clearToasts();
    await ui.update('mkt-beta', nextText);
    const toast = page.locator(`${FRESH}[data-type="error"]`).first();
    const shown = await toast.waitFor({ timeout: 30_000 }).then(() => true, () => false);
    const text = shown ? (await toast.innerText()).replace(/\s+/gu, ' ') : '(no toast)';
    check(`${tag} unreachable source reports an error`, shown, text);
    if (en) check(`${tag} error title`, (await ui.titles()).some((title) => title.trim() === 'Update failed'), text);
    check(`${tag} error never claims an update`, !(await ui.titles()).some((title) => /^Updated mkt-beta$/u.test(title.trim())));
    check(`${tag} failed update keeps the installed commit`, (await installedCommit('mkt-beta')) === nextCommit);
    await page.waitForTimeout(300);
    await ui.shot('07-error');
    const failedCheck = await updateStatus('mkt-beta');
    check(`${tag} check reports the unreachable source`, failedCheck?.status === 'error', JSON.stringify(failedCheck));
  } finally {
    renameSync(join(sources, 'mkt-beta-offline'), join(sources, 'mkt-beta'));
  }

  if (revision === 1) await diagnosticsCase(ui, nextText);
  check(`${tag} no page errors`, ui.seen.errors.length === 0, ui.seen.errors.join(' | '));
  await context.close();
}

// A manifest error in a new commit: the toast must carry the service's diagnostics.
async function diagnosticsCase(ui, currentText) {
  const { page, tag } = ui;
  const dir = join(sources, 'mkt-beta');
  write(join(dir, 'plugins', 'same-plugin', 'plugin.json'), '{ "name": "same-plugin", "version": ');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'broken manifest');
  await ui.clearToasts();
  const before = transcript.length;
  await ui.update('mkt-beta', currentText);
  await page.waitForTimeout(4000);
  const reply = transcript.slice(before).find((row) => row.method === 'POST' && row.path.endsWith('/mkt-beta/update'));
  const errors = (reply?.response?.diagnostics ?? []).filter((row) => row.severity === 'error');
  const titles = await ui.titles();
  const text = (await page.locator(FRESH).allInnerTexts()).join(' | ').replace(/\s+/gu, ' ');
  check(`${tag} broken manifest outcome recorded`, Boolean(reply), JSON.stringify(reply?.response ?? null).slice(0, 600));
  check(
    `${tag} broken manifest never reported as a plain update`,
    !titles.some((title) => title.trim() === 'Updated mkt-beta'),
    text,
  );
  if (reply && reply.status < 300 && errors.length) {
    check(`${tag} toast carries the manifest error`, errors.some((row) => text.includes(row.message)), text);
  }
  if (reply && reply.status >= 300) {
    check(`${tag} HTTP failure shown as an error toast`, (await page.locator(`${FRESH}[data-type="error"]`).count()) > 0, text);
  }
  await ui.shot('08-broken-manifest');
  // Repair the source so later passes start from a healthy marketplace.
  commitMarketplace('mkt-beta', { description: currentText, version: '2.1.0' }, 'repair manifest');
  await apiOk('POST', '/v1/plugins/marketplaces/mkt-beta/update');
  const repaired = await updateStatus('mkt-beta');
  check(`${tag} repaired source is current again`, repaired?.status === 'up_to_date', JSON.stringify(repaired));
}

// plugins.updated: an update made by one client reaches every other client of the
// same service through its /v1/events stream, with no reload, while a client of a
// separate service is left alone.
async function crossClientPass(browser, revision) {
  await startAgent('other', PORT.other, otherEnv);
  const beforeText = `Beta source copy r${revision}.`;
  const beforeVersion = `2.${revision}.0`;
  const nextText = 'Beta source copy r9.';
  const nextVersion = '2.9.0';

  const actor = await openContext(browser, 'en', 1280);
  const library = await openContext(browser, 'el', 1280);
  const detail = await openContext(browser, 'en', 1280);
  const separate = await openContext(browser, 'en', 1280, otherUrl);
  const clients = [actor, library, detail, separate];
  try {
    await actor.ui.open();
    await actor.ui.row(beforeText).waitFor({ timeout: 60_000 });
    await library.ui.open();
    await library.ui.row(beforeText).waitFor({ timeout: 60_000 });
    await detail.ui.open();
    await detail.ui.row(beforeText).waitFor({ timeout: 60_000 });
    await detail.ui.select('mkt-beta/same-plugin');
    const detailOpen = await detail.ui.page.getByText(beforeVersion).first().waitFor().then(() => true, () => false);
    check('cross-client: observer shows the selected mkt-beta plugin', detailOpen, beforeVersion);
    await separate.ui.open();
    const separateRows = await separate.ui.page.locator('[data-slot="item-row"]').allInnerTexts();
    check(
      'cross-client: separate service lists none of the synthetic sources',
      separateRows.length > 0 && !separateRows.some((text) => text.includes('Beta source copy')),
      `${separateRows.length} rows`,
    );
    // Let every client finish its first reads and settle.
    await actor.ui.page.waitForTimeout(3000);
    await library.ui.shot('20-observer-library-before');
    await detail.ui.shot('21-observer-detail-before');
    await separate.ui.shot('22-separate-before');

    const nextCommit = commitMarketplace('mkt-beta', { description: nextText, version: nextVersion }, 'beta r9');
    const startedAt = Date.now();
    await actor.ui.clearToasts();
    await actor.ui.update('mkt-beta', beforeText);
    const applied = await actor.ui.toast('mkt-beta');
    check('cross-client: actor update succeeds', applied.shown && applied.type === 'success', applied.text);
    check('cross-client: service installed the new commit', (await installedCommit('mkt-beta')) === nextCommit);

    const listFresh = await library.ui.row(nextText).waitFor({ timeout: 20_000 }).then(() => true, () => false);
    const listReads = library.ui.seen.reads.filter((row) => row.at >= startedAt);
    check(
      'cross-client: observer library shows the update without reload',
      listFresh && (await library.ui.page.getByText(beforeText).count()) === 0,
      `${Date.now() - startedAt} ms; ${listReads.map((row) => row.path).join(', ')}`,
    );
    const detailFresh = await detail.ui.page.getByText(nextVersion).first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
    const detailReads = detail.ui.seen.reads.filter((row) => row.at >= startedAt);
    check(
      'cross-client: observer selected plugin shows the new version without reload',
      detailFresh && detailReads.some((row) => row.path.startsWith('/v1/plugins/inspect') && row.path.includes('mkt-beta')),
      detailReads.map((row) => row.path).join(', '),
    );
    // Give a stray refresh of the separate client time to happen before judging it.
    await actor.ui.page.waitForTimeout(4000);
    const separateReads = separate.ui.seen.reads.filter((row) => row.at >= startedAt);
    check(
      'cross-client: separate service client makes no plugin reads',
      separateReads.length === 0,
      separateReads.map((row) => `${row.origin}${row.path}`).join(', '),
    );
    // Rows carry live readiness text of their own; judge the list by its plugins.
    const separateAfter = await separate.ui.page.locator('[data-slot="item-row"]').allInnerTexts();
    const names = (rows) => rows.map((text) => text.split('\n')[0].trim());
    const changed = separateAfter.findIndex((text, index) => text !== separateRows[index]);
    check(
      'cross-client: separate service lists the same plugins',
      JSON.stringify(names(separateAfter)) === JSON.stringify(names(separateRows)) &&
        !separateAfter.some((text) => text.includes('Beta source copy')),
      changed < 0 ? 'no row text changed' : `row ${changed}: ${JSON.stringify(separateRows[changed] ?? '')} -> ${JSON.stringify(separateAfter[changed] ?? '')}`.slice(0, 600),
    );
    check(
      'cross-client: every client stays on its own service',
      [actor, library, detail].every(({ ui }) => ui.seen.reads.every((row) => row.origin === agentUrl)) &&
        separate.ui.seen.reads.every((row) => row.origin === otherUrl),
    );
    await library.ui.shot('23-observer-library-after');
    await detail.ui.shot('24-observer-detail-after');
    await separate.ui.shot('25-separate-after');
    for (const { ui } of clients) check(`cross-client: ${ui.tag} ${ui === separate.ui ? 'separate' : 'same-service'} client has no page errors`, ui.seen.errors.length === 0, ui.seen.errors.join(' | '));
  } finally {
    for (const { context } of clients) await context.close();
    await stopChild('other');
  }
}

async function lifecyclePass(browser) {
  const { context, ui } = await openContext(browser, 'en', 1280);
  const { page, tag } = ui;
  await ui.open();

  // Private-local originals are protected: no uninstall offer, and the API refuses.
  const notes = findFile(root, 'local/private-local/plugins/my-notes/skills/notes/SKILL.md');
  check(`${tag} private-local original exists`, Boolean(notes), notes);
  const marketsTab = await ui.tab('marketplaces');
  check(`${tag} marketplaces tab available`, marketsTab);
  await ui.row('private-local').waitFor().catch(() => undefined);
  check(`${tag} no uninstall offered for private-local`, (await page.locator('button[aria-label="Uninstall private-local"]').count()) === 0);
  const refused = await api('DELETE', '/v1/plugins/marketplaces/private-local');
  check(
    `${tag} API refuses to uninstall private-local`,
    refused.status === 409 && JSON.stringify(refused.data).includes('marketplace_protected'),
    `${refused.status} ${JSON.stringify(refused.data).slice(0, 300)}`,
  );
  check(`${tag} private-local original kept`, existsSync(notes));
  await page.waitForTimeout(400);
  await ui.shot('09-private-local-protected');

  // Uninstall mkt-alpha as a person does; its plugin leaves, mkt-beta's stays.
  await ui.row('mkt-alpha').hover();
  await page.locator('button[aria-label="Uninstall mkt-alpha"]').first().dispatchEvent('click');
  await page.getByRole('dialog').getByRole('button', { name: 'Uninstall', exact: true }).click();
  const removed = await ui.toast('Uninstalled mkt-alpha');
  check(`${tag} uninstall confirmed`, removed.shown && removed.type === 'success', removed.text);
  check(`${tag} API no longer lists mkt-alpha`, !(await marketplaces()).some((row) => row.name === 'mkt-alpha'));
  await ui.tab('plugins');
  const betaRow = ui.row('Beta source copy');
  await betaRow.waitFor();
  check(`${tag} mkt-alpha plugin left the list without reload`, (await page.getByText('Alpha source copy.').count()) === 0);
  await page.waitForTimeout(400);
  await ui.shot('10-uninstalled');
  await context.close();

  // Restart the service on the same home; the state and the visible list survive.
  await stopChild('agent');
  await startAgent();
  const after = (await marketplaces()).map((row) => row.name);
  check('after restart the API keeps mkt-beta and private-local only', after.includes('mkt-beta') && after.includes('private-local') && !after.includes('mkt-alpha'), after.join(', '));
  check('after restart the private-local original is intact', existsSync(notes));
  for (const [locale, width] of [
    ['en', 1280],
    ['el', 390],
  ]) {
    const opened = await openContext(browser, locale, width);
    const view = opened.ui;
    await view.open();
    await view.row('Beta source copy').waitFor({ timeout: 60_000 });
    await view.row('Private notes plugin.').waitFor().catch(() => undefined);
    check(`${view.tag} after restart mkt-beta and my-notes listed`, (await view.row('Private notes plugin.').count()) === 1);
    check(`${view.tag} after restart mkt-alpha stays gone`, (await view.page.getByText('Alpha source copy.').count()) === 0);
    // With one source left the bare id is unambiguous and opens it.
    view.seen.inspect.length = 0;
    await view.select('same-plugin');
    await view.page.waitForTimeout(2500);
    check(`${view.tag} bare id opens the only remaining source`, view.seen.inspect.includes('mkt-beta/same-plugin'), view.seen.inspect.join(', '));
    await view.shot('11-after-restart');
    check(`${view.tag} no page errors`, view.seen.errors.length === 0, view.seen.errors.join(' | '));
    await opened.context.close();
  }
}
