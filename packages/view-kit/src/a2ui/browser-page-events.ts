/** What the server opens: a workspace file by path, or an artifact's file. */
export type BrowserFileTarget = { path: string } | { artifact_id: string };

/** Ask the workbench to show an open browser page (the Browser surface's tab). */
export const OPEN_BROWSER_PAGE_EVENT = 'clio:open-browser-page';

export interface OpenBrowserPageDetail {
  pageId: string;
  sessionId: string;
  label: string;
  /**
   * The view over the conversation that shows the page (`useLinkBrowserView`,
   * Settings' Browser sheet); the conversation's own view leaves it to that one.
   */
  view?: string;
  /** The agent opens it for the person, as `WorkbenchRequest.byAgent`. */
  byAgent?: boolean;
}

/**
 * A link on its way to the in-app Browser: the server can take a while (it
 * downloads the browser the first time), so the view that will show the page
 * says so, and says so again if the open fails.
 */
export const OPENING_BROWSER_PAGE_EVENT = 'clio:opening-browser-page';

export interface OpeningBrowserPageDetail {
  sessionId: string;
  /** What is opening: the link, or for a file its name. */
  url: string;
  /** Set when a file is opening, so trying again opens the file. */
  file?: { target: BrowserFileTarget; label: string };
  status: 'opening' | 'failed';
  error?: string;
  /** The view that shows the page, as `OpenBrowserPageDetail.view`. */
  view?: string;
  /** As `OpenBrowserPageDetail.byAgent`. */
  byAgent?: boolean;
}
