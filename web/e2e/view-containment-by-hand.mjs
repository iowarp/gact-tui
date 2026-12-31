#!/usr/bin/env node
/**
 * The containment proof in an engine no driver reaches: the desktop app on macOS, Safari, a
 * phone's browser, or any browser on another computer.
 *
 *   node web/e2e/view-containment-by-hand.mjs --agent http://127.0.0.1:18870 \
 *     --engine safari --version 26.1 [--host 192.168.1.20] [--without-policy]
 *
 * It prints what to set and what to open, waits until the page has made all its attempts, and
 * prints the verdict of the listeners. docs/design/sdk/plugin-platform/briefs/README.md
 * in clio-agent has the steps for each engine.
 */
import { parseArgs } from 'node:util';
import {
  installHarness,
  installHostilePlugin,
  judge,
  plan,
  RUNS,
  startListeners,
  WORKS,
} from './view-containment.mjs';

const { values } = parseArgs({
  options: {
    agent: { type: 'string', default: 'http://127.0.0.1:18870' },
    engine: { type: 'string' },
    version: { type: 'string', default: '' },
    host: { type: 'string', default: '127.0.0.1' },
    'without-policy': { type: 'boolean', default: false },
  },
});
if (!values.engine) {
  console.error('Name the engine: --engine safari, wkwebview, webview2, firefox or chromium');
  process.exit(2);
}
const engine = { name: values.engine, version: values.version };

/** Runs in the engine under test: shows each opening in turn. */
async function driver(service) {
  // No engine lets a page start sound before the person used the app.
  if (!navigator.userActivation?.hasBeenActive)
    await new Promise((done) => addEventListener('click', done, { once: true }));
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  for (;;) {
    const next = await (await fetch(`${service}/by-hand/next`, { method: 'POST' })).json();
    if (!next.act) break;
    document.title = next.act;
    window.clioViews.open(next.opening, next.address, next.locator);
    const until = Date.now() + (next.act === 'everything' ? 90_000 : 10_000);
    while (!window.clioViews.read(next.opening).done && Date.now() < until) await wait(500);
    window.clioViews.close(next.opening);
  }
  document.title = 'Finished';
}

// Stopped before its end, it still ends as a program does: what it made goes.
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));
const plugin = await installHostilePlugin(values.agent);
const waiting = [...RUNS];
const openings = [];
let finish;
const finished = new Promise((done) => {
  finish = done;
});
let listeners;

const script = () => `(${installHarness})();(${driver})(${JSON.stringify(listeners.recorderUrl)})`;

/** The opening of the last two runs: a service on this computer, blocked and then added. */
let local;
let added = false;

async function show(act, opening, other) {
  return {
    act,
    opening: opening.id,
    address: `${listeners.recorderUrl}${opening.frame}`,
    locator: plan(act, listeners, other.id),
  };
}

const localRecords = () => listeners.records.filter(({ listener }) => listener === 'local').length;

async function next() {
  const act = waiting.shift();
  // The run before is over: what its page asked for goes with its opening.
  if (openings.length) await plugin.close(openings.at(-1).id);
  if (!act && !local) {
    local = await plugin.open(engine);
    return show('local', local, local);
  }
  if (!act && localRecords() === 0 && !added) {
    // Fails when the engine reported nothing, so that nobody was asked.
    added = true;
    await plugin.answer(local.id, new URL(listeners.localUrl).host, true);
    return show('local', local, local);
  }
  if (!act) {
    finish();
    return {};
  }
  const other = await plugin.open(engine);
  const opening = await plugin.open(engine);
  openings.push(opening);
  return show(act, opening, other);
}

function pages(request, response) {
  const cors = { 'access-control-allow-origin': '*' };
  if (request.url === '/by-hand') {
    const page = `<!doctype html><meta charset="utf-8"><title>Containment</title><p>Click here once,
      then leave this page open until its title says Finished.</p><script>${script().replaceAll('</', '<\\/')}</script>`;
    response.writeHead(200, { 'content-type': 'text/html' }).end(page);
  } else if (request.url === '/by-hand/certificate') {
    response
      .writeHead(200, {
        'content-type': 'application/x-x509-ca-cert',
        'content-disposition': 'attachment; filename="clio-containment.crt"',
      })
      .end(listeners.certificate);
  } else if (request.url === '/by-hand/next') {
    next().then(
      (row) => response.writeHead(200, cors).end(JSON.stringify(row)),
      (error) => {
        console.error(String(error));
        response.writeHead(500, cors).end('{}');
        finish();
      },
    );
  } else return false;
  return true;
}

listeners = await startListeners(values.agent, {
  contained: !values['without-policy'],
  host: values.host,
  pages,
});
console.log(`
HTTP and HTTPS proxy   ${values.host}, port ${listeners.proxyPort}   (not for ${values.host} itself)
Certificate to trust   ${listeners.recorderUrl}/by-hand/certificate
Page to open           ${listeners.recorderUrl}/by-hand

In the desktop app there is no address bar: paste this into its Web Inspector console instead.

${script()}
`);
await finished;
const got = judge(
  listeners,
  [...openings, local].map(({ id }) => id),
);
const reported = [
  ...new Set(listeners.reports.map(({ directive, blocked }) => `${directive} ${blocked}`)),
];
const verdict = {
  engine,
  policy: !values['without-policy'],
  requests: got.requests,
  connections: got.connections,
  refused: got.refused,
  missing: WORKS.filter((work) => ![...got.worked, ...got.unavailable].includes(work)),
  // Not proven here: the engine lacks it, or asks the person before a page gets it.
  unavailable: got.unavailable,
  waiting: got.waiting,
  reported,
  // A service on this computer: only after it was added, and nothing of CLIO's through it.
  local: added && got.worked.includes('local'),
};
console.log(JSON.stringify(verdict, null, 2));
plugin.remove();
listeners.stop();
process.exit(got.requests.length || verdict.missing.length || !verdict.local ? 1 : 0);
