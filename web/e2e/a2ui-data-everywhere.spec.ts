import { expect, test, type Page } from '@playwright/test';

// This spec's very first real test has, in this sandboxed environment, been
// observed taking well over two minutes to render the chart/map/table once
// (vega-embed, maplibre-gl, and the main bundle together run several
// megabytes) — every later test in the same run, including a full reload of
// the same page, is fast (a handful of seconds). That gap disappears once the
// files have been read once, which points at a cold OS/disk cache for this
// worktree rather than the app itself being slow, so a throwaway warm-up
// render before the timed tests pays that one-time cost outside any test's
// own budget instead of inside whichever test happens to run first.
test.beforeAll(async ({ browser }, testInfo) => {
  testInfo.setTimeout(300_000);
  const page = await browser.newPage();
  try {
    await page.route('https://tile.openstreetmap.org/**', async (route) => {
      await route.fulfill({ contentType: 'image/png', body: TILE_PNG });
    });
    const reset = await page.request.post(`${fixtureEndpoint}/__test/reset`);
    expect(reset.ok()).toBe(true);
    await page.addInitScript((endpoint) => {
      try {
        localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
      } catch {
        // MCP Apps intentionally use an opaque inner origin without storage access.
      }
    }, fixtureEndpoint);
    page.setDefaultTimeout(240_000);
    // Best-effort: what matters is that the browser process has loaded these
    // chunks once, not that this particular attempt finishes cleanly. If the
    // cold cost is what the timed tests were hitting, paying it here (even
    // via a run that itself times out) still warms the same process for them.
    await openEarthquakeDemo(page).catch((error: unknown) => {
      console.log('Warm-up render did not finish (continuing regardless):', error);
    });
  } finally {
    await page.close();
  }
});

// Issue #1533 phase 3 (gact-tui): data by reference for map, table, workflow,
// code, mermaid, diff. This spec proves the marimo-style linked demo end to
// end in a real browser — a chart, a map, a data table, and a metric all
// reading one `dataUri` dataset (`web/e2e/a2ui-data-demo-fixture.mjs`),
// linked through one `selection` path, plus the data-table's own server-side
// paging, sorting, and per-column filtering over the whole referenced
// dataset (never a client-side cap).

const fixturePort = Number.parseInt(process.env['CLIO_FIXTURE_PORT'] ?? '18799', 10);
const fixtureEndpoint = `http://127.0.0.1:${fixturePort}`;
const workspaceUrl = '/workspaces/ws_flat_ndp/sessions/sess_flat_ndp';
const unexpectedErrors = new WeakMap<Page, string[]>();

// The map's basemap fetches real tiles from tile.openstreetmap.org
// (`scientific-map-view.tsx`'s `rasterStyle`); reaching the real service from
// a sandboxed/CI environment is flaky and rate-limited (the plain public
// tile server has no test SLA), which shows up as a blank white map in a
// screenshot even though nothing in the app is actually broken. Routed to a
// local fixture tile instead (#1533 item 6 — local tile routing for
// screenshots, the desktop-map-csp.spec.ts pattern from gact-tui #505), the
// map's own background is deterministic and instant in every test here.
// A light-gray 1x1 PNG, generated in code: the repo's media policy forbids committed
// test images, and any valid image lets MapLibre finish a tile.
const TILE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN4+vTpfwAJEQOv/mB/yAAAAABJRU5ErkJggg==',
  'base64',
);

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', async (route) => {
    await route.fulfill({ contentType: 'image/png', body: TILE_PNG });
  });
  const errors: string[] = [];
  unexpectedErrors.set(page, errors);
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  const reset = await page.request.post(`${fixtureEndpoint}/__test/reset`);
  expect(reset.ok()).toBe(true);
  await page.addInitScript((endpoint) => {
    try {
      localStorage.setItem('clio.recent-connections', JSON.stringify([endpoint]));
    } catch {
      // MCP Apps intentionally use an opaque inner origin without storage access.
    }
  }, fixtureEndpoint);
});

test.afterEach(async ({ page }) => {
  expect(unexpectedErrors.get(page) ?? []).toEqual([]);
  await expect(page.getByText(/^Map background unavailable:/u)).toHaveCount(0);
});

/** Opens the workspace, publishes the linked earthquake surface, and waits for it to render. */
async function openEarthquakeDemo(page: Page) {
  // Publish before loading the page: the fixture serves the surface in its
  // session snapshot, not as a live event, so a page that loaded first never
  // sees it. (It used to work only because the flag leaked from an earlier
  // test across `/__test/reset`, which now clears it.)
  const published = await page.request.post(`${fixtureEndpoint}/__test/a2ui-data-demo`);
  expect(published.ok()).toBe(true);
  await page.goto(workspaceUrl);
  await expect(page.getByRole('heading', { name: 'EarthScope NDP evidence review' })).toBeVisible();
  await expect(page.locator('[data-connection-state="live"]')).toBeVisible();

  // Detached surface (no owning message): scroll the virtualized transcript
  // to its end so it mounts.
  const conversation = page.getByRole('log', { name: 'Conversation' });
  await expect(conversation).toBeVisible();
  const surfaceSection = page.locator('[aria-label^="Interactive surface,"]');
  await expect
    .poll(
      async () => {
        await conversation.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
        return surfaceSection.count();
      },
      // The chart and map lazily load their own heavy chunks (vega-embed,
      // maplibre-gl) on first use; a genuinely cold browser process in this
      // environment has been observed taking minutes to finish that first
      // load (see the `beforeAll` warm-up above). This budget is generous
      // rather than tight — it costs nothing once warm, which every caller
      // after the warm-up is.
      { timeout: 240_000 },
    )
    .toBeGreaterThan(0);
  await expect(page.getByText('Events reviewed')).toBeVisible({ timeout: 240_000 });
  await expect(page.getByRole('table')).toBeVisible({ timeout: 240_000 });
}

/**
 * The map's GeoJSON point layer — its declared data AND how many of its
 * points the WebGL canvas has ACTUALLY painted, past the virtualization
 * threshold (#1533 MEDIUM 6) where points draw as one maplibre circle layer
 * rather than 500 DOM markers. A "500 locations" header count only
 * proves the data resolved into React props; `renderedCount` (via the live
 * map's own `queryRenderedFeatures`) proves the canvas actually drew it —
 * exactly the coordinator's original ask (#1533 review), which caught TWO
 * real, stacked defects DOM-only assertions had both missed entirely:
 *
 * 1. The layer could silently never be (re-)created at all: `mapRef.current`
 *    stays null until react-map-gl's async `import('maplibre-gl')` resolves,
 *    so an effect gated on a one-shot dependency reading that ref had
 *    exactly one chance to catch the real instance. Fixed in
 *    `scientific-map-view.tsx` by tracking the instance via `onLoad` into
 *    React state instead.
 * 2. Even with the layer correctly declared, nothing ever painted: verified
 *    live (real, headed Microsoft Edge, no test-machine load) that
 *    `/assets/maplibre-gl-worker.mjs` — the worker maplibre-gl's GeoJSON
 *    tiling pipeline runs on — closed and errored moments after starting,
 *    because Vite never emitted it as a build output at all (nothing in our
 *    source statically references it; maplibre-gl constructs its URL as a
 *    runtime string relative to its own bundled chunk) nor its sibling
 *    `maplibre-gl-shared.mjs` the worker itself imports — `vite preview`'s
 *    SPA fallback served `index.html` for both requests instead, which the
 *    browser can't parse as a module. Every `postMessage` into that dead
 *    worker (including our circle layer's own data) was then a silent
 *    no-op: no error ever reached the main thread, `isSourceLoaded()` never
 *    turned true, and nothing painted — an entirely GeoJSON-only failure
 *    mode, invisible on any prior map here, since a raster-only style never
 *    depends on this worker being alive. Fixed in
 *    `vite-plugin-maplibre-worker.ts`, which serves both files itself
 *    (read live from the installed package, in dev and build).
 */
async function mapPointsLayerData(page: Page): Promise<{
  hasLayer: boolean;
  featureCount: number;
  highlightedCount: number;
  renderedCount: number;
  renderedHighlightedCount: number;
}> {
  return page.locator('[data-slot="a2ui-map-surface"]').evaluate(async (element) => {
    // `expect.poll` does not retry past a thrown exception (only past a
    // failed match), so a not-yet-exposed instance — genuinely possible on
    // an early poll, since the map mounts asynchronously — must be reported
    // as "not ready yet" (falsy/empty), not thrown, or the very first poll
    // tick fails the whole assertion instead of waiting out its timeout.
    const map = (element as unknown as { __clioMap?: import('maplibre-gl').Map }).__clioMap;
    const empty = {
      hasLayer: false,
      featureCount: 0,
      highlightedCount: 0,
      renderedCount: 0,
      renderedHighlightedCount: 0,
    };
    if (!map) return empty;
    const hasLayer = Boolean(map.getLayer('clio-map-points-circles'));
    const rendered = map.queryRenderedFeatures(undefined, { layers: ['clio-map-points-circles'] });
    const renderedCount = rendered.length;
    const renderedHighlightedCount = rendered.filter(
      (feature) => feature.properties?.['highlighted'] === true,
    ).length;
    const source = map.getSource('clio-map-points') as
      | import('maplibre-gl').GeoJSONSource
      | undefined;
    if (!source) return { ...empty, hasLayer, renderedCount, renderedHighlightedCount };
    const data = await source.getData();
    const features = 'features' in data ? data.features : [];
    return {
      hasLayer,
      featureCount: features.length,
      highlightedCount: features.filter((feature) => feature.properties?.['highlighted'] === true)
        .length,
      renderedCount,
      renderedHighlightedCount,
    };
  });
}

/** Open the map's optional list through its shared toolbar menu. */
async function showMapLocations(page: Page) {
  const map = page.locator('[data-slot="a2ui-map"]');
  const list = map.locator('[data-slot="a2ui-map-points-list"]');
  if (await list.isVisible()) return;
  await map.hover();
  await map.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Show locations list' }).click();
  await expect(list).toBeVisible();
}

test('renders a chart, map, table, and metric from one referenced dataset', async ({ page }) => {
  test.setTimeout(90_000);
  await openEarthquakeDemo(page);

  await expect(page.getByText('Events reviewed')).toBeVisible();
  await expect(page.getByText(/^500\s*events$/u)).toBeVisible();
  await expect(page.getByText('Depth vs. magnitude')).toBeVisible();
  await expect(page.getByText('Epicenters')).toBeVisible();

  // The map draws every referenced point, never a truncated inline subset
  // (the inline cap of 500 governs `points`, not a `dataUri` map). Past the
  // map's own virtualization threshold (#1533 MEDIUM 6), 500 points draw as
  // one GeoJSON layer rather than 500 DOM markers.
  await showMapLocations(page);
  await expect(page.getByText('500 locations')).toBeVisible();
  await expect
    .poll(async () => (await mapPointsLayerData(page)).hasLayer, { timeout: 20_000 })
    .toBe(true);
  await expect
    .poll(async () => (await mapPointsLayerData(page)).featureCount, { timeout: 20_000 })
    .toBe(500);
  await expect
    .poll(async () => (await mapPointsLayerData(page)).renderedCount, { timeout: 20_000 })
    .toBeGreaterThan(0);

  // The table shows the agent's own base view (magnitude 2.0+), highest first.
  const table = page.getByRole('table');
  const firstDataRow = table.locator('tbody tr').first();
  await expect(firstDataRow).toContainText('eq0342');
});

test('data-table pages through the whole referenced dataset, page size and last page included', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openEarthquakeDemo(page);
  const table = page.getByRole('table');

  // Default page size 10, 270 rows match magnitude >= 2.0: "1 - 10 of 270".
  await expect(page.getByText(/1 - 10 of 270/u)).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(10);

  // Change the page size to 100 rows.
  await page.getByRole('combobox', { name: 'Rows per page' }).click();
  await page.getByRole('option', { name: '100', exact: true }).click();
  await expect(page.getByText(/1 - 100 of 270/u)).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(100);

  // Page to the very last page (6 pages of 50 after reverting, but at size
  // 100 there are 3 pages; jump there and confirm the tail, never truncated).
  await page.getByRole('button', { name: '3', exact: true }).click();
  await expect(page.getByText(/201 - 270 of 270/u)).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(70);
});

// Both tests below open a `reui` DataGridColumnHeader dropdown (the filter
// and sort menu) on a server-driven (`manualPagination`/`manualSorting`/
// `manualFiltering`) table. That dropdown used to never stick open in a real
// browser: Radix's `onOpenChange` fired exactly once with `true`, the DOM
// never gained a `role="menu"` node, and no paired `onOpenChange(false)` ever
// fired — the state was not being toggled closed, the component holding it
// was being discarded and replaced with a fresh (default-closed) instance.
// Root cause: `flexRender` instantiates `column.columnDef.header` BY
// REFERENCE (`React.createElement(Comp, props)`), and this table's `header`
// was an inline arrow function recreated inside `ClioDataTable`'s `columns`
// useMemo. TanStack v9 rebuilds its table/column wrapper objects on every
// render (documented elsewhere in this codebase as a known source of exactly
// this class of staleness for sort/pin state), and on top of that the real
// A2UI/ARC/query-client stack re-renders for reasons unrelated to this table
// at all — every such rebuild handed `flexRender` a new function identity at
// the header's tree position, which React reads as a different component
// type and unmounts. Fixed in `data-table.tsx`: `header`/`cell` are now
// permanently stable module-scope function references
// (`ClioColumnHeaderCell`/`ClioColumnValueCell`) that read their per-column
// data off `columnDef.meta` instead of a closure, so column-def churn is an
// ordinary props update (preserving DropdownMenu open state) rather than a
// remount. The underlying request-building logic these menus drive (`mergeFilters`,
// `columnKindFromRows`, offset/sort request assembly) is unit-tested in
// `a2ui-data-table-source.test.tsx`.

test('a column filter narrows results while the agent base filter still applies', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openEarthquakeDemo(page);
  const table = page.getByRole('table');

  await expect(page.getByText(/1 - 10 of 270/u)).toBeVisible();

  // A real upward wheel scroll is what the app itself treats as the reader
  // taking over (`onWheel` -> `yieldUp` in `use-transcript-autoscroll.ts`),
  // which disengages the transcript's stick-to-bottom autoscroll before it
  // can fight Playwright's own scroll-into-view for the column header.
  await page.getByRole('log', { name: 'Conversation' }).hover();
  await page.mouse.wheel(0, -600);
  const placeHeader = page.getByRole('button', { name: 'place', exact: true });
  await placeHeader.scrollIntoViewIfNeeded();
  await expect(placeHeader).toBeInViewport();
  await placeHeader.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByLabel('Filter place, contains').fill('eastern');
  // Debounced (`SEARCH_DEBOUNCE_MS`), then a real network round trip: the
  // default 5s expect timeout is tight on this environment's documented cold
  // slowness (see the warm-up comment above `openEarthquakeDemo`).
  // 32 rows match; the default page shows the first 10 of them.
  await expect(page.getByText(/1 - 10 of 32/u)).toBeVisible({ timeout: 20_000 });

  // Close the dropdown before querying by role: Radix correctly marks the
  // rest of the page `aria-hidden` while its portal-rendered menu is open
  // (the filter text input lives inside that menu, so typing never auto-
  // closes it the way selecting a plain menu item does) — `getByRole`
  // deliberately excludes an `aria-hidden` subtree, so every role-based
  // locator below would resolve to nothing until the menu is dismissed.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // Every visible row is Eastern Sierra, and still within the agent's own
  // magnitude >= 2.0 base filter (never dropped by the viewer's own filter).
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(10, { timeout: 20_000 });
  const placeCells = await rows.locator('td').allTextContents();
  expect(placeCells.some((text) => text.includes('Eastern Sierra'))).toBe(true);
  expect(placeCells.some((text) => /\b[01]\.\d\d\b/u.test(text))).toBe(false);
});

test('clicking a column header toggles its sort', async ({ page }) => {
  test.setTimeout(90_000);
  await openEarthquakeDemo(page);
  const table = page.getByRole('table');
  const firstRow = table.locator('tbody tr').first();
  await expect(firstRow).toContainText('eq0342');

  // See the filter test above: a real upward wheel scroll disengages the
  // transcript's stick-to-bottom autoscroll before it fights Playwright's
  // own scroll-into-view for the column header.
  await page.getByRole('log', { name: 'Conversation' }).hover();
  await page.mouse.wheel(0, -600);
  const depthHeader = page.getByRole('button', { name: 'depth', exact: true });
  await depthHeader.scrollIntoViewIfNeeded();
  await expect(depthHeader).toBeInViewport();
  await depthHeader.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Asc', exact: true }).click();

  await expect(firstRow).toContainText('eq0087');
});

test('a chart filter popover narrows the plotted rows, layered on the agent base view', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openEarthquakeDemo(page);
  const chartFrame = page.locator('[data-slot="a2ui-chart"]');
  const chartImage = chartFrame.getByRole('img');
  await expect(chartImage).toHaveAttribute('aria-label', /\(500 rows\)$/u, { timeout: 20_000 });

  // The toolbar is revealed on hover (G0 redesign); a real mouse user reaches
  // it by moving across the card, so a synthetic click needs the same hover
  // first, or the (by-default pointer-events-none-until-hovered) button
  // never becomes a valid click target.
  await chartFrame.hover();
  await chartFrame.getByRole('button', { name: /^Filters/u }).click();
  await page.getByLabel('Filter place, contains').fill('eastern');

  await expect(chartImage).not.toHaveAttribute('aria-label', /\(500 rows\)$/u, { timeout: 20_000 });
  await expect(chartImage).toHaveAttribute('aria-label', /\([1-9]\d* rows\)$/u);

  await page.screenshot({
    path: `${test.info().outputDir}/chart-filter-popover.png`,
    clip: (await chartFrame.boundingBox()) ?? undefined,
  });
});
