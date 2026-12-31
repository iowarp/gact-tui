import type { ClioRepository } from '@clio/core/v3';
import { browserFileFailure, browserPageFailure, untilBrowserReady } from '@/lib/html-in-browser';
import {
  OPEN_BROWSER_PAGE_EVENT,
  OPENING_BROWSER_PAGE_EVENT,
  type BrowserFileTarget,
  type OpenBrowserPageDetail,
  type OpeningBrowserPageDetail,
} from '@clio/view-kit/a2ui/browser-page-events';

type BrowserOpener = Pick<ClioRepository, 'openBrowserPage' | 'openBrowserFile'> &
  Partial<Pick<ClioRepository, 'browserPages'>>;

type BrowserUrlOpener = Pick<ClioRepository, 'openBrowserPage'> &
  Partial<Pick<ClioRepository, 'browserPages'>>;

/** Original requested URL for each open page, so redirected sign-in pages still match. */
const requestedUrlByPage = new Map<string, string>();
/** In-flight opens keyed by session, normalized URL, and view to prevent double-open races. */
const inFlightUrlOpens = new Map<string, Promise<void>>();

function pageKey(sessionId: string, pageId: string): string {
  return `${sessionId}\n${pageId}`;
}

function normalizeComparableUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    const pathname =
      parsed.pathname.length > 1 && parsed.pathname.endsWith('/')
        ? parsed.pathname.slice(0, -1)
        : parsed.pathname;
    return `${parsed.origin.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return raw.trim();
  }
}

function pageMatchesRequestedUrl(
  sessionId: string,
  page: { id: string; url?: string; launch_url?: string; closed?: boolean },
  targetNorm: string,
  targetOrigin: string | null,
): boolean {
  if (page.closed) return false;
  if (requestedUrlByPage.get(pageKey(sessionId, page.id)) === targetNorm) return true;
  if (page.launch_url && normalizeComparableUrl(page.launch_url) === targetNorm) return true;
  if (!page.url) return false;
  if (normalizeComparableUrl(page.url) === targetNorm) return true;
  if (!targetOrigin) return false;
  try {
    const current = new URL(page.url);
    if (current.origin.toLowerCase() !== targetOrigin) return false;
    for (const param of ['return_to', 'redirect_uri', 'continue', 'next']) {
      const value = current.searchParams.get(param);
      if (value && normalizeComparableUrl(value) === targetNorm) return true;
    }
  } catch {
    // Ignore non-parseable page URLs.
  }
  return false;
}

function announceOpening(detail: OpeningBrowserPageDetail): void {
  window.dispatchEvent(
    new CustomEvent<OpeningBrowserPageDetail>(OPENING_BROWSER_PAGE_EVENT, { detail }),
  );
}

export function revealBrowserPage(detail: OpenBrowserPageDetail): void {
  window.dispatchEvent(new CustomEvent<OpenBrowserPageDetail>(OPEN_BROWSER_PAGE_EVENT, { detail }));
}

/**
 * Opens a link in the conversation's shared in-app Browser, reusing an already-open
 * tab for the same URL (including sign-in pages that redirected after opening) instead
 * of spawning duplicate tabs. The view that will show the page hears that it is opening
 * (`OPENING_BROWSER_PAGE_EVENT`), then gets the page (`OPEN_BROWSER_PAGE_EVENT`) or the
 * reason it failed. `view` names the view over the conversation that shows it (Settings'
 * Browser sheet).
 */
export async function openUrlInSharedBrowser(
  repository: BrowserUrlOpener,
  sessionId: string,
  url: string,
  {
    view,
    label,
    presentation,
  }: {
    view?: string;
    label?: string;
    presentation?: 'browser' | 'app';
  } = {},
): Promise<void> {
  const targetNorm = normalizeComparableUrl(url);
  const flightKey = `${sessionId}\n${view ?? ''}\n${targetNorm}`;
  const existingFlight = inFlightUrlOpens.get(flightKey);
  if (existingFlight) return existingFlight;

  const run = (async () => {
    const shownIn = view ? { view } : {};
    let targetOrigin: string | null = null;
    try {
      targetOrigin = new URL(url).origin.toLowerCase();
    } catch {
      targetOrigin = null;
    }

    if (repository.browserPages) {
      try {
        const pages = await repository.browserPages(sessionId);
        const reusable = pages.find((candidate) =>
          pageMatchesRequestedUrl(sessionId, candidate, targetNorm, targetOrigin),
        );
        if (reusable) {
          requestedUrlByPage.set(pageKey(sessionId, reusable.id), targetNorm);
          revealBrowserPage({
            pageId: reusable.id,
            sessionId,
            label: reusable.label || reusable.title || label || reusable.host || url,
            ...shownIn,
          });
          return;
        }
      } catch {
        // Fall through to opening a fresh page if listing pages is unavailable.
      }
    }

    announceOpening({ sessionId, url, status: 'opening', ...shownIn });
    let page: Awaited<ReturnType<typeof repository.openBrowserPage>>;
    try {
      page = await untilBrowserReady(() =>
        repository.openBrowserPage(sessionId, url, undefined, { label, presentation }),
      );
    } catch (error) {
      announceOpening({
        sessionId,
        url,
        status: 'failed',
        error: browserPageFailure(error instanceof Error ? error.message : ''),
        ...shownIn,
      });
      throw error;
    }
    requestedUrlByPage.set(pageKey(sessionId, page.id), targetNorm);
    revealBrowserPage({
      pageId: page.id,
      sessionId,
      label: page.label || page.title || label || page.host || url,
      ...shownIn,
    });
  })();

  inFlightUrlOpens.set(flightKey, run);
  try {
    await run;
  } finally {
    if (inFlightUrlOpens.get(flightKey) === run) {
      inFlightUrlOpens.delete(flightKey);
    }
  }
}

/** Opens an HTML file in the shared browser, announced like a link. */
export async function openFileInSharedBrowser(
  repository: Pick<ClioRepository, 'openBrowserFile'>,
  sessionId: string,
  target: BrowserFileTarget,
  label: string,
  { byAgent }: { byAgent?: boolean } = {},
): Promise<void> {
  const file = { target, label };
  announceOpening({ sessionId, url: label, file, status: 'opening', byAgent });
  let page: Awaited<ReturnType<typeof repository.openBrowserFile>>;
  try {
    page = await untilBrowserReady(() => repository.openBrowserFile(sessionId, target));
  } catch (error) {
    announceOpening({
      sessionId,
      url: label,
      file,
      status: 'failed',
      error: browserFileFailure(error instanceof Error ? error.message : '', label),
      byAgent,
    });
    throw error;
  }
  revealBrowserPage({ pageId: page.id, sessionId, label: page.title || label, byAgent });
}

/** Tries a failed open again, as it was first asked for. */
export function retrySharedBrowserOpen(
  repository: BrowserOpener,
  opening: OpeningBrowserPageDetail,
): void {
  const retried = opening.file
    ? openFileInSharedBrowser(
        repository,
        opening.sessionId,
        opening.file.target,
        opening.file.label,
      )
    : openUrlInSharedBrowser(repository, opening.sessionId, opening.url, { view: opening.view });
  // The failure is shown where the open was announced.
  retried.catch(() => {});
}
