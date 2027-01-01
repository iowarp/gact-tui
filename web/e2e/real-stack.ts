import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { REAL_STACK } from './real-stack-ports.mjs';

export const agentUrl = REAL_STACK.agentUrl;
/** The headers of a request a journey sends the agent itself. */
export const agentHeaders = { Authorization: `Bearer ${REAL_STACK.agentKey}` };

/** One scripted model reply rule (clio-agent scripts/scripted_model_server.py). */
export interface ScriptRule {
  name?: string;
  when?: {
    user?: string;
    step?: number;
    after_tool?: string | null;
    /** How many tool results the conversation carries so far. */
    tool_count?: number;
    system?: string;
    /** In what the request carries before the person's last message. */
    history?: string;
  };
  reply: {
    text?: string;
    calls?: { name: string; arguments?: Record<string, unknown> }[];
    delay_s?: number;
    /** Seconds over which the calls' arguments, or the text without calls, is streamed. */
    typing_s?: number;
    /** What the model thinks aloud before its reply. */
    thinking?: string;
  };
}

/** Replace what the scripted model answers. Unmatched requests get `fallback`. */
export async function scriptModel(
  request: APIRequestContext,
  rules: ScriptRule[],
  fallback = 'Done.',
): Promise<void> {
  const reset = await request.post(`${REAL_STACK.modelUrl}/__scripted/reset`);
  expect(reset.ok()).toBe(true);
  const response = await request.post(`${REAL_STACK.modelUrl}/__scripted/script`, {
    data: { model: 'clio-scripted', rules, default: { text: fallback } },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

export interface ModelRequest {
  rule: string;
  step: number;
  user: string;
  after_tool: string;
  tool_result: string;
  offered: string[];
}

/** Every request the scripted model answered since the last script, in order. */
export async function modelJournal(request: APIRequestContext): Promise<ModelRequest[]> {
  const response = await request.get(`${REAL_STACK.modelUrl}/__scripted/journal`);
  return ((await response.json()) as { requests: ModelRequest[] }).requests;
}

/** Attach the model journal to the report when a journey fails. */
export function attachJournalOnFailure(): void {
  test.afterEach(async ({ request }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    const journal = await modelJournal(request).catch(() => []);
    await testInfo.attach('scripted-model-journal.json', {
      body: JSON.stringify(journal, null, 2),
      contentType: 'application/json',
    });
  });
}

export async function apiJson<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  data?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  const response = await request.fetch(`${agentUrl}${path}`, {
    method,
    data,
    headers: { ...agentHeaders, ...headers },
  });
  expect(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`).toBe(
    true,
  );
  return (await response.json()) as T;
}

export interface Conversation {
  workspaceId: string;
  sessionId: string;
  /** The workspace folder on disk. */
  root: string;
  url: string;
}

const folders: string[] = [];

/** A new folder outside the checkout, which goes when the test is over (`registerRealStack`). */
export function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'clio-journey-'));
  folders.push(folder);
  return folder;
}

/** A fresh workspace folder and an empty session in it, created through the agent's API. */
export async function newConversation(
  request: APIRequestContext,
  title: string,
  options: { approval_mode?: 'ask' | 'auto-edits' | 'bypass'; root?: string } = {},
): Promise<Conversation> {
  const root = options.root ?? temporaryFolder();
  mkdirSync(root, { recursive: true });
  const workspace = await apiJson<{ id: string }>(request, 'POST', '/v1/workspaces', {
    name: title,
    root_path: root,
    metadata: {},
  });
  const session = await newSession(request, workspace.id, title, options.approval_mode);
  return {
    workspaceId: workspace.id,
    sessionId: session,
    root,
    url: sessionPath(workspace.id, session),
  };
}

export async function newSession(
  request: APIRequestContext,
  workspaceId: string,
  title: string,
  approvalMode: 'ask' | 'auto-edits' | 'bypass' = 'ask',
): Promise<string> {
  const session = await apiJson<{ id: string }>(request, 'POST', '/v1/sessions', {
    workspace_id: workspaceId,
    title,
    approval_mode: approvalMode,
  });
  return session.id;
}

export function sessionPath(workspaceId: string, sessionId: string): string {
  return `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`;
}

/** Publish official A2UI 0.9.1 messages through the agent's producer route. */
export async function produceA2ui(
  request: APIRequestContext,
  sessionId: string,
  messages: unknown[],
): Promise<void> {
  await apiJson(
    request,
    'POST',
    `/v1/sessions/${encodeURIComponent(sessionId)}/a2ui/messages`,
    { messages },
    { 'x-a2ui-version': '0.9.1' },
  );
}

const BASIC_CATALOG_PLUGIN = 'a2ui-basic';

/**
 * Make the official A2UI basic catalog producible in one session. The agent accepts a
 * catalog only when a plugin of the session's agent declares it, and the bundled agents
 * declare clio-workspace only, so the journey installs the plugin a person would: a
 * private local one declaring `basic`, trusted, and added to this session.
 */
export async function allowBasicCatalog(
  request: APIRequestContext,
  sessionId: string,
): Promise<void> {
  const manifest = {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    name: BASIC_CATALOG_PLUGIN,
    version: '1.0.0',
    description: 'Official A2UI basic catalog',
    extensions: { 'ai.iowarp.clio': { title: 'A2UI basic', catalogs: ['basic'] } },
  };
  const created = await request.post(`${agentUrl}/v1/plugins/local`, {
    headers: agentHeaders,
    data: { name: BASIC_CATALOG_PLUGIN, files: { 'plugin.json': JSON.stringify(manifest) } },
  });
  const text = await created.text();
  expect(
    created.ok() || /already exists/u.test(text),
    `install ${BASIC_CATALOG_PLUGIN}: ${text}`,
  ).toBe(true);
  await apiJson(request, 'POST', '/v1/plugins/marketplaces/private-local/trust', {});
  await apiJson(request, 'PATCH', `/v1/sessions/${encodeURIComponent(sessionId)}/agent`, {
    add: [`private-local/${BASIC_CATALOG_PLUGIN}`],
  });
}

interface OwnPlugin {
  ref: string;
  path: string;
}

/**
 * Take a plugin of the person's own away again: one stack serves every spec, and what a plugin
 * does (a behavior that asks) holds in the conversations of the next.
 */
async function removeOwnPlugin(
  request: APIRequestContext,
  isIt: (plugin: OwnPlugin) => boolean,
): Promise<void> {
  const { plugins } = await apiJson<{ plugins: OwnPlugin[] }>(request, 'GET', '/v1/plugins/mine');
  const made = plugins.find(isIt);
  if (!made) return;
  const ref = encodeURIComponent(made.ref);
  const removed = await request.delete(`${agentUrl}/v1/plugins/mine?ref=${ref}`, {
    headers: agentHeaders,
  });
  expect(removed.ok(), await removed.text()).toBe(true);
}

/** Take away the plugin of the person's plugin file `file`. */
export const removePluginFile = (request: APIRequestContext, file: string): Promise<void> =>
  removeOwnPlugin(request, ({ path }) => path.split(/[\\/]/u).at(-1) === file);

export const removeBasicCatalog = (request: APIRequestContext): Promise<void> =>
  removeOwnPlugin(request, ({ ref }) => ref.split('/').at(-1) === BASIC_CATALOG_PLUGIN);

/**
 * Connect every page of the test to the real agent, remove the test's folders after it, and
 * fail the test on any page error. Console errors and failed requests are not failures by themselves: a real
 * journey (a denied tool, a refused frame) produces them on purpose, and the
 * assertions check what the person sees instead.
 */
export function registerRealStack(): void {
  attachJournalOnFailure();
  const errors = new WeakMap<Page, string[]>();
  test.beforeEach(async ({ page }) => {
    const seen: string[] = [];
    errors.set(page, seen);
    page.on('pageerror', (error) => seen.push(error.message));
    await page.addInitScript(
      ({ endpoint, key }) => {
        try {
          localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
          sessionStorage.setItem(`clio.access-key:${endpoint}`, key);
        } catch {
          // Opaque MCP App frames have no storage.
        }
      },
      { endpoint: agentUrl, key: REAL_STACK.agentKey },
    );
  });
  test.afterEach(async ({ page }) => {
    try {
      expect(errors.get(page) ?? []).toEqual([]);
    } finally {
      for (const folder of folders.splice(0))
        rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  });
}

export function conversationLog(page: Page): Locator {
  return page.getByRole('log', { name: 'Conversation' });
}

export function composerInput(page: Page): Locator {
  return page.getByRole('combobox', { name: /^Ask / });
}

/** Type a message into the composer and send it, as a person does. */
export async function send(page: Page, text: string): Promise<void> {
  const input = composerInput(page);
  await expect(input).toBeEditable({ timeout: 30_000 });
  await input.fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

/** The pending decision card of one kind: question, permission or plan_exit. */
export function decisionCard(page: Page, kind: 'question' | 'permission' | 'plan_exit'): Locator {
  return page.locator(`[data-interaction-kind="${kind}"]`);
}

/** Close open notifications as a person would, so a toast never covers the transcript. */
export async function closeNotifications(page: Page): Promise<void> {
  const notifications = page.getByRole('region', { name: /^Notifications/ });
  await expect(async () => {
    const close = notifications.getByRole('button', { name: 'Close toast' }).first();
    if ((await close.count()) > 0) await close.click({ timeout: 1_000 });
    await expect(notifications.getByRole('listitem')).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

/** Open the workbench and one of its lists (Files, Artifacts, Activity...). */
export async function showWorkbenchList(page: Page, name: string): Promise<Locator> {
  const toggle = page.getByRole('button', { name: /^(?:Show|Hide) the workbench$/u });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  const item = page
    .getByRole('toolbar', { name: 'Workbench lists', exact: true })
    .getByRole('button', { name, exact: true });
  if ((await item.getAttribute('aria-pressed')) !== 'true') await item.click();
  const list = page.getByRole('region', { name: `${name} list`, exact: true });
  await expect(list).toBeVisible();
  return list;
}

/** The Python of the pinned clio-agent checkout's synced environment. */
export function agentPython(): string {
  const checkout = process.env['CLIO_AGENT_CHECKOUT'];
  if (!checkout) throw new Error('CLIO_AGENT_CHECKOUT is not set');
  return process.platform === 'win32'
    ? join(checkout, '.venv', 'Scripts', 'python.exe')
    : join(checkout, '.venv', 'bin', 'python');
}

export function agentCheckoutPath(...parts: string[]): string {
  const checkout = process.env['CLIO_AGENT_CHECKOUT'];
  if (!checkout) throw new Error('CLIO_AGENT_CHECKOUT is not set');
  return join(checkout, ...parts);
}
