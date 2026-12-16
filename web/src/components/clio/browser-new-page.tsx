import type { BrowserPage } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { BrowserFrame } from './browser-frame';
import { FrameCommentsUnavailable } from './comments/frame-comments';
import { browserPagesKey, normalizeBrowserAddress } from './use-browser-pages';
import { t } from '@lingui/core/macro';

export interface BrowserNewPageProps {
  sessionId: string;
  canPreviewPort?: boolean;
  onOpened: (page: BrowserPage) => void;
  /**
   * Opens the address instead of this conversation's page call: a new
   * conversation has no session yet, so its page starts the conversation.
   * Resolves once the page is open somewhere the person is taken to.
   */
  open?: (url: string) => Promise<BrowserPage | undefined>;
}

/** The first-use Chromium download answers "preparing"; the open waits it out. */
const PREPARING = 'browser_runtime_preparing';
const PREPARING_RETRY_MS = 5_000;
const PREPARING_LIMIT_MS = 10 * 60_000;

/**
 * A New page tab: the browser frame with nothing open yet and its address
 * field focused. The page opens in the shared browser, and the tab becomes it
 * with the same frame row, so nothing moves.
 */
export function BrowserNewPage({ sessionId, canPreviewPort, onOpened, open }: BrowserNewPageProps) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    // StrictMode runs effects twice in development: mark it mounted again each time.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const openPage = async (target: string | number): Promise<BrowserPage | undefined> => {
    const started = Date.now();
    for (;;) {
      try {
        if (typeof target === 'number') return await repository.publishPreview(sessionId, target);
        return await (open ? open(target) : repository.openBrowserPage(sessionId, target));
      } catch (reason) {
        const text = reason instanceof Error ? reason.message : '';
        if (!text.includes(PREPARING) || Date.now() - started > PREPARING_LIMIT_MS) throw reason;
        if (!mounted.current) return undefined;
        setPreparing(true);
        await new Promise((resolve) => setTimeout(resolve, PREPARING_RETRY_MS));
        if (!mounted.current) return undefined;
      }
    }
  };

  const submit = (address: string | number) => {
    if (pending) return;
    const url = typeof address === 'number' ? address : normalizeBrowserAddress(address);
    if (!url) {
      setError(t`Enter a web address, like example.org`);
      return;
    }
    setPending(typeof url === 'number' ? t`Port ${url}` : url);
    setError(undefined);
    openPage(url)
      .then((page) => {
        if (!page || !mounted.current) return;
        void queryClient.invalidateQueries({
          queryKey: browserPagesKey(settings.endpoint, page.session_id || sessionId),
        });
        onOpened(page);
      })
      .catch((reason: unknown) => {
        if (!mounted.current) return;
        setError(reason instanceof Error ? reason.message : t`The page did not open.`);
      })
      .finally(() => {
        if (!mounted.current) return;
        setPending(undefined);
        setPreparing(false);
      });
  };

  return (
    <BrowserFrame
      autoFocus
      comments={<FrameCommentsUnavailable reason={t`Open a page to comment on it`} />}
      describedBy={error ? 'browser-new-page-error' : undefined}
      editable={!pending}
      facts={pending ? <span>{t`Opening`}</span> : undefined}
      invalid={Boolean(error)}
      label={t`New page`}
      loading={Boolean(pending)}
      loadingLabel={preparing ? t`Downloading the browser` : t`Opening the page`}
      onGo={submit}
      url={pending ?? ''}
    >
      {canPreviewPort ? (
        <form
          aria-label={t`Terminal preview`}
          className="space-y-2 border-b border-border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit(Number(new FormData(event.currentTarget).get('port')));
          }}
        >
          <label
            className="text-menu font-medium"
            htmlFor="browser-preview-port"
          >{t`Terminal port`}</label>
          <div className="flex items-center gap-2">
            <Input
              id="browser-preview-port"
              className="w-24 font-mono"
              name="port"
              type="number"
              inputMode="numeric"
              min={1}
              max={65535}
              required
              disabled={Boolean(pending)}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={Boolean(pending)}
            >{t`Preview port`}</Button>
          </div>
          <p className="text-caption text-muted-foreground">{t`Open an HTTP server started in this terminal. Only this thread can view it.`}</p>
        </form>
      ) : null}
      {error || preparing ? (
        <p
          className={
            error
              ? 'px-4 py-3 text-menu text-destructive'
              : 'px-4 py-3 text-menu text-muted-foreground'
          }
          id={error ? 'browser-new-page-error' : undefined}
          role={error ? 'alert' : 'status'}
        >
          {error ??
            t`Downloading the browser for this computer (first use only). The page opens when it is ready.`}
        </p>
      ) : null}
    </BrowserFrame>
  );
}
