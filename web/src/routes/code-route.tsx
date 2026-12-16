import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useRepository } from '@/hooks/use-repository';
import { prefetchCodeSurface } from '@/lib/code-api';
import { loadedRouteChunk, loadRouteChunk } from '@/lib/route-chunks';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * Resolves the Code chunk without React's 300 ms Suspense fallback throttle and
 * starts Code query prefetch immediately in parallel with chunk download.
 */
export function CodeRoute({ fallback }: { fallback: ReactNode }) {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const queryClient = useQueryClient();
  const repository = useRepository();
  const { credentialsReady, settings } = useConnectionSettings();
  const [Page, setPage] = useState<ComponentType | null>(
    () => loadedRouteChunk('code')?.CodePage ?? null,
  );
  const [loadError, setLoadError] = useState<unknown>(null);

  useEffect(() => {
    if (!credentialsReady) return;
    prefetchCodeSurface(
      queryClient,
      { endpoint: settings.endpoint, token: settings.token },
      { sessionId, repository },
    );
  }, [credentialsReady, queryClient, repository, sessionId, settings.endpoint, settings.token]);

  useEffect(() => {
    if (Page) return;
    let alive = true;
    loadRouteChunk('code').then(
      (module) => {
        if (alive) setPage(() => module.CodePage);
      },
      (error: unknown) => {
        if (alive) setLoadError(error);
      },
    );
    return () => {
      alive = false;
    };
  }, [Page]);

  if (loadError) throw loadError;
  return Page ? <Page /> : fallback;
}
