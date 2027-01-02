#!/usr/bin/env node
/**
 * The proof of the Word editor (the `docx` plugin's viewer) in the real app: a person types in a
 * document, the agent changes the same file with a script while they do, and both stay, on the page
 * and in the file. It also measures. No journey: it needs the page's build, which no repository
 * holds.
 *
 *   CLIO_AGENT_CHECKOUT=<clio-agent> node web/e2e/word-editor-by-hand.mjs \
 *     --marketplace <clio-agent-marketplace> --document report.docx [--large long.docx] \
 *     [--pause <ms>] [--shots <folder>] [--scenario edit|frame|large|all]
 *
 * Build the page first (`pnpm install && pnpm build` in the marketplace's `plugins/docx/viewer`)
 * and the app (`pnpm build`). It starts the stack of the journeys (`real-stack.mjs`) with the
 * scripted model, and stops it. It exits with 1 when something the person relies on did not hold.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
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
    pause: { type: 'string', default: '2500' },
  },
});
if (!values.marketplace || !values.document) {
  console.error('Name --marketplace and --document');
  process.exit(2);
}
/** How long the person stops typing after every eight words. Unit: ms. */
const PAUSE_MS = Number(values.pause);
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
/** The view opened last, for what it said when something failed. */
let latest;
const check = (what, holds) => {
  console.log(`${holds ? 'ok  ' : 'FAIL'} ${what}`);
  if (!holds) failures.push(what);
};
const measured = { load: loadavg().map(Math.round) };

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

/**
 * The script the agent writes and runs: it puts words before the paragraph that starts so, in the
 * place of its first `instead` characters.
 */
const agentScript = (file, begins, words, instead = 0) => `import time, docx
document = docx.Document(${JSON.stringify(file)})
for paragraph in document.paragraphs:
    if paragraph.text.startswith(${JSON.stringify(begins)}):
        run = next(run for run in paragraph.runs if run.text)
        run.text = ${JSON.stringify(words)} + run.text[${instead}:]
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
  // The marketplace may still be on its way in when the agent first answers.
  await until(
    'the editor is installed',
    async () =>
      JSON.stringify(await api('GET', `/v1/workspaces/${workspace.id}/views/viewers`)).includes(
        'docx/editor',
      ),
    180,
  );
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
      window.refused = [];
      document.addEventListener('securitypolicyviolation', (event) =>
        window.refused.push(`${event.effectiveDirective} ${event.blockedURI}`.slice(0, 200)),
      );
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
  // What this run's own vault is, is no matter of the document.
  const notice = page.getByRole('button', { name: 'Dismiss notice', exact: true });
  await notice.click({ timeout: 15_000 }).catch(() => undefined);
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
  const opened = Date.now() - from;
  const inside = page.frames().find((one) => /\/page\//u.test(one.url()));
  await inside.evaluate(() => {
    window.held = [];
    new PerformanceObserver((list) =>
      window.held.push(...list.getEntries().map((entry) => Math.round(entry.duration))),
    ).observe({ entryTypes: ['longtask'] });
    window.live = [];
    document.querySelector('docx-editor').addEventListener('live-status', ({ detail }) => {
      window.live.push([Math.round(performance.now()), detail.state, detail.received]);
    });
  });
  /** The states the editor went through, with the time it was in each. Unit: ms. */
  const states = () =>
    inside.evaluate(() =>
      window.live.map(([at, state, received], row) => [
        state,
        (window.live[row + 1]?.[0] ?? performance.now()) - at,
        received,
      ]),
    );
  /** The longest the page did not answer since the last time this was asked. Unit: ms. */
  const held = () => inside.evaluate(() => Math.max(0, ...window.held.splice(0)));
  latest = { told, states };
  return { inside, page, frame, text, told, loaded, before, states, held, opened };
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

/** The agent's script as any other program runs it; when it had written, in ms. */
async function outside(conversation, begins, words, instead) {
  const script = agentScript(conversation.file, begins, words, instead).replace(
    'startswith(',
    '__contains__(',
  );
  const python = process.env.REAL_STACK_PYTHON ?? 'python3';
  const out = await new Promise((done, failed) =>
    execFile(python, ['-c', script], (error, text) => (error ? failed(error) : done(text))),
  );
  return Number(/written at (\d+\.\d+)/u.exec(out)[1]) * 1000;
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
            calls: [
              { name: 'search_tools', arguments: { query: 'select:shell_bash,fs_write_file' } },
            ],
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
          reply: {
            calls: [{ name: 'shell_bash', arguments: { command: '"$CLIO_PYTHON" edit.py' } }],
          },
        },
        {
          when: {
            user: 'what did I change',
            history: `The person saved ${conversation.name} from the Word editor`,
          },
          reply: { text: 'You saved it.' },
        },
        { when: { user: 'what did I change' }, reply: { text: 'Nobody told me.' } },
      ],
      default: { text: 'It is in the report.' },
    }),
  });
  const view = await open(browser, conversation, { width: 1440, height: 900 });
  const { page, text } = view;
  measured.opened_ms = view.opened;
  await sleep(2500);
  await shot(page, '1-open-docked');
  // From the page's own first moment: its scripts one after another, then the document drawn.
  measured.loading_ms = await view.inside.evaluate(() => {
    const scripts = performance.getEntriesByType('resource');
    const ends = scripts.map(({ responseEnd }) => responseEnd).sort((one, other) => one - other);
    return {
      html: Math.round(performance.getEntriesByType('navigation')[0].responseEnd),
      half_of_the_files: Math.round(ends[ends.length >> 1]),
      nine_of_ten_files: Math.round(ends[Math.floor(ends.length * 0.9)]),
      last_file: Math.round(ends.at(-1)),
    };
  });
  const address = view.inside.url().replace(/word\.html$/u, '');
  const asked = Date.now();
  for (let times = 0; times < 20; times += 1) await (await fetch(`${address}merge.js`)).text();
  measured.one_file_ms = (Date.now() - asked) / 20;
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
  // The workspace of this run lies beside the run's own vault, and the person is asked about that.
  const approve = page.getByRole('button', { name: 'Approve', exact: true });
  let words = 0;
  let arrived = 0;
  const from = Date.now();
  while (!arrived && Date.now() - from < 90_000) {
    await page.keyboard.type(` more${(words += 1)}`, { delay: 60 });
    // A person stops to think now and then: the editor takes a change in only then.
    if (words % 8 === 0) await sleep(PAUSE_MS);
    if (await approve.isVisible()) {
      await approve.click();
      await paragraph.click();
      await page.keyboard.press('End');
    }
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
    'every word is there once',
    Array.from({ length: words }, (_, at) => `more${at + 1}`).every(
      (word) => own.match(new RegExp(`${word}(?!\\d)`, 'gu'))?.length === 1,
    ),
  );
  // Somebody writes while the person has stopped, with words that are not saved yet.
  measured.arrivals_ms = [];
  for (let run = 1; run <= 6; run += 1) {
    await sleep(3000);
    await page.keyboard.type(` still${run}`, { delay: 40 });
    const said = await outside(conversation, theirs, `WRITER ${run}. `);
    const { found } = await until(
      `what writer ${run} wrote is on the page`,
      async () => (await text.innerText()).includes(`WRITER ${run}. `) && Date.now(),
    );
    measured.arrivals_ms.push(Math.round(found - said));
  }
  check('six more changes came in', (await paragraph.innerText()).includes('still6'));
  await until('the file has both', () => {
    const held = textOf(conversation.file);
    return held.includes('AGENT WROTE THIS.') && held.includes(last) && held.includes('PERSON');
  });
  check('the saved file has both', true);

  // Undo takes back the person's words and never the agent's.
  await page.keyboard.type(' gone', { delay: 40 });
  await page.keyboard.press('Control+z');
  const undo = await until(
    'undo takes back the last typing',
    async () => !(await paragraph.innerText()).includes(' gone'),
    10,
  ).catch(() => undefined);
  check('undo takes back the last typing', undo !== undefined);
  check('undo leaves the agent’s words', (await text.innerText()).includes('AGENT WROTE THIS.'));
  check('undo leaves the other writer’s words', (await text.innerText()).includes('WRITER 6.'));
  const artifacts = await api('GET', `/v1/sessions/${conversation.session}/artifacts`);
  measured.versions = artifacts.artifacts
    .filter((row) => row.name.endsWith(conversation.name))
    .map((row) => row.versions.length);
  // What the person saved by then reached the agent's context.
  await input.fill('what did I change');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const told = await until(
    'the agent answers',
    async () =>
      /You saved it\.|Nobody told me\./u.exec(await page.getByRole('log').innerText())?.[0],
    60,
  );
  check('the agent was told that the person saved the file', told.found === 'You saved it.');
  measured.page_held_ms = await view.held();
  measured.live = await view.states();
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

/** The page's JavaScript heap, and each process of the browser before the view opened and now. */
async function frameMemory(browser, view) {
  const frame = view.page.frames().find((one) => /\/page\//u.test(one.url()));
  const now = await memory(browser);
  const heap = await frame.evaluate(() => ({
    used: Math.round(performance.memory.usedJSHeapSize / 1e6),
    nodes: document.querySelector('docx-editor').shadowRoot.querySelectorAll('*').length,
  }));
  return {
    heap_mb: heap.used,
    elements: heap.nodes,
    processes_mb: [...now].map(([id, { type, mb }]) => [type, view.before.get(id)?.mb ?? 0, mb]),
  };
}

/** What a serious editor asks of the frame it is in: pictures, clipboard, drop, pages, the switch. */
async function frame(browser) {
  const conversation = await conversationWith(values.document);
  const long = textOf(conversation.file)
    .split('\n')
    .filter((line) => line.length > 120);
  const view = await open(browser, conversation, { width: 1440, height: 900 });
  const { page, inside, text } = view;
  await sleep(2000);
  const saidIn = (words) => async () => textOf(conversation.file).includes(words);
  const media = () =>
    execFileSync('unzip', ['-Z1', conversation.file], { encoding: 'utf8' })
      .split('\n')
      .filter((name) => name.startsWith('word/media/')).length;
  const pictures = await inside.evaluate(() =>
    [
      ...document.querySelector('docx-editor').shadowRoot.querySelectorAll('.ProseMirror img[src]'),
    ].map((image) => [image.src.slice(0, 12), image.complete && image.naturalWidth > 0]),
  );
  check(
    'the pictures of the document are drawn',
    pictures.length > 0 && pictures.every(([, shown]) => shown),
  );
  measured.pictures = pictures;

  // Copy and paste within the document, and plain text from elsewhere.
  const paragraph = await caretAtEnd(view, long[1].slice(0, 40));
  await page.keyboard.type(' COPIED', { delay: 30 });
  for (let left = 0; left < 6; left += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+v');
  const pasted = await until(
    'copied words are pasted',
    async () => (await paragraph.innerText()).includes('COPIEDCOPIED'),
    8,
  ).catch(() => undefined);
  check('copy and paste with the keyboard', pasted !== undefined);
  measured.clipboard = await inside.evaluate(async () => ({
    origin: self.origin,
    secure: self.isSecureContext,
    read: await (navigator.clipboard?.readText() ?? Promise.reject('no navigator.clipboard')).then(
      () => 'allowed',
      String,
    ),
    write: await (
      navigator.clipboard?.writeText('x') ?? Promise.reject('no navigator.clipboard')
    ).then(() => 'allowed', String),
  }));

  // A picture dropped on the text, as from the person's desktop.
  const before = media();
  const box = await paragraph.boundingBox();
  const at = await inside.evaluate(
    ([begins]) => {
      const root = document.querySelector('docx-editor').shadowRoot;
      const into = [...root.querySelectorAll('.ProseMirror p')].find((one) =>
        one.textContent.startsWith(begins),
      );
      const { x, y } = into.getBoundingClientRect();
      const canvas = new OffscreenCanvas(40, 20);
      const context = canvas.getContext('2d');
      context.fillStyle = 'teal';
      context.fillRect(0, 0, 40, 20);
      return canvas.convertToBlob({ type: 'image/png' }).then((blob) => {
        const carried = new DataTransfer();
        carried.items.add(new File([blob], 'dropped.png', { type: 'image/png' }));
        const where = { clientX: x + 60, clientY: y + 8, bubbles: true, composed: true };
        for (const type of ['dragenter', 'dragover', 'drop'])
          into.dispatchEvent(
            new DragEvent(type, { ...where, cancelable: true, dataTransfer: carried }),
          );
        return [x, y];
      });
    },
    [long[1].slice(0, 30)],
  );
  measured.dropped_at = { at, box };
  const dropped = await until(
    'the dropped picture is in the file',
    () => media() > before,
    15,
  ).catch(() => undefined);
  check('a dropped picture is in the saved file', dropped !== undefined);

  // The pages, in the file's own look.
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await sleep(2500);
  await shot(page, '7-print-docked');
  measured.pages = await inside.evaluate(() =>
    document.querySelector('docx-editor').getPageCount(),
  );
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await sleep(800);

  // The person turns saving by itself off: then CLIO's own Save asks.
  await page.getByRole('switch').first().click();
  await caretAtEnd(view, long[1].slice(0, 40));
  await page.keyboard.type(' BYHAND', { delay: 30 });
  await sleep(5000);
  check('with the switch off nothing is saved by itself', !(await saidIn('BYHAND')()));
  await shot(page, '8-switch-off-docked');
  await page
    .getByRole('toolbar', { name: 'Controls of this view' })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  const question = page.getByRole('group', { name: /^Save / });
  await question.getByRole('button', { name: 'Save', exact: true }).click();
  const byHand = await until('the person’s own save is in the file', saidIn('BYHAND'), 15).catch(
    () => undefined,
  );
  check('CLIO’s own Save works then', byHand !== undefined);
  await page.getByRole('switch').first().click();
  await caretAtEnd(view, long[1].slice(0, 40));
  await page.keyboard.type(' AGAIN', { delay: 30 });
  const again = await until('it saves by itself again', saidIn('AGAIN'), 20).catch(() => undefined);
  check('and by itself again with the switch on', again !== undefined);

  // Both change the same word, and the person has not saved theirs.
  await sleep(2500);
  const word = view.text.locator('p', { hasText: long[2].slice(0, 40) }).first();
  await word.scrollIntoViewIfNeeded();
  await word.dblclick({ position: { x: 8, y: 8 } });
  await page.keyboard.type('MINE', { delay: 20 });
  const first = long[2].split(' ')[0];
  await outside(conversation, long[2].slice(0, 40), 'THEIRS', first.length);
  await sleep(9000);
  measured.same_word = {
    page: (await text.innerText()).match(/.{0,30}(?:MINE|THEIRS).{0,40}/gu),
    file: textOf(conversation.file).match(/.{0,30}(?:MINE|THEIRS).{0,40}/gu),
    state: (await view.states()).at(-1),
  };
  check(
    'a word both changed stays as the person has it, and the page says so',
    measured.same_word.page?.some((line) => line.includes('MINE')) &&
      measured.same_word.state[0] === 'conflict',
  );
  await shot(page, '9-same-place-docked');
  // The editor's own question about it, which the person gets with the usual keys.
  await page.keyboard.press('Control+s');
  await sleep(4000);
  await shot(page, '10-same-place-asked-docked');
  measured.fonts = await inside.evaluate(() => {
    const shown = document.querySelector('docx-editor').shadowRoot.querySelector('.ProseMirror p');
    return { asked: getComputedStyle(shown).fontFamily, loaded: [...document.fonts].length };
  });
  measured.refused = await inside.evaluate(() => [...new Set(window.refused)]);
  measured.frame_console = [...new Set(view.told)];
  await page.close();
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
  const profile = await view.page.context().newCDPSession(view.page);
  await profile.send('Profiler.enable');
  await profile.send('Profiler.start');
  const from = Date.now();
  await view.page.keyboard.type(' TYPED IN A LONG DOCUMENT', { delay: 0 });
  await until('the words are on the page', async () =>
    (await paragraph.innerText()).includes('LONG DOCUMENT'),
  );
  const typed = Date.now() - from;
  const { profile: samples } = await profile.send('Profiler.stop');
  if (shots) writeFileSync(join(shots, 'typing.cpuprofile'), JSON.stringify(samples));
  const saved = await until(
    'the long file is saved',
    () => textOf(conversation.file).includes('LONG DOCUMENT'),
    90,
  );
  const held = { typing_and_saving: await view.held() };
  await sleep(3000);
  await view.page.keyboard.type(' still', { delay: 40 });
  const said = await outside(conversation, long[5].slice(0, 40), 'WRITER 1. ');
  const { found } = await until(
    'what the writer wrote is on the long page',
    async () => (await view.text.innerText()).includes('WRITER 1. ') && Date.now(),
    120,
  );
  held.merging = await view.held();
  measured.large = {
    opened_ms: view.opened,
    write_to_page_ms: Math.round(found - said),
    page_held_ms: held,
    live: await view.states(),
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
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const wanted = (name) => values.scenario === 'all' || values.scenario === name;
  if (wanted('edit')) await edit(browser);
  if (wanted('frame')) await frame(browser);
  if (values.large && wanted('large')) await large(browser);
} catch (error) {
  failures.push(String(error));
  console.error(error);
  console.error(latest?.told, await latest?.states().catch(String));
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
