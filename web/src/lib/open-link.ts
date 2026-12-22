import { brand } from '@brand';
import type { ClioRepository } from '@clio/core/v3';
import { isA2uiLoopbackLink } from '@clio/core/v3';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { browserPageFailure, untilBrowserReady } from '@/lib/html-in-browser';
import { openUrlInSharedBrowser } from '@/lib/shared-browser-open';
import { openExternalUrl, openExternalUrlOrToast, prepareExternalUrl } from '@/tauri/external-url';
import { ph, t } from '@lingui/core/macro';

/*
 * The one way a person-facing link opens. CLIO's Browser is a page served by
 * CLIO's computer for a conversation, the same in Web and in Desktop, so the
 * view that shows a conversation registers it here; a link anywhere in the app
 * (a message, Settings, a sign-in, an A2UI button) opens there.
 *
 * - A plain click opens the page in the conversation's Browser and shows it.
 * - Shift, Ctrl or Cmd (or the middle button) asks for a new tab: where the
 *   view keeps its pages as tabs (a workspace's workbench), the page opens in
 *   a new Browser tab behind the shown one; where it doesn't (a plugin page's
 *   Browser sheet), the person's own browser opens it.
 * - With no conversation on screen there is no Browser to open, so the
 *   person's browser opens the link, and a note says so.
 * - A page on CLIO's computer (`isA2uiLoopbackLink`) only opens in CLIO's
 *   Browser: the person's browser may run elsewhere and could not reach it.
 */

type BrowserOpener = Pick<ClioRepository, 'openBrowserPage'> &
  Partial<Pick<ClioRepository, 'browserPages'>>;

interface ConversationEntry {
  id: symbol;
  repository: BrowserOpener;
  sessionId: string;
  tabs: boolean;
  localAgent: boolean;
}

/** Where links open now: a conversation's Browser, and the view that shows its pages. */
export interface LinkBrowserHost {
  repository: BrowserOpener;
  sessionId: string;
  /** The view keeps pages as tabs, so a new-tab click opens one behind the shown page. */
  tabs: boolean;
  /** True when the agent service runs directly on this computer (no remote SSH tunnel). */
  localAgent: boolean;
  /**
   * The view over the conversation that shows the page (Settings' Browser sheet);
   * absent when the conversation's own view shows it.
   */
  view?: string;
}

/** Where `openLink` sent a link. */
export type LinkDestination = 'browser' | 'browser-tab' | 'outside' | 'unavailable';

let conversations: ConversationEntry[] = [];
let views: { id: symbol; view: string }[] = [];
let current: LinkBrowserHost | undefined;
const listeners = new Set<() => void>();

function resolve(): LinkBrowserHost | undefined {
  const conversation = conversations.at(-1);
  if (!conversation) return undefined;
  const view = views.at(-1)?.view;
  return {
    repository: conversation.repository,
    sessionId: conversation.sessionId,
    tabs: conversation.tabs,
    localAgent: conversation.localAgent,
    ...(view && { view }),
  };
}

function changed() {
  current = resolve();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The Browser a link opens in now, if a conversation is on screen. */
export function activeLinkBrowserHost(): LinkBrowserHost | undefined {
  return current;
}

/**
 * Registers the conversation whose Browser this view shows, while it is on
 * screen. The newest registration wins; when it leaves, the one before it
 * (a page behind a window, say) takes over again.
 */
export function useLinkBrowserHost(
  repository: BrowserOpener,
  sessionId: string | undefined,
  { tabs, localAgent = false }: { tabs: boolean; localAgent?: boolean },
): void {
  useEffect(() => {
    if (!sessionId) return;
    const id = Symbol('link-browser-host');
    conversations = [...conversations, { id, repository, sessionId, tabs, localAgent }];
    changed();
    return () => {
      conversations = conversations.filter((entry) => entry.id !== id);
      changed();
    };
  }, [localAgent, repository, sessionId, tabs]);
}

/**
 * For a window over the app (Settings): pages its links open show in the
 * window's own Browser view, named `view`, rather than in the conversation
 * behind it. Returns the conversation that view shows, if there is one.
 */
export function useLinkBrowserView(view: string): LinkBrowserHost | undefined {
  const [id] = useState(() => Symbol('link-browser-view'));
  useEffect(() => {
    views = [...views, { id, view }];
    changed();
    return () => {
      views = views.filter((entry) => entry.id !== id);
      changed();
    };
  }, [id, view]);
  return useSyncExternalStore(subscribe, activeLinkBrowserHost, activeLinkBrowserHost);
}

function isWebLink(url: string): boolean {
  return /^https?:\/\//iu.test(url);
}

function reportOpenError(error: unknown, onOpenError?: (error: unknown) => void) {
  if (onOpenError) onOpenError(error);
  else toast.error(error instanceof Error ? error.message : t`Could not open the link.`);
}

/** Tells the person a link went to their own browser because no conversation can show it. */
function noteOpenedOutside() {
  toast(t`Opened in your browser`, {
    description: t`${ph({ name: brand.name })}'s Browser shows pages beside a conversation. Open a conversation to keep pages in ${ph({ name: brand.name })}.`,
  });
}

/**
 * A new Browser tab behind the shown one: the workbench gives every page the
 * conversation opens a tab (`useBrowserPageTabs`), so only a failure needs saying.
 */
function openBehind(host: LinkBrowserHost, url: string) {
  untilBrowserReady(() => host.repository.openBrowserPage(host.sessionId, url)).catch(
    (error: unknown) => {
      toast.error(t`Couldn't open the page in a new Browser tab`, {
        description: browserPageFailure(error instanceof Error ? error.message : ''),
        ...(!isA2uiLoopbackLink(url) && {
          action: { label: t`Open in your browser`, onClick: () => openExternalUrlOrToast(url) },
        }),
      });
    },
  );
}

export interface OpenLinkOptions {
  /** The person asked for a new tab (Shift, Ctrl or Cmd, or the middle button). */
  newTab?: boolean;
  /** Open explicitly in the person's own system browser (e.g. Shift-click on sign-in). */
  external?: boolean;
  /** Override whether the agent runs directly on this computer for loopback external opens. */
  localAgent?: boolean;
  /** Reports a failed open outside CLIO; defaults to a toast. */
  onOpenError?: (error: unknown) => void;
  /**
   * Called once the link was handed off: at once for CLIO's Browser (that view shows any
   * failure), after the person's browser accepted it otherwise. Never called with `onOpenError`.
   */
  onOpened?: () => void;
}

/** Plain-language hover hint for ordinary links (plain click = CLIO Browser, Shift-click = own browser). */
export function linkBrowserTooltip(): string {
  return t`Shift-click to open in your own browser.`;
}

/** Plain-language hover hint shared by Connect and sign-in controls. */
export function signInBrowserTooltip(): string {
  return t`Shift-click to open in your own browser, with your saved passwords.`;
}

let pendingShiftExternal = false;

/**
 * Forward a Shift-click through a parameterless action callback (such as A2UI's
 * `Button` -> `openUrl`) so sign-in buttons open in the person's own browser.
 */
export function withShiftExternalLink<T>(external: boolean, run: () => T): T {
  const previous = pendingShiftExternal;
  pendingShiftExternal = external;
  try {
    return run();
  } finally {
    pendingShiftExternal = previous;
  }
}

/** Consume the active Shift-click external-browser flag, if any. */
export function consumeShiftExternalLink(): boolean {
  const value = pendingShiftExternal;
  pendingShiftExternal = false;
  return value;
}

/**
 * Opens a person-facing link where the person expects it (see the top of this
 * file). Call it while handling the person's click: opening outside in Web
 * needs the click's permission to open a tab. Returns where the link went;
 * `unavailable` is a page on CLIO's computer with no conversation to show it.
 */
export function openLink(url: string, options: OpenLinkOptions = {}): LinkDestination {
  const host = activeLinkBrowserHost();
  const loopback = isA2uiLoopbackLink(url);
  const canOpenLoopbackOutside = Boolean(options.localAgent ?? host?.localAgent);
  const openOutside = () =>
    openExternalUrl(url).then(options.onOpened, (error: unknown) =>
      reportOpenError(error, options.onOpenError),
    );
  if (options.external && (!loopback || canOpenLoopbackOutside)) {
    void openOutside();
    return 'outside';
  }
  if (host && (loopback || isWebLink(url))) {
    if (options.newTab && host.tabs) {
      openBehind(host, url);
      options.onOpened?.();
      return 'browser-tab';
    }
    if (!options.newTab || loopback) {
      // The view the page is opening in shows its progress, a failure and Try again.
      openUrlInSharedBrowser(host.repository, host.sessionId, url, { view: host.view }).catch(
        () => {},
      );
      options.onOpened?.();
      return 'browser';
    }
  }
  if (loopback) {
    reportOpenError(
      new Error(
        t`This page is on ${ph({ name: brand.name })}'s computer. Open it from a conversation.`,
      ),
      options.onOpenError,
    );
    return 'unavailable';
  }
  void openOutside();
  if (!host && !options.newTab && !options.external && isWebLink(url)) noteOpenedOutside();
  return 'outside';
}

/** A link to open once an awaited request returns it (a sign-in page). */
export interface PreparedLink {
  open: (url: string) => Promise<void>;
  cancel: () => void;
}

/**
 * `openLink` for a page whose address arrives after an await. Call it during
 * the person's click: with no conversation on screen in Web (or when `external`
 * is true, such as Shift-clicking a sign-in button) it reserves the tab the
 * page will open in, which a browser only allows during the click. Opening in
 * CLIO's Browser resolves at once; that view shows any failure.
 */
export function prepareLink(options?: { external?: boolean }): PreparedLink {
  const forceExternal = Boolean(options?.external);
  if (!forceExternal && activeLinkBrowserHost()) {
    let settled = false;
    return {
      open: async (url) => {
        if (settled) return;
        settled = true;
        openLink(url);
      },
      cancel: () => {
        settled = true;
      },
    };
  }
  const page = prepareExternalUrl();
  return {
    open: async (url) => {
      await page.open(url);
      if (!forceExternal && isWebLink(url)) noteOpenedOutside();
    },
    cancel: page.cancel,
  };
}
