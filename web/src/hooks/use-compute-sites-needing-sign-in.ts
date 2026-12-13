import { useEffect, useMemo } from 'react';
import {
  COMPUTE_SURFACE,
  findComputePage,
  readComputeSurface,
  type ComputeEndpoint,
} from '@/components/clio/machines/machine-compute-surface';
import { useRepository } from '@/hooks/use-repository';
import { usePluginPages } from '@/lib/a2ui/plugin-pages';
import { openPluginPage, usePluginPageState } from '@/lib/a2ui/plugin-tab-store';

const SIGN_IN_POLL_MS = 30_000;
const IDLE_POLL_MS = 60_000;

/** Direct route to Compute's Sites tab that opens sign-in for one site. */
export function computeSignInPath(siteId: string): string {
  return `/compute?tab=sites&connect=${encodeURIComponent(siteId)}`;
}

/**
 * Live Compute sites that currently require the person's sign-in.
 *
 * Reads the shared Relay Compute surface (`clio-relay/compute`) so both Runs
 * and the Notifications bell surface lost site links in "Needs you" and clear
 * them automatically once the link returns.
 */
export function useComputeSitesNeedingSignIn(): readonly ComputeEndpoint[] {
  const repository = useRepository();
  const pages = usePluginPages();
  const page = useMemo(() => findComputePage(pages), [pages]);
  const pageId = page?.id ?? '';
  const pageState = usePluginPageState(pageId);

  const pageSurfaces = pageState?.surfaces;
  const sitesNeedingSignIn = useMemo(() => {
    if (!pageId || !pageSurfaces?.length) return [];
    const surface =
      pageSurfaces.find((entry) => entry.id === COMPUTE_SURFACE) ?? pageSurfaces[0];
    const parsed = surface ? readComputeSurface(pageId, surface) : undefined;
    return (parsed?.endpoints ?? []).filter((endpoint) => endpoint.status === 'needs_sign_in');
  }, [pageId, pageSurfaces]);

  const needsInitialRead = Boolean(page?.available) && (!pageState || pageState.stale);
  useEffect(() => {
    if (!needsInitialRead || !page) return;
    void openPluginPage(repository, page.id);
  }, [needsInitialRead, page, repository]);

  const hasSignInNeeded = sitesNeedingSignIn.length > 0;
  useEffect(() => {
    if (!page?.available) return;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      void openPluginPage(repository, page.id);
    };
    const timer = window.setInterval(
      refresh,
      hasSignInNeeded ? SIGN_IN_POLL_MS : IDLE_POLL_MS,
    );
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [hasSignInNeeded, page, repository]);

  return sitesNeedingSignIn;
}
