import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { DismissToastsOnOpen } from '@clio/view-kit/react/dismiss-toasts';
import {
  OPEN_BROWSER_PAGE_EVENT,
  OPENING_BROWSER_PAGE_EVENT,
  type OpenBrowserPageDetail,
  type OpeningBrowserPageDetail,
} from '@clio/view-kit/a2ui/browser-page-events';
import { useLinkBrowserView } from '@/lib/open-link';
import { BrowserOpeningState } from './browser-opening-state';
import {
  dialogsOwnPageOpens,
  pageArrivalHeldForDialog,
  returnDialogs,
  useBrowserSheetOpen,
} from '@clio/view-kit/a2ui/dialog-aside-store';
import { StateView } from '@clio/view-kit/react/state-view';
import { t } from '@lingui/core/macro';

const BrowserSurface = lazy(() =>
  import('./browser-surface').then((module) => ({ default: module.BrowserSurface })),
);

/**
 * A plugin page has no workbench, so a page its view opens in the shared
 * in-app Browser (a sign-in page on CLIO's computer, for example) shows here,
 * beside the page, for the page's own context conversation. The sheet opens as
 * soon as the open starts. A dialog's button (Open the sign-in page) usually
 * opens it, so that dialog steps aside while the sheet is open and comes back,
 * still open, when the sheet closes. A window over the app (Settings) shows
 * the pages its own links open the same way, as `view` (`useLinkBrowserView`).
 */
export function PluginPageBrowser({
  sessionId,
  view,
}: {
  sessionId: string | undefined;
  view?: string;
}) {
  const [page, setPage] = useState<OpenBrowserPageDetail>();
  const [opening, setOpening] = useState<OpeningBrowserPageDetail>();
  useBrowserSheetOpen(Boolean(page ?? opening));
  // Closing the sheet while a page is on its way drops that page when it arrives.
  const dismissed = useRef(false);
  useEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<OpenBrowserPageDetail>).detail;
      if (!sessionId || detail.sessionId !== sessionId || detail.view !== view) return;
      setOpening(undefined);
      // Dismissed while opening, or the person went back to its dialog.
      if (dismissed.current || pageArrivalHeldForDialog()) {
        dismissed.current = false;
        return;
      }
      setPage(detail);
    };
    const pending = (event: Event) => {
      const detail = (event as CustomEvent<OpeningBrowserPageDetail>).detail;
      if (!sessionId || detail.sessionId !== sessionId || detail.view !== view) return;
      if (detail.status === 'opening') {
        dismissed.current = false;
        setPage(undefined);
        setOpening(detail);
        return;
      }
      if (dismissed.current) {
        dismissed.current = false;
        return;
      }
      // A dialog's page that failed: the dialog comes back and says why.
      if (dialogsOwnPageOpens()) {
        setOpening(undefined);
        return;
      }
      setOpening(detail);
    };
    window.addEventListener(OPEN_BROWSER_PAGE_EVENT, show);
    window.addEventListener(OPENING_BROWSER_PAGE_EVENT, pending);
    return () => {
      window.removeEventListener(OPEN_BROWSER_PAGE_EVENT, show);
      window.removeEventListener(OPENING_BROWSER_PAGE_EVENT, pending);
    };
  }, [sessionId, view]);
  const close = () => {
    if (opening?.status === 'opening') dismissed.current = true;
    setOpening(undefined);
    setPage(undefined);
    returnDialogs();
  };
  return (
    <Sheet open={Boolean(page ?? opening)} onOpenChange={(open) => (open ? undefined : close())}>
      <SheetContent
        aria-describedby={undefined}
        className="w-full gap-0 p-0 pt-10 data-[side=right]:sm:max-w-[min(960px,90vw)]"
        data-surface="plugin-page-browser"
        side="right"
      >
        <SheetTitle className="sr-only">{page?.label ?? opening?.url ?? ''}</SheetTitle>
        <DismissToastsOnOpen />
        {page ? (
          <div className="min-h-0 flex-1">
            <Suspense
              fallback={<StateView kind="loading" size="viewer" title={t`Opening the page`} />}
            >
              <BrowserSurface
                key={page.pageId}
                label={page.label}
                pageId={page.pageId}
                sessionId={page.sessionId}
              />
            </Suspense>
          </div>
        ) : opening ? (
          <div className="grid min-h-0 flex-1 place-items-center p-6">
            <BrowserOpeningState opening={opening} />
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/**
 * The Browser for a window over the app (Settings): a page one of its links
 * opens shows in this sheet over the window, in the conversation behind it,
 * so the window and what the person was doing there stay open.
 */
export function WindowLinkBrowser({ view }: { view: string }) {
  const host = useLinkBrowserView(view);
  return <PluginPageBrowser sessionId={host?.sessionId} view={view} />;
}
