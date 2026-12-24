import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page, type Request, type Response } from '@playwright/test';
import { REAL_STACK } from './real-stack-ports.mjs';
import { composerInput, conversationLog, modelJournal, scriptModel } from './real-stack';

/*
 * Temporary hosted proof (lives only on its proof branch): does a person's first
 * Send survive the window after the task routes are up but before the configured
 * agent is built (`agent_not_available` / `starting` in clio-agent 51653508801)?
 *
 * The spec runs its own clio-agent (own port, home and clio-core port) against the
 * shared scripted model. A test-only sitecustomize widens the real window by
 * delaying `ClioAgent` construction, or makes it fail for the explicit-failure
 * case; the agent's own boot, admission and error paths decide everything else.
 * Nothing here retries a POST: every request the page sends is recorded.
 */

const OUT = join(process.cwd(), 'test-results', 'proof-ready-window');
mkdirSync(OUT, { recursive: true });
const REPLY = 'READY_WINDOW_REPLY_OK';
const BUILD_DELAY_S = 40;

const HOOK = `
import importlib.abc, importlib.util, os, sys, time

_DELAY = float(os.environ.get("PROOF_AGENT_BUILD_DELAY_S") or 0)
_FAIL = os.environ.get("PROOF_AGENT_BUILD_FAIL") == "1"


class _Finder(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path, target=None):
        if name != "clio_agent.agent":
            return None
        sys.meta_path.remove(self)
        spec = importlib.util.find_spec(name)
        if spec is None or spec.loader is None:
            return spec
        original = spec.loader.exec_module

        def exec_module(module):
            original(module)
            cls = module.ClioAgent
            init = cls.__init__

            def patched(self, *args, **kwargs):
                print(f"PROOF_HOOK ClioAgent build delay={_DELAY} fail={_FAIL}", file=sys.stderr, flush=True)
                if _DELAY:
                    time.sleep(_DELAY)
                if _FAIL:
                    raise RuntimeError("Proof: the synthetic agent build fails.")
                init(self, *args, **kwargs)

            cls.__init__ = patched

        spec.loader.exec_module = exec_module
        return spec


if _DELAY or _FAIL:
    sys.meta_path.insert(0, _Finder())
`;

interface Agent {
  url: string;
  root: string;
  child: ChildProcess;
}

function startAgent(
  name: string,
  port: number,
  corePort: number,
  root: string,
  build: { delayS?: number; fail?: boolean },
): Agent {
  const checkout = process.env['CLIO_AGENT_CHECKOUT'];
  if (!checkout) throw new Error('CLIO_AGENT_CHECKOUT is not set');
  const hookDir = join(root, 'hook');
  mkdirSync(hookDir, { recursive: true });
  writeFileSync(join(hookDir, 'sitecustomize.py'), HOOK);
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    PYTHONPATH: hookDir,
    PROOF_AGENT_BUILD_DELAY_S: String(build.delayS ?? 0),
    PROOF_AGENT_BUILD_FAIL: build.fail ? '1' : '0',
    CLIO_AGENT_HOME: join(root, 'home'),
    CLIO_RUNTIME_STATE_DIR: join(root, 'runtime'),
    XDG_CONFIG_HOME: join(root, 'xdg', 'config'),
    XDG_DATA_HOME: join(root, 'xdg', 'data'),
    XDG_STATE_HOME: join(root, 'xdg', 'state'),
    XDG_CACHE_HOME: join(root, 'xdg', 'cache'),
    CLIO_LOG: join(root, 'agent.log'),
    CLIO_CORE_PORT: String(corePort),
    CLIO_ARC_CTE_FILE_CAPACITY: '256MB',
    CLIO_DEFAULT_MARKETPLACE: join(checkout, 'external', 'clio-agent-marketplace'),
    CLIO_LM_PROVIDER: 'lm_studio',
    CLIO_LM_API_BASE: `${REAL_STACK.modelUrl}/v1`,
    CLIO_LM_MODEL: 'clio-scripted',
    CLIO_GACT_CORS_ORIGINS: REAL_STACK.uiOrigins.join(','),
  };
  for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'])
    mkdirSync(env[key]!, { recursive: true });
  mkdirSync(env['CLIO_AGENT_HOME']!, { recursive: true });
  const out = createWriteStream(join(OUT, `${name}.out.log`), { flags: 'a' });
  const child = spawn(
    'uv',
    ['run', '--no-sync', 'clio-agent', 'serve', '--host', '127.0.0.1', '--port', String(port)],
    { cwd: checkout, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout?.pipe(out);
  child.stderr?.pipe(out);
  return { url: `http://127.0.0.1:${port}`, root, child };
}

function stopAgent(agent: Agent | undefined): void {
  if (!agent?.child.pid || agent.child.exitCode !== null) return;
  if (process.platform === 'win32')
    spawnSync('taskkill', ['/PID', String(agent.child.pid), '/T', '/F'], { stdio: 'ignore' });
  else agent.child.kill('SIGTERM');
}

interface Health {
  readiness?: string;
  starting?: string[];
  boot?: { marks?: Record<string, unknown> };
  integrations?: { name?: string; state?: string; summary?: string }[];
}

async function health(agent: Agent): Promise<Health | undefined> {
  try {
    const response = await fetch(`${agent.url}/v1/health`);
    return (await response.json()) as Health;
  } catch {
    return undefined;
  }
}

function healthSummary(value: Health | undefined) {
  return {
    readiness: value?.readiness ?? null,
    starting: value?.starting ?? null,
    marks: Object.keys(value?.boot?.marks ?? {}),
    agent_row: value?.integrations?.find((row) => row.name === 'agent') ?? null,
  };
}

async function waitForTaskRuntime(agent: Agent): Promise<void> {
  await expect
    .poll(async () => 'task_runtime_ready' in ((await health(agent))?.boot?.marks ?? {}), {
      timeout: 300_000,
      intervals: [500],
    })
    .toBe(true);
}

async function api<T>(agent: Agent, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${agent.url}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true);
  return JSON.parse(text) as T;
}

async function transcriptCount(agent: Agent, sessionId: string, marker: string): Promise<number> {
  const transcript = await api<unknown>(
    agent,
    'GET',
    `/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
  );
  return JSON.stringify(transcript).split(marker).length - 1;
}

interface Post {
  at: number;
  session: string;
  body: unknown;
  status?: number;
  answeredAt?: number;
  reply?: string;
}

/** Every POST the page sends to a session's messages, with its answer. */
function recordPosts(page: Page, agent: Agent, started: number): Post[] {
  const posts: Post[] = [];
  const pending = new Map<Request, Post>();
  page.on('request', (sent) => {
    const url = new URL(sent.url());
    const match = /^\/v1\/sessions\/([^/]+)\/messages$/.exec(url.pathname);
    if (url.origin !== agent.url || sent.method() !== 'POST' || !match) return;
    const post: Post = {
      at: Date.now() - started,
      session: decodeURIComponent(match[1]!),
      body: sent.postDataJSON() as unknown,
    };
    posts.push(post);
    pending.set(sent, post);
  });
  page.on('response', async (response: Response) => {
    const post = pending.get(response.request());
    if (!post) return;
    post.status = response.status();
    post.answeredAt = Date.now() - started;
    post.reply = (await response.text().catch(() => '')).slice(0, 2_000);
  });
  page.on('requestfailed', (failed) => {
    const post = pending.get(failed);
    if (post) post.reply = `request failed: ${failed.failure()?.errorText ?? ''}`;
  });
  return posts;
}

async function openOn(page: Page, agent: Agent, path: string): Promise<void> {
  await page.addInitScript((endpoint) => {
    try {
      localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
    } catch {
      // Opaque frames have no storage.
    }
  }, agent.url);
  await page.goto(`${path}?locale=en`, { waitUntil: 'commit' });
}

const sendButton = (page: Page) => page.getByRole('button', { name: 'Send', exact: true });

async function composerState(page: Page) {
  const input = composerInput(page);
  const send = sendButton(page);
  return {
    path: new URL(page.url()).pathname,
    editable: await input.isEditable().catch(() => false),
    text: await input.textContent().catch(() => null),
    send_present: (await send.count()) > 0,
    send_enabled: (await send.count()) > 0 ? await send.isEnabled().catch(() => false) : false,
  };
}

test.describe.serial('first Send across the agent startup window', () => {
  let agent: Agent | undefined;
  let failing: Agent | undefined;
  const evidence: Record<string, unknown> = {};
  let workspaceId = '';
  let sessionId = '';

  test.afterEach(() => {
    writeFileSync(join(OUT, 'ready-window.json'), JSON.stringify(evidence, null, 2));
  });
  test.afterAll(() => {
    stopAgent(agent);
    stopAgent(failing);
  });

  test('a failed agent build is reported, the draft is kept, nothing is resent', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    await scriptModel(request, [], REPLY);
    const root = mkdtempSync(join(process.env['RUNNER_TEMP'] ?? OUT, 'ready-failed-'));
    failing = startAgent('agent-failed', 18891, 19470, root, { fail: true });
    await waitForTaskRuntime(failing);
    await expect
      .poll(async () => healthSummary(await health(failing!)).agent_row !== null, {
        timeout: 240_000,
      })
      .toBe(true);
    const folder = join(root, 'workspace');
    mkdirSync(folder, { recursive: true });
    const workspace = await api<{ id: string }>(failing, 'POST', '/v1/workspaces', {
      name: 'Failed build',
      root_path: folder,
      metadata: {},
    });
    const session = await api<{ id: string }>(failing, 'POST', '/v1/sessions', {
      workspace_id: workspace.id,
      title: 'Failed build',
      approval_mode: 'ask',
    });
    const path = `/workspaces/${encodeURIComponent(workspace.id)}/sessions/${encodeURIComponent(session.id)}`;

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      const started = Date.now();
      const posts = recordPosts(page, failing, started);
      const failed: Record<string, unknown> = { posts };
      evidence[`failed_${width}`] = failed;
      await openOn(page, failing, path);
      const input = composerInput(page);
      await expect(input).toBeEditable({ timeout: 120_000 });
      await page.screenshot({ path: join(OUT, `failed-1-open-${width}.png`) });
      await input.click();
      const text = `READY_WINDOW failed build ${width}`;
      await page.keyboard.type(text, { delay: 10 });
      const atType = {
        health: healthSummary(await health(failing)),
        composer: await composerState(page),
      };
      failed['atType'] = atType;
      await sendButton(page).click({ timeout: 60_000 });
      await expect.poll(() => posts[0]?.status, { timeout: 120_000 }).toBeDefined();
      const alert = page.getByRole('alert').filter({ hasText: /\S/ });
      const shown = await alert
        .first()
        .waitFor({ timeout: 15_000 })
        .then(async () => (await alert.allInnerTexts()).join(' | '))
        .catch(() => null);
      // Observe a few seconds more: a blind resend would show up here.
      await page.waitForTimeout(8_000);
      await page.screenshot({ path: join(OUT, `failed-2-refused-${width}.png`) });
      const after = {
        alert: shown,
        composer: await composerState(page),
        transcript_user_copies: await transcriptCount(failing, session.id, text),
      };
      failed['after'] = after;
      expect(posts).toHaveLength(1);
      expect(posts[0]!.status).toBe(503);
      expect(posts[0]!.reply).toContain('"failed"');
      expect(after.composer.text ?? '').toContain(text);
      expect(after.composer.path).toContain(session.id);
      await input.click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.press('Delete');
    }
    stopAgent(failing);
    failing = undefined;
  });

  test('cold start: the first Send while the agent builds is accepted once', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    await scriptModel(request, [], REPLY);
    const root = mkdtempSync(join(process.env['RUNNER_TEMP'] ?? OUT, 'ready-window-'));
    agent = startAgent('agent-cold', 18890, 19450, root, { delayS: BUILD_DELAY_S });
    await waitForTaskRuntime(agent);
    const folder = join(root, 'workspace');
    mkdirSync(folder, { recursive: true });
    const workspace = await api<{ id: string }>(agent, 'POST', '/v1/workspaces', {
      name: 'Ready window',
      root_path: folder,
      metadata: {},
    });
    workspaceId = workspace.id;
    const session = await api<{ id: string }>(agent, 'POST', '/v1/sessions', {
      workspace_id: workspaceId,
      title: 'Ready window',
      approval_mode: 'ask',
    });
    sessionId = session.id;
    const path = `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`;

    await page.setViewportSize({ width: 1280, height: 800 });
    const started = Date.now();
    const posts = recordPosts(page, agent, started);
    const cold: Record<string, unknown> = { posts };
    evidence['cold'] = cold;
    const atOpen = healthSummary(await health(agent));
    cold['atOpen'] = atOpen;
    await openOn(page, agent, path);
    const input = composerInput(page);
    await expect(input).toBeEditable({ timeout: 120_000 });
    await input.click();
    await page.keyboard.type('READY_WINDOW first send', { delay: 10 });
    const atType = {
      ms: Date.now() - started,
      health: healthSummary(await health(agent)),
      composer: await composerState(page),
    };
    cold['atType'] = atType;
    await page.screenshot({ path: join(OUT, 'cold-1-typed-1280.png') });
    // A person presses Send as soon as it can be pressed.
    await sendButton(page).click({ timeout: 240_000 });
    const atSend = {
      ms: Date.now() - started,
      health: healthSummary(await health(agent)),
    };
    cold['atSend'] = atSend;
    await page.screenshot({ path: join(OUT, 'cold-2-sent-1280.png') });
    await expect(conversationLog(page).getByText(REPLY)).toBeVisible({ timeout: 240_000 });
    await page.screenshot({ path: join(OUT, 'cold-3-replied-1280.png') });
    const after = {
      ms: Date.now() - started,
      health: healthSummary(await health(agent)),
      composer: await composerState(page),
      transcript_user_copies: await transcriptCount(agent, sessionId, 'READY_WINDOW first send'),
      model_requests_with_text: (await modelJournal(request)).filter((entry) =>
        entry.user.includes('READY_WINDOW first send'),
      ).length,
    };
    cold['after'] = after;
    expect(posts).toHaveLength(1);
    expect(posts[0]!.session).toBe(sessionId);
    expect(posts[0]!.status).toBeLessThan(300);
    expect(after.transcript_user_copies).toBe(1);
    expect(after.composer.path).toContain(sessionId);
    expect(after.composer.text ?? '').not.toContain('READY_WINDOW');
  });

  test('restart: a Send right after the service comes back is accepted once', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    expect(agent, 'the cold case started the agent').toBeDefined();
    await scriptModel(request, [], REPLY);
    const path = `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`;
    await page.setViewportSize({ width: 1280, height: 800 });
    const started = Date.now();
    const posts = recordPosts(page, agent!, started);
    const restart: Record<string, unknown> = { posts };
    evidence['restart'] = restart;
    await openOn(page, agent!, path);
    await expect(conversationLog(page).getByText(REPLY)).toBeVisible({ timeout: 120_000 });

    // The service goes away with the conversation open, and a draft is typed meanwhile.
    const root = agent!.root;
    stopAgent(agent);
    await expect
      .poll(async () => (await health(agent!)) === undefined, { timeout: 60_000 })
      .toBe(true);
    const input = composerInput(page);
    const typedWhileDown = await input.isEditable().catch(() => false);
    if (typedWhileDown) {
      await input.click();
      await page.keyboard.type('READY_WINDOW after restart', { delay: 10 });
    }
    const whileDown = {
      ms: Date.now() - started,
      typedWhileDown,
      composer: await composerState(page),
    };
    restart['whileDown'] = whileDown;
    await page.screenshot({ path: join(OUT, 'restart-1-down-draft-1280.png') });

    agent = startAgent('agent-restart', 18890, 19450, root, { delayS: BUILD_DELAY_S });
    await waitForTaskRuntime(agent);
    if (!typedWhileDown) {
      await expect(input).toBeEditable({ timeout: 240_000 });
      await input.click();
      await page.keyboard.type('READY_WINDOW after restart', { delay: 10 });
    }
    const atRoutes = {
      ms: Date.now() - started,
      health: healthSummary(await health(agent)),
      composer: await composerState(page),
    };
    restart['atRoutes'] = atRoutes;
    await page.screenshot({ path: join(OUT, 'restart-2-routes-up-1280.png') });
    await sendButton(page).click({ timeout: 240_000 });
    const atSend = {
      ms: Date.now() - started,
      health: healthSummary(await health(agent)),
      composer: await composerState(page),
    };
    restart['atSend'] = atSend;
    await page.screenshot({ path: join(OUT, 'restart-3-sent-1280.png') });
    await expect
      .poll(async () => transcriptCount(agent!, sessionId, REPLY), { timeout: 240_000 })
      .toBe(2);
    await expect(conversationLog(page).getByText(REPLY)).toHaveCount(2, { timeout: 60_000 });
    await page.screenshot({ path: join(OUT, 'restart-4-replied-1280.png') });
    const sent = posts.filter((post) => JSON.stringify(post.body).includes('READY_WINDOW after'));
    const after = {
      ms: Date.now() - started,
      composer: await composerState(page),
      transcript_user_copies: await transcriptCount(agent, sessionId, 'READY_WINDOW after restart'),
      model_requests_with_text: (await modelJournal(request)).filter((entry) =>
        entry.user.includes('READY_WINDOW after restart'),
      ).length,
    };
    restart['after'] = after;
    expect(posts).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.session).toBe(sessionId);
    expect(sent[0]!.status).toBeLessThan(300);
    expect(after.transcript_user_copies).toBe(1);
    expect(after.composer.path).toContain(sessionId);
    expect(after.composer.text ?? '').not.toContain('READY_WINDOW');
  });
});
