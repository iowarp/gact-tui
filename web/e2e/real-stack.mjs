#!/usr/bin/env node
/**
 * The real CLIO stack the browser journeys drive: clio-agent from a pinned checkout,
 * talking to clio-agent's scripted OpenAI-compatible model server. Only the model's
 * replies are scripted; the agent loop, tools, permission gate, persistence and event
 * stream are the shipped ones.
 *
 *   CLIO_AGENT_CHECKOUT=/path/to/clio-agent node e2e/real-stack.mjs
 *
 * The checkout must be synced (`uv sync --frozen`) with its marketplace submodule. A
 * readiness server answers 200 on REAL_STACK_READY_PORT/ready once the agent's task
 * runtime is up, which is what Playwright's webServer waits for.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { REAL_STACK } from './real-stack-ports.mjs';

const checkout = process.env.CLIO_AGENT_CHECKOUT;
if (!checkout || !existsSync(join(checkout, 'scripts', 'scripted_model_server.py'))) {
  console.error('real-stack: set CLIO_AGENT_CHECKOUT to a synced clio-agent checkout');
  process.exit(2);
}
const root = resolve(
  process.env.REAL_STACK_DIR ?? join(tmpdir(), `clio-real-stack-${process.pid}`),
);
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const python =
  process.env.REAL_STACK_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const children = [];

function start(name, command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  const prefix = `[${name}] `;
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      for (const line of chunk.split(/\r?\n/)) if (line) process.stdout.write(prefix + line + '\n');
    });
  }
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`real-stack: ${name} exited (${code ?? signal}); stopping`);
      void stop(1);
    }
  });
  children.push(child);
  return child;
}

let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  // The agent gets its own shutdown budget so it stops its clio-core daemon itself.
  for (const child of children.reverse()) child.kill('SIGTERM');
  const deadline = Date.now() + 30_000;
  while (children.some((child) => child.exitCode === null && child.signalCode === null)) {
    if (Date.now() > deadline) {
      for (const child of children) child.kill('SIGKILL');
      break;
    }
    await sleep(250);
  }
  process.exit(code);
}
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));

const scriptFile = join(root, 'script.json');
writeFileSync(scriptFile, JSON.stringify({ rules: [], default: { text: 'Ready.' } }));
start('model', python, [
  join(checkout, 'scripts', 'scripted_model_server.py'),
  '--script',
  scriptFile,
  '--port',
  String(REAL_STACK.modelPort),
]);

const home = join(root, 'home');
const env = {
  ...process.env,
  CLIO_AGENT_HOME: home,
  CLIO_RUNTIME_STATE_DIR: join(root, 'runtime'),
  XDG_CONFIG_HOME: join(root, 'xdg', 'config'),
  XDG_DATA_HOME: join(root, 'xdg', 'data'),
  XDG_STATE_HOME: join(root, 'xdg', 'state'),
  XDG_CACHE_HOME: join(root, 'xdg', 'cache'),
  CLIO_LOG: join(root, 'agent.log'),
  CLIO_CORE_PORT: String(REAL_STACK.corePort),
  CLIO_ARC_CTE_FILE_CAPACITY: '256MB',
  CLIO_DEFAULT_MARKETPLACE:
    process.env.REAL_STACK_MARKETPLACE ?? join(checkout, 'external', 'clio-agent-marketplace'),
  CLIO_LM_PROVIDER: 'lm_studio',
  CLIO_LM_API_BASE: `${REAL_STACK.modelUrl}/v1`,
  CLIO_LM_MODEL: 'clio-scripted',
  CLIO_AUTH_TOKEN: REAL_STACK.agentKey,
  // The agent serves the built app as `clio web` has it do (journey-access-key).
  CLIO_WEB_DIR: resolve(import.meta.dirname, '..', 'dist'),
  CLIO_GACT_CORS_ORIGINS: REAL_STACK.uiOrigins.join(','),
};
// Chromium's own sandbox does not start for root, as these journeys run in a container. Only this
// test stack turns it off; the product asks for the setting.
if (process.getuid?.() === 0) env.CLIO_BROWSER_ALLOW_UNSANDBOXED ??= '1';
for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']) {
  mkdirSync(env[key], { recursive: true });
}
mkdirSync(home, { recursive: true });

async function json(url) {
  try {
    const headers = { Authorization: `Bearer ${REAL_STACK.agentKey}` };
    const response = await fetch(url, { headers });
    return response.ok ? await response.json() : undefined;
  } catch {
    return undefined;
  }
}

const modelDeadline = Date.now() + 60_000;
while (!(await json(`${REAL_STACK.modelUrl}/v1/models`))) {
  if (Date.now() > modelDeadline) {
    console.error('real-stack: the scripted model server did not answer within 60s');
    await stop(1);
  }
  await sleep(250);
}

start(
  'agent',
  'uv',
  [
    'run',
    '--no-sync',
    'clio-agent',
    'serve',
    '--host',
    '127.0.0.1',
    '--port',
    String(REAL_STACK.agentPort),
  ],
  { cwd: checkout, env },
);

let ready = false;
const startedAt = Date.now();
const readiness = createServer((request, response) => {
  response.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ ready, root }));
});
readiness.listen(REAL_STACK.readyPort, '127.0.0.1');

while (!ready) {
  const health = await json(`${REAL_STACK.agentUrl}/v1/health`);
  if (health?.boot?.marks && 'task_runtime_ready' in health.boot.marks) {
    ready = true;
    break;
  }
  if (Date.now() - startedAt > 300_000) {
    console.error('real-stack: the agent task runtime was not ready within 300s');
    if (existsSync(env.CLIO_LOG)) console.error(readFileSync(env.CLIO_LOG, 'utf8').slice(-8000));
    await stop(1);
  }
  await sleep(1000);
}
console.log(
  `real-stack: ready in ${Math.round((Date.now() - startedAt) / 1000)}s ` +
    `(agent ${REAL_STACK.agentUrl}, model ${REAL_STACK.modelUrl}, state ${root})`,
);
