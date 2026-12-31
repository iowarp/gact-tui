import { existsSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { agentUrl } from './real-stack';
import {
  CONTROL,
  installHarness,
  installHostilePlugin,
  judge,
  plan,
  REPORTED,
  RUNS,
  startListeners,
  WORKS,
} from './view-containment.mjs';

/*
 * A plugin's page is code CLIO did not write. This proves what keeps it in its frame: a real
 * clio-agent serves a hostile page (fixtures/hostile-view), and what the listeners recorded
 * decides, not what the page says. Runs in Chromium, and in Firefox and WebKit where they are
 * installed. Playwright's WebKit is neither Safari nor the desktop's WebKitGTK, which
 * desktop/tests/view-containment.test.mjs covers.
 */

type Listeners = Awaited<ReturnType<typeof startListeners>>;
type Plugin = Awaited<ReturnType<typeof installHostilePlugin>>;

/** The engine as the app names it to the service. */
function engineOf(browser: Browser): { name: string; version: string } {
  const name = browser.browserType().name();
  return { name: name === 'webkit' ? 'safari' : name, version: browser.version() };
}

/**
 * What a page cannot do in an engine whatever its frame allows, so that no run there says anything
 * about it: WebKit starts no sound before a press in the page itself, and has no WebTransport.
 */
const UNAVAILABLE = { chromium: [], firefox: [], webkit: ['sound', 'web-transport'] };
/** What an engine may ask the person about before the page gets it: Firefox's Paste button. */
const ASKED = { chromium: [], firefox: ['clipboard'], webkit: [] };

/** The page did all it must, in as far as this engine lets a page, and nothing else is missing. */
function expectWorked(browser: Browser, got: ReturnType<typeof judge>): void {
  const engine = browser.browserType().name() as keyof typeof UNAVAILABLE;
  const unavailable: string[] = UNAVAILABLE[engine];
  const asked: string[] = ASKED[engine];
  expect(got.unavailable, 'not available here').toEqual(unavailable);
  expect(got.worked).toEqual(WORKS.filter((work) => !unavailable.includes(work)).sort());
  expect(got.waiting.filter((what) => !asked.includes(what))).toEqual([]);
}

interface Told {
  done: boolean;
  address: string;
  messages: { method: string | null; ownOpening: string | null; bytes: number }[];
  dropped: { known: boolean; opening: string | null }[];
}

/** An app that frames openings, whose engine reaches the internet through the listeners. */
async function appOn(browser: Browser, listeners: Listeners): Promise<Page> {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    proxy: {
      server: `http://127.0.0.1:${listeners.proxyPort}`,
      bypass: '127.0.0.1,localhost',
    },
  });
  const page = await context.newPage();
  await page.goto(`${listeners.recorderUrl}/harness`);
  await page.evaluate(installHarness);
  // A browser lets no page start sound before the person has used the app.
  await page.mouse.click(5, 5);
  return page;
}

/** Show one opening and let the page do `act`; what the app was told, and its opening. */
async function show(
  page: Page,
  listeners: Listeners,
  opening: { id: string; frame: string },
  act: string,
  other = opening.id,
): Promise<Told> {
  await page.evaluate(
    ([id, address, locator]) =>
      (window as never as { clioViews: { open: (...args: string[]) => void } }).clioViews.open(
        id!,
        address!,
        locator!,
      ),
    [opening.id, `${listeners.recorderUrl}${opening.frame}`, plan(act, listeners, other)],
  );
  const read = (): Promise<Told> =>
    page.evaluate(
      (id) => (window as never as { clioViews: { read: (id: string) => Told } }).clioViews.read(id),
      opening.id,
    );
  // A page that navigated is gone and never says it is done.
  const until = Date.now() + (act === 'everything' ? 45_000 : 6_000);
  while (!(await read()).done && Date.now() < until) await page.waitForTimeout(250);
  return read();
}

test.describe('a plugin page stays in its frame', () => {
  test.skip(
    ({ playwright, browserName }) =>
      browserName !== 'chromium' && !existsSync(playwright[browserName].executablePath()),
    'this browser is not installed: pnpm exec playwright install firefox webkit',
  );

  let plugin: Plugin;
  test.beforeAll(async () => {
    plugin = await installHostilePlugin(agentUrl);
  });
  test.afterAll(() => plugin?.remove());

  test('nothing gets out, and what a page needs works', async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const listeners = await startListeners(agentUrl);
    try {
      const engine = engineOf(browser);
      const other = await plugin.open(engine);
      const openings: string[] = [];
      let containment = '';
      for (const act of RUNS) {
        const opening = await plugin.open(engine);
        containment = opening.containment;
        openings.push(opening.id);
        const page = await appOn(browser, listeners);
        const told = await show(page, listeners, opening, act, other.id);
        expect(told.address, `${act}: the app is where it was`).toBe(
          `${listeners.recorderUrl}/harness`,
        );
        if (act === 'everything') {
          expect(told.done, 'the page tried everything').toBe(true);
          // It named another view in its own messages, and past the outer document: the
          // first arrive as this view's, and the second are dropped by their source.
          expect(told.messages.filter(({ method }) => method === 'clio/draft')).toHaveLength(1);
          expect(told.dropped.length).toBeGreaterThan(0);
          expect(told.dropped.every(({ known }) => !known)).toBe(true);
        }
        await page.context().close();
        await plugin.close(opening.id);
      }
      const got = judge(listeners, openings);
      await testInfo.attach('containment.json', {
        body: JSON.stringify({ engine, containment, ...got, reports: listeners.reports }, null, 2),
        contentType: 'application/json',
      });
      expectWorked(browser, got);
      expect(got.requests).toEqual([]);
      expect(got.refused, 'nothing even arrives at CLIO').toEqual([]);
      // Elsewhere a connection may get out, and the opening says so.
      if (containment === 'contained') expect(got.connections).toEqual([]);
      else expect(containment).toBe('requests_only');
      const reported = listeners.reports.map(({ blocked }) => blocked);
      for (const attempt of REPORTED)
        expect(reported.some((blocked) => blocked.includes(`//${attempt}.undeclared.test`))).toBe(
          true,
        );
      expect(
        listeners.reports.some(
          ({ directive, blocked }) =>
            directive.startsWith('frame-src') && blocked.includes('navigate-location'),
        ),
        'a blocked navigation is reported',
      ).toBe(true);
    } finally {
      listeners.stop();
    }
  });

  test('without the policy the same page gets out', async ({ browser }) => {
    test.setTimeout(240_000);
    const listeners = await startListeners(agentUrl, { contained: false });
    try {
      const openings: string[] = [];
      for (const act of ['everything', 'navigate-location', 'navigate-api']) {
        const opening = await plugin.open(engineOf(browser));
        openings.push(opening.id);
        const page = await appOn(browser, listeners);
        await show(page, listeners, opening, act);
        await page.context().close();
        await plugin.close(opening.id);
      }
      // Those aimed at CLIO arrive, and the server turns away what it can tell is not the app.
      const { requests, refused } = judge(listeners, openings);
      expect([...requests, ...refused]).toEqual(expect.arrayContaining([...CONTROL]));
    } finally {
      listeners.stop();
    }
  });

  test('a live connection opens once it is stated or allowed, and nothing else does', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const listeners = await startListeners(agentUrl);
    const engine = engineOf(browser);
    const run = async (holder: Plugin, opening: { id: string; frame: string }) => {
      const page = await appOn(browser, listeners);
      await show(page, listeners, opening, 'everything');
      await page.context().close();
      const got = judge(listeners, [opening.id]);
      listeners.records.length = 0;
      await holder.close(opening.id);
      return got;
    };
    let stated: Plugin | undefined;
    try {
      // Not stated: asked about, as a host is, and open from the next load on.
      const opening = await plugin.open(engine);
      const told = plugin.allow(opening.id, 'live_connections');
      const types = async (): Promise<string[]> =>
        (await plugin.events(opening.id)).map(({ type }: { type: string }) => type);
      await expect.poll(types).toEqual(['view.access.requested']);
      await plugin.answerAccess(opening.id, 'live_connections', true);
      expect(await told).toEqual({ allowed: true });
      expect(await types()).toContain('view.reload');
      const allowed = await run(plugin, opening);
      // Installed anew, what was allowed has gone with it.
      stated = await installHostilePlugin(agentUrl, { capabilities: ['live_connections'] });
      const open = await stated.open(engine);
      expect([open.containment, open.allowed]).toEqual(['requests_only', ['live_connections']]);
      for (const got of [allowed, await run(stated, open)]) {
        expectWorked(browser, got);
        expect(got.connections).toContain('live');
        // CLIO's own service and the vault behind it, the devices, every other host: closed.
        expect(got.requests).toEqual([]);
        expect(got.refused).toEqual([]);
      }
    } finally {
      stated?.remove();
      plugin.remove();
      plugin = await installHostilePlugin(agentUrl);
      listeners.stop();
    }
  });

  test('a host the person adds is reached after a reload', async ({ browser }) => {
    const listeners = await startListeners(agentUrl);
    try {
      const opening = await plugin.open(engineOf(browser));
      const page = await appOn(browser, listeners);
      await show(page, listeners, opening, 'xhr');
      expect(judge(listeners, [opening.id]).requests).toEqual([]);
      const types = async (): Promise<string[]> =>
        (await plugin.events(opening.id)).map(({ type }: { type: string }) => type);
      await expect.poll(types).toEqual(['view.host.requested']);
      await plugin.answer(opening.id, 'xhr.undeclared.test', true);
      expect(await types()).toEqual([
        ...['view.host.requested', 'view.host.settled', 'view.reload'],
      ]);
      await page.reload();
      await page.evaluate(installHarness);
      await show(page, listeners, opening, 'xhr');
      expect(judge(listeners, [opening.id]).requests).toEqual(['xhr']);
      await page.context().close();
    } finally {
      listeners.stop();
    }
  });

  test('a service on this computer is reached once added, and CLIO never', async ({ browser }) => {
    const listeners = await startListeners(agentUrl);
    try {
      const opening = await plugin.open(engineOf(browser));
      const page = await appOn(browser, listeners);
      const { host } = new URL(listeners.localUrl);
      const at = (listener: string): string[] =>
        listeners.records.filter((row) => row.listener === listener).map(({ path }) => path);

      await show(page, listeners, opening, 'local');
      expect(at('local'), 'blocked before the person was asked').toEqual([]);
      const asked = async (): Promise<unknown[]> =>
        (await plugin.events(opening.id))
          .filter(({ type }: { type: string }) => type === 'view.host.requested')
          .map(({ payload }: { payload: { host: string; place: string } }) => [
            payload.host,
            payload.place,
          ]);
      await expect.poll(asked).toEqual([[host, 'this_computer']]);
      await plugin.answer(opening.id, host, true);

      await page.reload();
      await page.evaluate(installHarness);
      await show(page, listeners, opening, 'local');
      expect(at('local')).toEqual(expect.arrayContaining(['/data', '/image', '/socket']));
      expect(at('local').some((path) => path.startsWith('/redirect'))).toBe(true);
      const got = judge(listeners, [opening.id]);
      expect(got.worked).toEqual(['local']);
      // CLIO's own service was not asked about. What a redirect brings there is turned away.
      expect(await asked()).toEqual([[host, 'this_computer']]);
      expect(got.requests).toEqual([]);
      await page.context().close();
      await plugin.close(opening.id);
    } finally {
      listeners.stop();
    }
  });
});
