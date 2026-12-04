import { brand } from '@brand';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { activeA2uiBrowserLinkRuntime } from '@/lib/a2ui/browser-link-runtime';
import {
  OPEN_BROWSER_PAGE_EVENT,
  OPENING_BROWSER_PAGE_EVENT,
  type OpenBrowserPageDetail,
  type OpeningBrowserPageDetail,
} from '@/lib/html-in-browser';
import { StateView } from './primitives/state-view';
import { ph, t } from '@lingui/core/macro';

const BrowserSurface = lazy(() =>
  import('./browser-surface').then((module) => ({ default: module.BrowserSurface })),
);

/** How long an open runs before the sheet explains the wait (the first one downloads the browser). */
const SLOW_OPEN_MS = 2500;

function OpeningState({ opening }: { opening: OpeningBrowserPageDetail }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (opening.status !== 'opening') return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [opening]);
  if (opening.status === 'failed')
    return (
      <StateView
        action={{
          label: t`Try again`,
          onClick: () =>
            void activeA2uiBrowserLinkRuntime()
              ?.openLink(opening.url)
              .catch(() => {}),
        }}
        detail={opening.error}
        kind="error"
        size="page"
        title={t`Couldn't open the page`}
        wrapDetail
      />
    );
  return (
    <StateView
      detail={
        slow
          ? t`The first page takes longer: ${ph({ name: brand.name })} is getting its browser ready. This can take a minute.`
          : undefined
      }
      kind="loading"
      size="page"
      title={t`Opening the page`}
      wrapDetail
    />
  );
}

/**
 * A plugin page has no workbench, so a page its view opens in the shared
 * in-app Browser (a sign-in page on CLIO's computer, for example) shows here,
 * beside the page, for the page's own context conversation. The sheet opens as
 * soon as the open starts, and sits above the page's own dialogs, since a
 * dialog's button (Open the sign-in page) is what usually opens it.
 */
export function PluginPageBrowser({ sessionId }: { sessionId: string | undefined }) {
  const [page, setPage] = useState<OpenBrowserPageDetail>();
  const [opening, setOpening] = useState<OpeningBrowserPageDetail>();
  // Closing the sheet while a page is on its way drops that page when it arrives.
  const dismissed = useRef(false);
  useEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<OpenBrowserPageDetail>).detail;
      if (!sessionId || detail.sessionId !== sessionId) return;
      setOpening(undefined);
      if (dismissed.current) {
        dismissed.current = false;
        return;
      }
      setPage(detail);
    };
    const pending = (event: Event) => {
      const detail = (event as CustomEvent<OpeningBrowserPageDetail>).detail;
      if (!sessionId || detail.sessionId !== sessionId) return;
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
      setOpening(detail);
    };
    window.addEventListener(OPEN_BROWSER_PAGE_EVENT, show);
    window.addEventListener(OPENING_BROWSER_PAGE_EVENT, pending);
    return () => {
      window.removeEventListener(OPEN_BROWSER_PAGE_EVENT, show);
      window.removeEventListener(OPENING_BROWSER_PAGE_EVENT, pending);
    };
  }, [sessionId]);
  const close = () => {
    if (opening?.status === 'opening') dismissed.current = true;
    setOpening(undefined);
    setPage(undefined);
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
            <OpeningState opening={opening} />
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
