import type { ClioRepository } from '@clio/core/v3';
import { useEffect } from 'react';
import { openUrlInSharedBrowser } from '@/lib/shared-browser-open';

/**
 * What the `openUrl` catalog function needs to open a loopback link
 * (`isA2uiLoopbackLink`) in the conversation's shared in-app Browser. A2UI
 * catalog functions run outside React, so the one view on screen that shows
 * A2UI surfaces (a workspace conversation, or a plugin page and its context)
 * registers the conversation here, as `kernel-runtime.ts` does for
 * `openArtifact`. Opening reveals the page through `OPEN_BROWSER_PAGE_EVENT`.
 */
export interface A2uiBrowserLinkRuntime {
  sessionId: string;
  openLink: (url: string) => Promise<void>;
}

let activeRuntime: A2uiBrowserLinkRuntime | undefined;

export function activeA2uiBrowserLinkRuntime(): A2uiBrowserLinkRuntime | undefined {
  return activeRuntime;
}

export function useA2uiBrowserLinkRuntime(
  repository: Pick<ClioRepository, 'openBrowserPage'>,
  sessionId: string | undefined,
): void {
  useEffect(() => {
    if (!sessionId) return;
    const runtime: A2uiBrowserLinkRuntime = {
      sessionId,
      openLink: (url) => openUrlInSharedBrowser(repository, sessionId, url),
    };
    activeRuntime = runtime;
    return () => {
      if (activeRuntime === runtime) activeRuntime = undefined;
    };
  }, [repository, sessionId]);
}
