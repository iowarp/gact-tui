import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { browserLiveStateSchema } from './browser-repository.js';
import { ClioRepository } from './repository.js';
import type { ClioTransport } from './transport.js';

/**
 * The page list the REAL clio-agent route sends (`GET /v1/sessions/{sid}/browser/pages`),
 * written by clio-agent's `tests/test_gact/test_browser_page_presentation.py`, which fails
 * when the server's list stops matching this file. Regenerate it from the clio-agent tree
 * with `CLIO_BROWSER_PAGES_FIXTURE_REGEN=1`; do not hand-edit.
 */
const listed = JSON.parse(
  readFileSync(new URL('./fixtures/server-browser-pages.json', import.meta.url), 'utf8'),
) as { pages: Record<string, unknown>[] };

/** A transport that answers every request with `payload`, decoded as the repository asks. */
function answering(payload: unknown): ClioTransport {
  return {
    request: async ({ decode }: { decode: (value: unknown) => unknown }) => decode(payload),
  } as unknown as ClioTransport;
}

describe("a browser page's presentation on the wire", () => {
  it('reads each listed page as a website or as content', async () => {
    const pages = await new ClioRepository(answering(listed)).browserPages('sess_presentation');
    expect(pages.map((page) => [page.id, page.presentation])).toEqual([
      ['p1', 'browser'],
      ['p2', 'app'],
      ['p3', 'app'],
    ]);
    // The label an app page is drawn under, and the address Show the address reveals.
    expect(pages[1]).toMatchObject({
      label: 'Decay rates',
      url: 'http://127.0.0.1:22001/?access_token=t0k3n',
    });
  });

  it("carries the presentation in the live view's state too", () => {
    const state = browserLiveStateSchema.parse({ ...listed.pages[1], type: 'state' });
    expect(state.presentation).toBe('app');
  });

  it('draws the full frame row for a server that sends none, or one it does not know', async () => {
    const [older] = listed.pages.map(({ presentation: _dropped, ...page }) => page);
    const pages = await new ClioRepository(
      answering({ pages: [older, { ...listed.pages[1], presentation: 'kiosk' }] }),
    ).browserPages('sess_presentation');
    expect(pages.map((page) => page.presentation)).toEqual(['browser', 'browser']);
  });

  it('reads the page back after the person asks for its address', async () => {
    const shown = { page: { ...listed.pages[1], presentation: 'browser' } };
    const page = await new ClioRepository(answering(shown)).showBrowserAddress('s', 'p2');
    expect(page.presentation).toBe('browser');
  });
});
