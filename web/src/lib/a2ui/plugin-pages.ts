import type { PluginPage } from '@clio/core/v3';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { t } from '@lingui/core/macro';
import { useRepository } from '@/hooks/use-repository';
import { readRetryDelayMs, serviceStillStarting } from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { STARTING_READ_RETRIES } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { readStoredPluginPages, storePluginPages } from './plugin-page-snapshot';

/** Where a plugin's primary page opens. */
export function pluginPageRoute(page: Pick<PluginPage, 'plugin' | 'page'>): string {
  return `/plugins/${encodeURIComponent(page.plugin)}/${encodeURIComponent(page.page)}`;
}

/**
 * Localize known plugin page titles (such as Relay's Compute page) whose
 * backend manifest carries only an English label.
 */
export function localizedPluginPageTitle(
  page: Pick<PluginPage, 'plugin' | 'page' | 'title'>,
): string {
  if ((page.plugin === 'clio-relay' && page.page === 'compute') || page.title === 'Compute') {
    return t`Compute`;
  }
  return page.title;
}

/**
 * The pages installed plugins add to the left bar (one each at most). They are
 * global: no conversation owns them. A service without them lists none.
 */
/** Each page's context session, so a request it raises opens the page, not a conversation. */
const pageRouteByContext = new Map<string, string>();

/** The page a context session belongs to, once the pages have been read. */
export function pluginPageRouteForContext(sessionId: string): string | undefined {
  return pageRouteByContext.get(sessionId);
}

function rememberContexts(pages: readonly PluginPage[]): readonly PluginPage[] {
  for (const page of pages)
    if (page.context_session_id)
      pageRouteByContext.set(page.context_session_id, pluginPageRoute(page));
  return pages;
}

const EMPTY_POLL_FAST_UPDATES = 30;
const EMPTY_POLL_SLOW_UPDATES = 60;

export function pluginPagesQueryKey(scope: string) {
  return ['plugin-pages', scope] as const;
}

export function usePluginPagesQuery() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const inPractice = usePracticeLayer();
  const scope = connectionScope(settings);
  return useQuery<readonly PluginPage[]>({
    queryKey: pluginPagesQueryKey(scope),
    queryFn: async ({ signal }) => {
      const raw = await repository.pluginPages(signal);
      if (inPractice) return raw;
      const pages = rememberContexts(raw);
      storePluginPages(scope, pages);
      return pages;
    },
    // The last list read, so the left bar and a page route resolve before the service answers.
    placeholderData: () => {
      if (inPractice) return undefined;
      const stored = readStoredPluginPages(scope);
      return stored ? rememberContexts(stored) : undefined;
    },
    retry: (failures, error) => serviceStillStarting(error) && failures < STARTING_READ_RETRIES,
    retryDelay: readRetryDelayMs,
    // Refresh automatically while startup marketplace sync has not yet registered
    // any pages, or while any plugin page is unavailable, so it appears without a
    // manual reload (#80).
    refetchInterval: (query) => {
      const pages = query.state.data;
      if (!pages || pages.length === 0) {
        const attempts = query.state.dataUpdateCount + query.state.errorUpdateCount;
        if (attempts < EMPTY_POLL_FAST_UPDATES) return 1_000;
        if (attempts < EMPTY_POLL_SLOW_UPDATES) return 5_000;
        return false;
      }
      return pages.some((page) => !page.available) ? 5_000 : false;
    },
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });
}

const NONE: readonly PluginPage[] = [];

export function usePluginPages(): readonly PluginPage[] {
  return usePluginPagesQuery().data ?? NONE;
}

/** A plugin was installed, trusted or updated: its page, title or icon may have changed. */
export function invalidatePluginPages(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['plugin-pages'] });
}
