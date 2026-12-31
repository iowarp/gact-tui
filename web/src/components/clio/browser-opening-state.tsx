import { brand } from '@brand';
import { isA2uiLoopbackLink } from '@clio/core/v3';
import { useEffect, useState } from 'react';
import { useRepository } from '@/hooks/use-repository';
import type { OpeningBrowserPageDetail } from '@clio/view-kit/a2ui/browser-page-events';
import { retrySharedBrowserOpen } from '@/lib/shared-browser-open';
import { openExternalUrlOrToast } from '@/tauri/external-url';
import { StateView } from '@clio/view-kit/react/state-view';
import { ph, t } from '@lingui/core/macro';

/** How long an open runs before the wait is explained (the first one downloads the browser). */
const SLOW_OPEN_MS = 2500;

/**
 * A page on its way to the shared in-app Browser, wherever it will show: a
 * plugin page's browser sheet or the workbench's tab for it. It explains a
 * slow first open, and a failed one keeps its reason, a way to try again and,
 * for a web link, a way to open it in the person's own browser.
 */
export function BrowserOpeningState({ opening }: { opening: OpeningBrowserPageDetail }) {
  const repository = useRepository();
  // The open that has run long, so trying again starts without the slow note.
  const [slowOpen, setSlowOpen] = useState<OpeningBrowserPageDetail>();
  useEffect(() => {
    if (opening.status !== 'opening') return;
    const timer = window.setTimeout(() => setSlowOpen(opening), SLOW_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [opening]);
  if (opening.status === 'failed')
    return (
      <StateView
        action={{ label: t`Try again`, onClick: () => retrySharedBrowserOpen(repository, opening) }}
        // A link the in-app Browser could not open (a refused site, no browser on
        // CLIO's computer) still reaches the person; a file or a page on CLIO's
        // computer only opens there.
        secondaryAction={
          opening.file || isA2uiLoopbackLink(opening.url)
            ? undefined
            : { label: t`Open in your browser`, onClick: () => openExternalUrlOrToast(opening.url) }
        }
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
        slowOpen === opening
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
