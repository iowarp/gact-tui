// Hosted proof for the Web part of iowarp/clio-agent#1627. Drives the production
// build against the fixture stack with synthetic sources: two marketplaces that
// ship the same plugin id, pinned / no-op / error / warning update outcomes and
// a switch between two agents. Writes screenshots and proof.json to --out.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyScenario, startStack, webRoot } from './stack.mjs';

const outIndex = process.argv.indexOf('--out');
const outDir = resolve(webRoot, outIndex > 0 ? process.argv[outIndex + 1] : 'test-results/proof-1627');
mkdirSync(outDir, { recursive: true });

const pageLog = [];
const AGENT_B = 'https://agent-b.example.org';
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};

const plugin = (fields) => ({
  version: '1.0.0',
  kind: 'plugin',
  format: 'agent-plugins',
  requires: [],
  members: [],
  tools: [],
  skills: ['board-summary'],
  mcp_servers: [],
  subagents: [],
  flows: [],
  hooks: [],
  commands: [],
  catalogs: [],
  fragments: [],
  trusted: true,
  pending_trust: false,
  diagnostics: [],
  ...fields,
});
const market = (name, fields = {}) => ({
  name,
  source: `https://example.org/${name}.git`,
  ref: '',
  pinned: false,
  commit: '',
  format: 'agent-plugins',
  trusted: true,
  trust_reason: 'user',
  default: false,
  parent: '',
  installed_at: '2026-12-01T10:00:00Z',
  diagnostics: [],
  ...fields,
});

const sources = {
  a: {
    plugins: [
      plugin({ id: 'same-plugin', ref: 'mkt-a/same-plugin', marketplace: 'mkt-a', description: 'Alpha source copy.' }),
      plugin({ id: 'same-plugin', ref: 'mkt-b/same-plugin', marketplace: 'mkt-b', description: 'Beta source copy.' }),
    ],
    marketplaces: [
      market('mkt-a', { pinned: true, commit: 'a1b2c3d4e5f60718' }),
      market('mkt-b', { commit: 'b2c3d4e5f6071829' }),
    ],
    pages: [
      {
        id: 'same-plugin/board',
        plugin: 'same-plugin',
        marketplace: 'mkt-b',
        plugin_title: 'Same plugin',
        title: 'Board',
        icon: '',
        server: 'board',
        resource: '',
        available: false,
        reason: 'The Beta board server is offline.',
        detail: '',
        page: 'board',
        placement: 'primary',
        context_session_id: null,
      },
    ],
  },
  b: {
    plugins: [
      plugin({ id: 'same-plugin', ref: 'mkt-a/same-plugin', marketplace: 'mkt-a', description: 'Agent B copy.' }),
    ],
    marketplaces: [market('mkt-a', { commit: 'f0e1d2c3b4a59687' })],
    pages: [],
  },
};

const updateReplies = {
  // Agent 8a9a688ed: a pinned update reinstalls the installed commit and says updated.
  'mkt-a': [{ updated: true, commit: 'a1b2c3d4e5f60718' }],
  'mkt-b': [
    { updated: false, up_to_date: true, commit: 'b2c3d4e5f6071829', remote_commit: 'b2c3d4e5f6071829' },
    {
      updated: false,
      diagnostics: [
        { severity: 'error', code: 'manifest_invalid', message: 'plugin.json is not valid JSON.', plugin: 'same-plugin' },
      ],
    },
    {
      updated: true,
      commit: 'c3d4e5f607182930',
      diagnostics: [
        { severity: 'warning', code: 'deprecated_field', message: 'The tools field is deprecated.', plugin: 'same-plugin' },
      ],
    },
  ],
};

const stack = await startStack({ portOffset: 37 });
const requests = [];
let lastPage;
try {
  const browser = await chromium.launch();
  for (const [locale, width] of [
    ['en', 1280],
    ['el', 1280],
    ['el', 390],
  ]) {
    await applyScenario(stack, {});
    const seed = await fetch(`${stack.fixtureEndpoint}/__test/settings-catalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'full' }),
    });
    if (!seed.ok) throw new Error(`settings catalog seed failed: ${seed.status}`);
    await runPass(browser, locale, width);
  }
  await browser.close();
} catch (error) {
  if (lastPage && !lastPage.isClosed()) {
    await lastPage.screenshot({ path: join(outDir, 'failure.png'), fullPage: true }).catch(() => undefined);
    const text = await lastPage.locator('body').innerText().catch(() => '');
    writeFileSync(join(outDir, 'failure.txt'), `${lastPage.url()}\n\n${text}\n\n--- page log ---\n${pageLog.slice(-200).join('\n')}`);
  }
  throw error;
} finally {
  writeFileSync(join(outDir, 'proof.json'), JSON.stringify({ checks, requests }, null, 2));
  await stack.stop();
}
const failed = checks.filter((row) => !row.ok);
console.log(`${checks.length - failed.length}/${checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);

async function runPass(browser, locale, width) {
  const tag = `${locale}-${width}`;
  const en = locale === 'en';
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 800 },
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: en ? 'en-US' : 'el-GR',
  });
  context.setDefaultTimeout(10_000);
  await context.addInitScript(
    ({ endpoint, other, locale }) => {
      localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint, other]));
      localStorage.setItem('clio.locale.v1', locale);
    },
    { endpoint: stack.endpoint, other: { endpoint: AGENT_B, label: 'agent-b' }, locale },
  );
  // Agent B is a second service: the fixture answers, with its own plugin data below.
  await context.route(`${AGENT_B}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({ url: `${stack.endpoint}${url.pathname}${url.search}` });
    await route.fulfill({ response });
  });
  const counters = { 'mkt-a': 0, 'mkt-b': 0 };
  const agentOf = (url) => (url.startsWith(AGENT_B) ? 'b' : 'a');
  const json = (route, body, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': route.request().headers()['origin'] ?? '*',
        'access-control-allow-credentials': 'true',
        vary: 'Origin',
      },
      body: JSON.stringify(body),
    });
  const own = /\/v1\/(plugins(\/marketplaces(\/[^/?]+\/update)?|\/inspect)?|plugin-pages)(\?.*)?$/u;
  await context.route(own, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const agent = agentOf(request.url());
    const data = sources[agent];
    requests.push({ pass: tag, agent, method: request.method(), path: url.pathname, ref: url.searchParams.get('ref') ?? undefined });
    if (request.method() === 'OPTIONS') return route.fallback();
    if (url.pathname === '/v1/plugins' && request.method() === 'GET') {
      const base = await (await route.fetch({ url: `${stack.endpoint}/v1/plugins` })).json();
      return json(route, { ...base, plugins: [...base.plugins, ...data.plugins] });
    }
    if (url.pathname === '/v1/plugins/marketplaces' && request.method() === 'GET') {
      const base = await (await route.fetch({ url: `${stack.endpoint}/v1/plugins/marketplaces` })).json();
      return json(route, { marketplaces: [...base.marketplaces, ...data.marketplaces] });
    }
    if (url.pathname === '/v1/plugin-pages') return json(route, { pages: data.pages });
    const update = /^\/v1\/plugins\/marketplaces\/([^/]+)\/update$/u.exec(url.pathname);
    if (update && request.method() === 'POST' && updateReplies[update[1]]) {
      const name = update[1];
      const replies = updateReplies[name];
      const reply = replies[Math.min(counters[name]++, replies.length - 1)];
      return json(route, {
        marketplace: name,
        format: 'agent-plugins',
        trusted: true,
        plugins: ['same-plugin'],
        pending_trust: [],
        agents: [],
        diagnostics: [],
        ...reply,
      });
    }
    if (url.pathname === '/v1/plugins/inspect') {
      const ref = url.searchParams.get('ref') ?? '';
      const entry = data.plugins.find((row) => row.ref === ref);
      if (!entry) return route.fallback();
      return json(route, {
        plugin: { ...entry, version: `1.0.0-agent-${agent}-${entry.marketplace}` },
        skill: '',
        files: [
          {
            path: 'README.md',
            text: `# ${entry.ref}\n\nServed by agent ${agent.toUpperCase()}.\n`,
            bytes: 40,
            truncated: false,
            sha256: 'proof',
            error: '',
          },
        ],
        incomplete: false,
        reason: '',
      });
    }
    return route.fallback();
  });

  const page = await context.newPage();
  lastPage = page;
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') pageLog.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => pageLog.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => pageLog.push(`failed ${request.method()} ${request.url()}: ${request.failure()?.errorText}`));
  page.on('response', (response) => {
    if (response.status() >= 400 || response.url().startsWith(AGENT_B)) pageLog.push(`${response.status()} ${response.request().method()} ${response.url()}`);
  });
  const shot = (name) => page.screenshot({ path: join(outDir, `${tag}--${name}.png`) });
  const row = (text) => page.locator('[data-slot="item-row"]').filter({ hasText: text }).filter({ visible: true }).first();
  const toastWith = (text) => page.locator('[data-sonner-toast]').filter({ hasText: text });
  const inspected = (agent, ref) =>
    requests.filter((r) => r.pass === tag && r.agent === agent && r.path === '/v1/plugins/inspect' && r.ref === ref).length;

  await page.goto(`${stack.baseURL}/settings/plugins?locale=${locale}`);
  await row('Alpha source copy.').waitFor({ timeout: 30_000 });
  await row('Beta source copy.').waitFor();
  await page.waitForTimeout(600);
  await shot('01-same-id-sources');

  // The unavailable page belongs to mkt-b only.
  const alphaText = await row('Alpha source copy.').innerText();
  const betaText = await row('Beta source copy.').innerText();
  const unavailable = en ? 'Page unavailable' : null;
  if (unavailable) {
    check(`${tag} unavailable page attributed to mkt-b`, betaText.includes(unavailable), betaText.replace(/\s+/gu, ' '));
    check(`${tag} mkt-a row not marked unavailable`, !alphaText.includes(unavailable), alphaText.replace(/\s+/gu, ' '));
  } else {
    check(`${tag} the two rows differ in page status`, alphaText !== betaText.replace('Beta', 'Alpha'));
  }

  // A requested selection by exact ref opens that source; an ambiguous bare id opens none.
  const request = async (selectPluginRef) =>
    page.evaluate((ref) => {
      const index = (window.history.state?.idx ?? 0) + 1;
      window.history.pushState({ usr: { selectPluginRef: ref }, key: `proof${index}`, idx: index }, '', window.location.pathname + window.location.search);
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    }, selectPluginRef);
  await request('same-plugin');
  await page.waitForTimeout(2000);
  check(
    `${tag} ambiguous bare id selects no source`,
    inspected('a', 'mkt-a/same-plugin') + inspected('a', 'mkt-b/same-plugin') === 0,
  );
  await shot('02-ambiguous-bare-id');
  await request('mkt-b/same-plugin');
  await page.getByText('1.0.0-agent-a-mkt-b').first().waitFor();
  check(`${tag} exact ref opens mkt-b`, inspected('a', 'mkt-b/same-plugin') > 0 && inspected('a', 'mkt-a/same-plugin') === 0);
  await page.waitForTimeout(400);
  await shot('03-selected-mkt-b');
  // An open detail pane turns the list into names-only rows; reopen the full list.
  await page.goto(`${stack.baseURL}/settings/plugins?locale=${locale}`);
  await row('Beta source copy.').waitFor();

  // Update outcomes report what the service did.
  const pressUpdate = async (name) => {
    const scoped = row(name === 'mkt-a' ? 'Alpha source copy.' : 'Beta source copy.').locator(
      `button[aria-label$="${name}"]`,
    );
    const target = (await scoped.count()) ? scoped.first() : page.locator(`button[aria-label$="${name}"]`).first();
    // The row action is hover-revealed; a dispatched click reaches it at every width.
    await target.dispatchEvent('click');
  };
  const titles = () => page.locator('[data-sonner-toast] [data-title]').allInnerTexts();
  const before = requests.length;
  const outcomes = [
    ['mkt-a', 'mkt-a stays pinned', 'a1b2c3d', '04-pinned'],
    ['mkt-b', 'mkt-b is already up to date', 'b2c3d4e', '05-up-to-date'],
    ['mkt-b', 'Could not update mkt-b', 'plugin.json is not valid JSON.', '06-error'],
    ['mkt-b', 'Updated mkt-b with warnings', 'The tools field is deprecated.', '07-warnings'],
  ];
  for (const [name, title, detail, file] of outcomes) {
    await pressUpdate(name);
    const toast = toastWith(detail).first();
    const seen = await toast.waitFor().then(() => true, () => false);
    const text = seen ? (await toast.innerText()).replace(/\s+/gu, ' ') : '(no toast)';
    check(`${tag} ${file} toast carries the service detail`, seen, text);
    if (en) check(`${tag} ${file} title is "${title}"`, (await titles()).some((value) => value.trim() === title), text);
    if (en) check(`${tag} ${file} never claims a plain update`, !(await titles()).some((value) => /^Updated mkt-[ab]$/u.test(value.trim())), text);
    await page.waitForTimeout(300);
    await shot(file);
  }
  const after = requests.slice(before).filter((r) => r.pass === tag && r.method === 'GET');
  check(`${tag} plugin reads refetched after updates`, after.some((r) => r.path === '/v1/plugins') && after.some((r) => r.path === '/v1/plugins/marketplaces'));

  if (!mobile) {
    // Open mkt-a's plugin on agent A, switch to agent B in-app, open the same ref there.
    await page.goto(`${stack.baseURL}/settings/plugins?locale=${locale}`);
    await row('Alpha source copy.').click();
    await page.getByText('1.0.0-agent-a-mkt-a').first().waitFor();
    await shot('08-agent-a-detail');
    await page.locator('a[href^="/settings/connections"]').filter({ visible: true }).first().click();
    // In agent B's row, Switch is the only button with visible text; Rename, Remove and More are icon-only.
    const agentRow = page.locator('[data-slot="item-row"]').filter({ hasText: 'agent-b.example.org' }).first();
    const switchB = agentRow.locator('button').filter({ hasText: /\S/u }).first();
    await switchB.waitFor();
    for (let i = 0; i < 80 && !(await switchB.isEnabled()); i += 1) await page.waitForTimeout(250);
    const switchState = await switchB.evaluate((button) => ({ label: button.getAttribute('aria-label'), disabled: button.disabled, hint: button.getAttribute('data-hint') }));
    check(`${tag} agent B can be switched to`, !switchState.disabled, JSON.stringify(switchState));
    await switchB.dispatchEvent('click');
    // Once agent B is current it leaves the Switch to list.
    await agentRow.waitFor({ state: 'detached', timeout: 20_000 });
    await page.locator('a[href^="/settings/plugins"]').filter({ visible: true }).first().click();
    await row('Agent B copy.').waitFor({ timeout: 20_000 });
    check(`${tag} agent B list has no agent A rows`, (await page.getByText('Alpha source copy.').count()) === 0 && (await page.getByText('Beta source copy.').count()) === 0);
    await row('Agent B copy.').click();
    await page.getByText('1.0.0-agent-b-mkt-a').first().waitFor().catch(() => undefined);
    check(`${tag} agent B detail is read from agent B`, (await page.getByText('1.0.0-agent-b-mkt-a').count()) > 0 && inspected('b', 'mkt-a/same-plugin') > 0);
    check(`${tag} agent A detail not shown on agent B`, (await page.getByText('1.0.0-agent-a-mkt-a').count()) === 0);
    await page.waitForTimeout(400);
    await shot('09-agent-b-detail');
  }
  await context.close();
}
