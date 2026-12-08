import type { ClioRepository } from '@clio/core/v3';
import {
  OPEN_BROWSER_PAGE_EVENT,
  OPENING_BROWSER_PAGE_EVENT,
  browserFileFailure,
  browserPageFailure,
  untilBrowserReady,
  type BrowserFileTarget,
  type OpenBrowserPageDetail,
  type OpeningBrowserPageDetail,
} from '@/lib/html-in-browser';

type BrowserOpener = Pick<ClioRepository, 'openBrowserPage' | 'openBrowserFile'>;

function announceOpening(detail: OpeningBrowserPageDetail): void {
  window.dispatchEvent(
    new CustomEvent<OpeningBrowserPageDetail>(OPENING_BROWSER_PAGE_EVENT, { detail }),
  );
}

function revealPage(detail: OpenBrowserPageDetail): void {
  window.dispatchEvent(new CustomEvent<OpenBrowserPageDetail>(OPEN_BROWSER_PAGE_EVENT, { detail }));
}

/**
 * Opens a link in the conversation's shared in-app Browser. The view that will
 * show the page hears that it is opening (`OPENING_BROWSER_PAGE_EVENT`), then
 * gets the page (`OPEN_BROWSER_PAGE_EVENT`) or the reason it failed. `view`
 * names the view over the conversation that shows it (Settings' Browser sheet).
 */
export async function openUrlInSharedBrowser(
  repository: Pick<ClioRepository, 'openBrowserPage'>,
  sessionId: string,
  url: string,
  { view }: { view?: string } = {},
): Promise<void> {
  const shownIn = view ? { view } : {};
  announceOpening({ sessionId, url, status: 'opening', ...shownIn });
  let page: Awaited<ReturnType<typeof repository.openBrowserPage>>;
  try {
    page = await untilBrowserReady(() => repository.openBrowserPage(sessionId, url));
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
  revealPage({ pageId: page.id, sessionId, label: page.title || page.host || url, ...shownIn });
}

/** Opens an HTML file in the shared browser, announced like a link. */
export async function openFileInSharedBrowser(
  repository: Pick<ClioRepository, 'openBrowserFile'>,
  sessionId: string,
  target: BrowserFileTarget,
  label: string,
): Promise<void> {
  const file = { target, label };
  announceOpening({ sessionId, url: label, file, status: 'opening' });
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
    });
    throw error;
  }
  revealPage({ pageId: page.id, sessionId, label: page.title || label });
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
