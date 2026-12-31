import { useMemo, useState, type ReactNode } from 'react';
import type { ClioRepository } from '@clio/core/v3';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ConnectionSettings, SavedConnection } from '@/lib/connection';
import { MenusBlockPage } from '@clio/view-kit/react/modal-shield';
import { useLinkBrowserHost } from '@/lib/open-link';
import { PracticeLayerContext } from '@/lib/school/practice/practice-layer-context';
import { PRACTICE_ENDPOINT } from '@/lib/school/practice/practice-repository';
import { createPracticeDesktopHost } from '@/lib/school/practice/practice-desktop-host';
import { PracticeConnectionProvider } from '@/providers/connection-provider';
import { DesktopHostProvider } from '@/providers/desktop-host';
import type { DesktopHost } from '@/providers/desktop-host-context';
import { RepositoryOverride } from '@/providers/repository-override-context';
import { PracticeRouter } from './practice-router';

const NOOP_BROWSER_OPENER: Pick<ClioRepository, 'openBrowserPage'> = {
  openBrowserPage: async () =>
    ({
      id: 'practice-browser-page',
      title: /* i18n-ignore: unused practice stub */ 'Practice',
      url: PRACTICE_ENDPOINT,
      status: 'ready',
    }) as never,
};

function PracticeLinkBrowserSink({ children }: { children: ReactNode }) {
  useLinkBrowserHost(NOOP_BROWSER_OPENER, 'practice-session', { tabs: false });
  return <>{children}</>;
}

export interface PracticeLayerProps {
  repository: ClioRepository;
  desktopHost?: DesktopHost;
  initialEntries?: string[];
  initialRecents?: readonly SavedConnection[];
  onConnect?: (next: ConnectionSettings) => void;
  children: ReactNode;
}

/**
 * Five Walls isolation boundary for CLIO School practice stages:
 * 1. Fresh per-mount `QueryClient`
 * 2. In-memory `RepositoryOverride` + `PracticeConnectionProvider`
 * 3. In-memory `DesktopHostProvider`
 * 4. Isolated `PracticeRouter` (`MemoryRouter` with reset outer router context)
 * 5. `PracticeLayerContext = true` + no-op `useLinkBrowserHost` sink
 */
export function PracticeLayer({
  repository,
  desktopHost,
  initialEntries,
  initialRecents,
  onConnect,
  children,
}: PracticeLayerProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
            staleTime: Number.POSITIVE_INFINITY,
          },
          mutations: {
            retry: false,
          },
        },
      }),
  );

  const resolvedHost = useMemo(
    () => desktopHost ?? createPracticeDesktopHost({ repository }),
    [desktopHost, repository],
  );

  return (
    <PracticeLayerContext.Provider value={true}>
      <MenusBlockPage.Provider value={false}>
        <PracticeRouter initialEntries={initialEntries}>
          <DesktopHostProvider host={resolvedHost}>
            <QueryClientProvider client={queryClient}>
              <PracticeConnectionProvider
                endpoint={PRACTICE_ENDPOINT}
                initialRecents={initialRecents}
                onConnect={onConnect}
              >
                <RepositoryOverride.Provider value={repository}>
                  <PracticeLinkBrowserSink>{children}</PracticeLinkBrowserSink>
                </RepositoryOverride.Provider>
              </PracticeConnectionProvider>
            </QueryClientProvider>
          </DesktopHostProvider>
        </PracticeRouter>
      </MenusBlockPage.Provider>
    </PracticeLayerContext.Provider>
  );
}
