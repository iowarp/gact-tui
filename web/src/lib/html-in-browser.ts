import type { Artifact } from '@clio/core/v3';
import { textFileFormat } from '@/lib/file-presentation';
import { t } from '@lingui/core/macro';

/**
 * HTML files open in the shared browser (the Browser surface) by their path, as `file://`
 * pages: their scripts, CDN libraries and WebGL run in a real Chromium with nothing
 * rewritten, and the agent sees the same page. The server allows a `file:` page only inside
 * what the conversation may read. A viewer that would have previewed the file shows its
 * source, with the control that opens it in the browser.
 */

/** Recognize HTML by its registered type or ordinary file extension. */
export function isHtmlFile(name: string, mediaType = ''): boolean {
  return textFileFormat(name, mediaType) === 'html';
}

/** What the server opens: a workspace file by path, or an artifact's file. */
export type BrowserFileTarget = { path: string } | { artifact_id: string };

/**
 * One plain sentence for a failed open: the server's typed reasons
 * (`browser_file_outside_roots: …`) are worded, and any other reason loses its token.
 */
export function browserFileFailure(message: string, label: string): string {
  const reason = serverReason(message);
  const [, code = '', rest = reason] = /^([a-z][a-z0-9_]*):\s*(.*)$/su.exec(reason) ?? [];
  if (code === 'browser_file_outside_roots')
    return t`${label} is outside the folders this conversation may read, so the browser can't open it.`;
  if (code === 'browser_file_missing') return t`${label} is no longer on disk.`;
  if (code === 'browser_file_artifact_unknown') return t`No file is recorded for ${label}.`;
  const sentence = rest.trim() || t`Could not open the file in the browser.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/** One plain sentence for a failed page open, without the server's reason token. */
export function browserPageFailure(message: string): string | undefined {
  const reason = serverReason(message);
  const [, , rest = reason] = /^([a-z][a-z0-9_]*):\s*(.*)$/su.exec(reason) ?? [];
  const sentence = rest.trim();
  return sentence ? sentence.charAt(0).toUpperCase() + sentence.slice(1) : undefined;
}

/**
 * The server's own words for a failure, or nothing: the transport's stand-in
 * for a response that gave no reason only repeats the status, in English.
 */
function serverReason(message: string): string {
  return /^Request failed with \d{3}\b/u.test(message) ? '' : message;
}

/** The first-use browser download answers this while it runs; opens wait it out. */
const BROWSER_PREPARING = 'browser_runtime_preparing';
const PREPARING_RETRY_MS = 5_000;
const PREPARING_LIMIT_MS = 10 * 60_000;

/** Runs an open, asking again while the browser is still being downloaded. */
export async function untilBrowserReady<T>(open: () => Promise<T>): Promise<T> {
  const started = Date.now();
  for (;;) {
    try {
      return await open();
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : '';
      if (!text.includes(BROWSER_PREPARING) || Date.now() - started > PREPARING_LIMIT_MS)
        throw reason;
      await new Promise((resolve) => setTimeout(resolve, PREPARING_RETRY_MS));
    }
  }
}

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

/**
 * Route state: a page the person opened from a new conversation's Browser list,
 * shown as a tab once the conversation it started opens.
 */
export interface DraftBrowserPageState extends OpenBrowserPageDetail {
  scope: string;
}

/** The browser target of a workbench open request for an HTML file, if it is one. */
export function htmlBrowserTarget(
  request:
    | { kind: 'workspace-file'; path: string }
    | { kind: 'artifact'; artifact: Pick<Artifact, 'id' | 'name' | 'media_type'> }
    | { kind: string },
): BrowserFileTarget | undefined {
  if (request.kind === 'workspace-file' && 'path' in request && isHtmlFile(request.path))
    return { path: request.path };
  if (request.kind === 'artifact' && 'artifact' in request) {
    const { artifact } = request;
    if (isHtmlFile(artifact.name, artifact.media_type)) return { artifact_id: artifact.id };
  }
  return undefined;
}

/** Ask the conversation to open an HTML file in its shared browser (from the workbench). */
export const OPEN_FILE_IN_BROWSER_EVENT = 'clio:open-file-in-browser';

export interface OpenFileInBrowserDetail {
  target: BrowserFileTarget;
  sessionId: string;
  label: string;
  /** As `OpenBrowserPageDetail.byAgent`. */
  byAgent?: boolean;
}
