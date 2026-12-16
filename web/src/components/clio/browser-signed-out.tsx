import { brand } from '@brand';
import { Trans } from '@lingui/react/macro';
import { useQueryClient } from '@tanstack/react-query';
import { LogIn } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { CONNECTION_LOST_PROBE_POLL_MS } from '@/lib/runtime-limits';
import {
  browserSignedOutEndpoint,
  reportBrowserSignedIn,
  subscribeBrowserSignIn,
} from '@/lib/transport/browser-sign-in';

/**
 * The page's agent stopped admitting this browser (its `clio web` sign-in ended
 * with a server restart). One calm state covers the app, which keeps its place
 * underneath; once a fresh `clio web` signs this browser in again, the probe sees
 * it and the app refreshes its reads.
 */
export function BrowserSignedOut() {
  const endpoint = useSyncExternalStore(
    subscribeBrowserSignIn,
    browserSignedOutEndpoint,
    () => undefined,
  );
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!endpoint) return;
    let stopped = false;
    let inFlight = false;
    const probe = async () => {
      if (stopped || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const response = await fetch(new URL('v1/health', `${endpoint.replace(/\/+$/, '')}/`), {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (!stopped && response.status !== 401) {
          reportBrowserSignedIn();
          void queryClient.invalidateQueries();
        }
      } catch {
        // The server is down or restarting; the next probe asks again.
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => void probe(), CONNECTION_LOST_PROBE_POLL_MS);
    const onReturn = () => void probe();
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [endpoint, queryClient]);

  if (!endpoint) return null;
  const product = brand.name;
  return (
    <div
      aria-labelledby="browser-signed-out-title"
      aria-modal="true"
      className="fixed inset-0 z-[1000] flex bg-background"
      data-testid="browser-signed-out"
      role="dialog"
    >
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LogIn aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle id="browser-signed-out-title">
            <Trans>Signed out of {product}</Trans>
          </EmptyTitle>
          <EmptyDescription>
            <Trans>
              Run <code className="font-mono text-foreground">clio web</code> again to open it in
              this browser.
            </Trans>
          </EmptyDescription>
          <p className="text-xs text-muted-foreground">
            <Trans>This page comes back by itself once you do.</Trans>
          </p>
        </EmptyHeader>
      </Empty>
    </div>
  );
}
