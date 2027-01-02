#!/usr/bin/env node
/**
 * The proof of the Word editor (the `docx` plugin's viewer) in the real app: a person types in a
 * document, the agent changes the same file with a script while they do, and both stay, on the page
 * and in the file. It also measures. No journey: it needs the page's build, which no repository
 * holds.
 *
 *   CLIO_AGENT_CHECKOUT=<clio-agent> node web/e2e/word-editor-by-hand.mjs \
 *     --marketplace <clio-agent-marketplace> --document report.docx [--large long.docx] \
 *     [--shots <folder>] [--scenario edit|large|all]
 *
 * Build the page first (`pnpm install && pnpm build` in the marketplace's `plugins/docx/viewer`)
 * and the app (`pnpm build`). It starts the stack of the journeys (`real-stack.mjs`) with the
 * scripted model, and stops it. It exits with 1 when something the person relies on did not hold.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { REAL_STACK } from './real-stack-ports.mjs';

const { values } = parseArgs({
  options: {
    marketplace: { type: 'string' },
    document: { type: 'string' },
    large: { type: 'string' },
    shots: { type: 'string' },
    scenario: { type: 'string', default: 'all' },
  },
});
if (!values.marketplace || !values.document) {
  console.error('Name --marketplace and --document');
  process.exit(2);
}
const work = mkdtempSync(join(tmpdir(), 'clio-word-editor-'));
const shots = values.shots && resolve(values.shots);
if (shots) mkdirSync(shots, { recursive: true });

/** The marketplace as it would be installed: what Git has or would take, and the built page. */
function stagedMarketplace() {
  const from = resolve(values.marketplace);
  const to = join(work, 'marketplace');
  const listed = execFileSync(
    'git',
    ['-C', from, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  for (const file of listed.split('\0').filter(Boolean)) {
    mkdirSync(dirname(join(to, file)), { recursive: true });
    cpSync(join(from, file), join(to, file));
  }
  const page = join('plugins', 'docx', 'ai.iowarp.clio', 'source', 'views');
  cpSync(join(from, page), join(to, page), { recursive: true });
  return to;
}

const children = [];
function start(command, args, env = {}) {
  const child = spawn(command, args, {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.said = '';
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => (child.said = (child.said + chunk).slice(-20_000)));
  children.push(child);
  return child;
}
async function stop() {
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
  for (let left = 140; left && children.some((child) => child.exitCode === null); left -= 1)
    await sleep(250);
  rmSync(work, { recursive: true, force: true });
}

const headers = {
  Authorization: `Bearer ${REAL_STACK.agentKey}`,
  'Content-Type': 'application/json',
};
async function api(method, path, body) {
  const response = await fetch(`${REAL_STACK.agentUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}
async function until(what, test, seconds = 30) {
  const from = Date.now();
  for (;;) {
    const found = await test();
    if (found) return { found, ms: Date.now() - from };
    if (Date.now() - from > seconds * 1000) throw new Error(`Not within ${seconds} s: ${what}`);
    await sleep(50);
  }
}
const failures = [];
const check = (what, holds) => {
  console.log(`${holds ? 'ok  ' : 'FAIL'} ${what}`);
  if (!holds) failures.push(what);
};
const measured = {};

/** The text of a Word file, a line for each paragraph. */
function textOf(file) {
  const xml = execFileSync('unzip', ['-p', file, 'word/document.xml'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return xml
    .split('</w:p>')
    .map((part) => [...part.matchAll(/<w:t(?: [^>]*)?>([^<]*)</gu)].map(([, t]) => t).join(''))
    .join('\n');
}

/** The script the agent writes and runs: it puts words before the paragraph that starts so. */
const agentScript = (file, begins, words) => `import time, docx
document = docx.Document(${JSON.stringify(file)})
for paragraph in document.paragraphs:
    if paragraph.text.startswith(${JSON.stringify(begins)}):
        run = next(run for run in paragraph.runs if run.text)
        run.text = ${JSON.stringify(words)} + run.text
        break
document.save(${JSON.stringify(file)})
print("written at", time.time())
`;

async function conversationWith(file, name = basename(file)) {
  const root = mkdtempSync(join(work, 'workspace-'));
  cpSync(file, join(root, name));
  const workspace = await api('POST', '/v1/workspaces', {
    name: 'Reports',
    root_path: root,
    metadata: {},
  });
  const session = await api('POST', '/v1/sessions', {
    workspace_id: workspace.id,
    title: 'Reports',
    approval_mode: 'bypass',
  });
  await api('PUT', `/v1/workspaces/${workspace.id}/views/viewers/choice`, {
    file_type: '.docx',
    viewer: 'docx/editor',
  });
  return {
    session: session.id,
    file: join(root, name),
    name,
    url: `http://127.0.0.1:${REAL_STACK.uiPort}/workspaces/${workspace.id}/sessions/${session.id}`,
  };
}

/** Resident memory of every process of the browser, by id. */
async function memory(browser) {
  const session = await browser.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  await session.detach();
  const rows = new Map();
  for (const { id, type } of processInfo) {
    const status = readFileSync(`/proc/${id}/status`, 'utf8');
    rows.set(id, { type, mb: Math.round(Number(/VmRSS:\s+(\d+)/u.exec(status)?.[1] ?? 0) / 1024) });
  }
  return rows;
}

async function open(browser, conversation, size) {
  const page = await browser.newPage({ viewport: size });
  const told = [];
  page.on('pageerror', (error) => told.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type()))
      told.push(`${message.type()}: ${message.text().slice(0, 400)}`);
  });
  const loaded = { files: 0, bytes: 0 };
  page.on('response', (response) => {
    if (!/\/v1\/views\/[^/]+\/page\//u.test(response.url())) return;
    loaded.files += 1;
    response.body().then(
      (body) => (loaded.bytes += body.length),
      () => undefined,
    );
  });
  await page.addInitScript(
    ({ endpoint, key }) => {
      try {
        localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
        sessionStorage.setItem(`clio.access-key:${endpoint}`, key);
      } catch {
        // A plugin's page has no storage.
      }
    },
    { endpoint: REAL_STACK.agentUrl, key: REAL_STACK.agentKey },
  );
  await page.goto(conversation.url);
  const toggle = page.getByRole('button', { name: /^(?:Show|Hide) the workbench$/u });
  await toggle.waitFor();
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  const files = page
    .getByRole('toolbar', { name: 'Workbench lists', exact: true })
    .getByRole('button', { name: 'Files', exact: true });
  if ((await files.getAttribute('aria-pressed')) !== 'true') await files.click();
  const before = await memory(browser);
  const from = Date.now();
  await page.getByRole('treeitem', { name: conversation.name, exact: true }).click();
  const frame = page.frameLocator('iframe[aria-label="Word editor"]').frameLocator('iframe');
  const text = frame.locator('docx-editor .ProseMirror');
  await text.waitFor({ timeout: 60_000 });
  return { page, frame, text, told, loaded, before, opened: Date.now() - from };
}

const shot = async (page, name) => {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

/** Click at the end of the paragraph that starts so, as a person who goes on writing it. */
async function caretAtEnd(view, begins) {
  const paragraph = view.text.locator('p', { hasText: begins }).first();
  await paragraph.scrollIntoViewIfNeeded();
  await paragraph.click();
  await view.page.keyboard.press('End');
  return paragraph;
}

async function edit(browser) {
  const conversation = await conversationWith(values.document);
  const lines = textOf(conversation.file).split('\n');
  const long = lines.filter((line) => line.length > 120);
  const [theirs, mine] = [long[0].slice(0, 40), long[1].slice(0, 40)];
  const script = agentScript(conversation.name, theirs, 'AGENT WROTE THIS. ');
  await fetch(`${REAL_STACK.modelUrl}/__scripted/script`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: 'clio-scripted',
      rules: [
        {
          when: { user: 'say it first', step: 0 },
          reply: {
            calls: [{ name: 'search_tools', arguments: { query: 'select:shell_bash,fs_write_file' } }],
          },
        },
        {
          when: { user: 'say it first', step: 1 },
          reply: {
            calls: [{ name: 'fs_write_file', arguments: { path: 'edit.py', content: script } }],
          },
        },
        {
          when: { user: 'say it first', step: 2 },
          reply: { calls: [{ name: 'shell_bash', arguments: { command: '"$CLIO_PYTHON" edit.py' } }] },
        },
      ],
      default: { text: 'It is in the report.' },
    }),
  });
  const view = await open(browser, conversation, { width: 1440, height: 900 });
  const { page, text } = view;
  measured.opened_ms = view.opened;
  await sleep(2500);
  await shot(page, '1-open-docked');
  measured.loaded = { ...view.loaded, mb: +(view.loaded.bytes / 1e6).toFixed(1) };
  measured.memory_small = await frameMemory(browser, view);

  const paragraph = await caretAtEnd(view, mine);
  await page.keyboard.type(' PERSON WROTE THIS.', { delay: 30 });
  const typed = await until('the file has what was typed', () =>
    textOf(conversation.file).includes('PERSON WROTE THIS.'),
  );
  measured.saved_after_typing_ms = typed.ms;
  await shot(page, '2-typed-docked');
  const { changes } = await api('GET', `/v1/sessions/${conversation.session}/diffs`);
  check(
    'the save is a change of the person',
    changes.length > 0 && changes.every((change) => change.made_by === 'person'),
  );

  // The agent writes while the person goes on typing in another paragraph.
  const input = page.getByRole('combobox', { name: /^Ask / });
  await input.fill('say it first');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await paragraph.click();
  await page.keyboard.press('End');
  let words = 0;
  let arrived = 0;
  const from = Date.now();
  while (!arrived && Date.now() - from < 90_000) {
    await page.keyboard.type(` more${(words += 1)}`, { delay: 60 });
    // A person stops now and then.
    if (words % 6 === 0) await sleep(1200);
    if ((await text.innerText()).includes('AGENT WROTE THIS.')) arrived = Date.now();
  }
  check('the agent’s change is on the open page', arrived > 0);
  const wrote = JSON.stringify(
    await api('GET', `/v1/sessions/${conversation.session}/messages`),
  ).match(/written at (\d+\.\d+)/u);
  measured.agent_write_to_page_ms = wrote && arrived ? Math.round(arrived - wrote[1] * 1000) : null;
  await shot(page, '3-agent-docked');
  const last = `more${words}`;
  const own = await paragraph.innerText();
  check('what the person typed is on the page', own.includes('PERSON') && own.includes(last));
  check(
    'every word is there once and in order',
    own.includes(Array.from({ length: words }, (_, at) => `more${at + 1}`).join(' ')),
  );
  await until('the file has both', () => {
    const held = textOf(conversation.file);
    return held.includes('AGENT WROTE THIS.') && held.includes(last) && held.includes('PERSON');
  });
  check('the saved file has both', true);

  // Undo takes back the person's words and never the agent's.
  await page.keyboard.press('Control+z');
  await sleep(500);
  const undone = await text.innerText();
  check('undo leaves the agent’s words', undone.includes('AGENT WROTE THIS.'));
  check('undo takes back the last typing', !undone.includes(last));
  const artifacts = await api('GET', `/v1/sessions/${conversation.session}/artifacts`);
  measured.versions = artifacts.artifacts
    .filter((row) => row.name.endsWith(conversation.name))
    .map((row) => row.versions.length);
  const journal = await (await fetch(`${REAL_STACK.modelUrl}/__scripted/journal`)).json();
  const reminder = /The person saved [^"]{0,300}/gu;
  measured.agent_was_told = [
    ...new Set(JSON.stringify(journal.requests.at(-1)).match(reminder) ?? []),
  ];
  measured.console = [...new Set(view.told)];
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(1500);
  await shot(page, '4-agent-390');
  await page.close();

  const phone = await open(browser, conversation, { width: 390, height: 844 });
  await sleep(2500);
  await shot(phone.page, '5-open-390');
  await phone.page.close();
}

/** What the view's own process holds: its JavaScript heap, and its resident memory. */
async function frameMemory(browser, view) {
  const frame = view.page.frames().find((one) => /\/page\//u.test(one.url()));
  const now = await memory(browser);
  const fresh = [...now].filter(([id, { type }]) => type === 'renderer' && !view.before.has(id));
  const heap = await frame.evaluate(() => ({
    used: Math.round(performance.memory.usedJSHeapSize / 1e6),
    nodes: document.querySelector('docx-editor').shadowRoot.querySelectorAll('*').length,
  }));
  return { heap_mb: heap.used, elements: heap.nodes, renderers_mb: fresh.map(([, row]) => row.mb) };
}

async function large(browser) {
  const conversation = await conversationWith(values.large);
  const view = await open(browser, conversation, { width: 1440, height: 900 });
  await sleep(6000);
  const long = textOf(conversation.file)
    .split('\n')
    .filter((line) => line.length > 120);
  await shot(view.page, '6-large-docked');
  const paragraph = await caretAtEnd(view, long[1].slice(0, 40));
  const from = Date.now();
  await view.page.keyboard.type(' TYPED IN A LONG DOCUMENT', { delay: 0 });
  await until('the words are on the page', async () =>
    (await paragraph.innerText()).includes('LONG DOCUMENT'),
  );
  const typed = Date.now() - from;
  const saved = await until(
    'the long file is saved',
    () => textOf(conversation.file).includes('LONG DOCUMENT'),
    90,
  );
  measured.large = {
    opened_ms: view.opened,
    typing_25_letters_ms: typed,
    saved_after_typing_ms: saved.ms,
    ...(await frameMemory(browser, view)),
    console: [...new Set(view.told)],
  };
  await view.page.close();
}

let browser;
try {
  const marketplace = stagedMarketplace();
  const stack = start('node', ['e2e/real-stack.mjs'], {
    REAL_STACK_DIR: join(work, 'stack'),
    REAL_STACK_MARKETPLACE: marketplace,
  });
  start('node', [
    'node_modules/vite/bin/vite.js',
    ...['preview', '--host', '127.0.0.1', '--port', String(REAL_STACK.uiPort), '--strictPort'],
  ]);
  await until(
    'the stack',
    async () => {
      if (stack.exitCode !== null) throw new Error(stack.said);
      return (await fetch(REAL_STACK.readyUrl).catch(() => undefined))?.ok;
    },
    420,
  );
  browser = await chromium.launch();
  if (values.scenario !== 'large') await edit(browser);
  if (values.large && values.scenario !== 'edit') await large(browser);
} catch (error) {
  failures.push(String(error));
  console.error(error);
  if (browser && shots)
    for (const page of browser.contexts().flatMap((context) => context.pages()))
      await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined);
  if (process.env.WORD_EDITOR_KEEP)
    cpSync(join(work, 'stack', 'agent.log'), process.env.WORD_EDITOR_KEEP);
} finally {
  console.log(JSON.stringify(measured, null, 2));
  await browser?.close();
  await stop();
}
process.exitCode = failures.length ? 1 : 0;
