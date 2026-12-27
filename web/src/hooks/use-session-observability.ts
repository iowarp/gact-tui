import { loadSessionResource, type SessionResourceLoading } from '@/lib/session-resource-loading';
import type { AsyncProcess, CursorPage } from '@clio/core/v3';
import { type InfiniteData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { etagFor, mergeAsyncProcessesPage, rememberEtag } from '@/lib/conditional-poll';
import { connectionScope } from '@/lib/connection-scope';
import { useRepository } from './use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_RESULT_FIELDS } from '@/lib/query-notify';

export function sessionObservabilityQueryKey(scope: string, sessionId: string) {
  return queryKeys.sessionObservability(scope, sessionId);
}

/** Session-scoped work, evidence, and retained-context snapshots. */
export function useSessionObservability(
  sessionId: string,
  loading: SessionResourceLoading & { warmHistory?: boolean } = {},
) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const enabled = Boolean(sessionId) && loading.enabled !== false;
  const historyTarget = sessionId ? `${scope}\0${sessionId}` : null;
  const [historySession, setHistorySession] = useState<string | null>(null);
  const showHistory = historyTarget !== null && historySession === historyTarget;

  const diffs = useQuery({
    queryKey: queryKeys.sessionObservabilityDetail(scope, sessionId, 'diffs'),
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
    queryFn: ({ signal }) =>
      loadSessionResource(loading, signal, () => repository.sessionDiffs(sessionId, signal)),
    enabled,
  });
  const contextFiles = useQuery({
    queryKey: queryKeys.sessionObservabilityDetail(scope, sessionId, 'context-files'),
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
    queryFn: ({ signal }) =>
      loadSessionResource(loading, signal, () => repository.contextFiles(sessionId, signal)),
    enabled,
  });
  const contextFrames = useQuery({
    queryKey: queryKeys.sessionObservabilityDetail(scope, sessionId, 'context-frames'),
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
    queryFn: ({ signal }) =>
      loadSessionResource(loading, signal, () => repository.contextFrames(sessionId, signal)),
    enabled,
  });
  const processesQueryKey = [
    ...queryKeys.sessionObservabilityDetail(scope, sessionId, 'processes'),
    'direct',
  ] as const;
  const processes = useInfiniteQuery({
    queryKey: processesQueryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      loadSessionResource(loading, signal, async () => {
        const cached =
          queryClient.getQueryData<InfiniteData<CursorPage<AsyncProcess>, string | undefined>>(
            processesQueryKey,
          );
        const pageIndex = pageParam === undefined ? 0 : cached?.pageParams.indexOf(pageParam) ?? -1;
        const previousPage = pageIndex >= 0 ? cached?.pages[pageIndex] : undefined;
        const pageKey = [...processesQueryKey, pageParam ?? 'first'] as const;
        const result = await repository.asyncProcessesPageConditional(
          sessionId,
          {
            cursor: pageParam,
            activeOnly: true,
            includeDescendants: false,
            ifNoneMatch: etagFor(pageKey, Boolean(previousPage)),
          },
          signal,
        );
        if (result.status === 304 && previousPage) {
          return rememberEtag(pageKey, previousPage, result.etag);
        }
        if (result.status === 200) {
          return rememberEtag(pageKey, result.data, result.etag);
        }
        return await repository.asyncProcessesPage(
          sessionId,
          { cursor: pageParam, activeOnly: true, includeDescendants: false },
          signal,
        );
      }),
    getNextPageParam: (page) => page.cursor ?? undefined,
    enabled,
  });
  const historyQueryKey = [
    ...queryKeys.sessionObservabilityDetail(scope, sessionId, 'processes'),
    'direct',
    'history',
  ] as const;
  const history = useInfiniteQuery({
    queryKey: historyQueryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      loadSessionResource(loading, signal, async () => {
        const cached =
          queryClient.getQueryData<InfiniteData<CursorPage<AsyncProcess>, string | undefined>>(
            historyQueryKey,
          );
        const pageIndex = pageParam === undefined ? 0 : cached?.pageParams.indexOf(pageParam) ?? -1;
        const previousPage = pageIndex >= 0 ? cached?.pages[pageIndex] : undefined;
        const baseOptions = {
          cursor: pageParam,
          activeOnly: false,
          includeDescendants: false,
          ...(loading.warmHistory ? { limit: 25 } : {}),
        };
        const canDelta =
          pageParam === undefined &&
          cached?.pages.length === 1 &&
          Boolean(previousPage?.latest_updated_at);
        const updatedSince = canDelta ? (previousPage?.latest_updated_at ?? undefined) : undefined;
        const pageKey = [...historyQueryKey, pageParam ?? 'first'] as const;
        const etagKey = updatedSince ?? '';
        const result = await repository.asyncProcessesPageConditional(
          sessionId,
          {
            ...baseOptions,
            updatedSince,
            ifNoneMatch: etagFor(pageKey, Boolean(previousPage), etagKey),
          },
          signal,
        );
        if (result.status === 304 && previousPage) {
          return rememberEtag(pageKey, previousPage, result.etag, etagKey);
        }
        if (result.status === 200) {
          if (updatedSince && previousPage) {
            // If more than a full page updated since the watermark, fall back to a full page-0 read.
            if (result.data.cursor) {
              const full = await repository.asyncProcessesPageConditional(
                sessionId,
                baseOptions,
                signal,
              );
              if (full.status === 200) return rememberEtag(pageKey, full.data, full.etag);
            }
            const merged = mergeAsyncProcessesPage(previousPage, result.data);
            return rememberEtag(pageKey, merged, result.etag, etagKey);
          }
          return rememberEtag(pageKey, result.data, result.etag, etagKey);
        }
        return await repository.asyncProcessesPage(sessionId, baseOptions, signal);
      }),
    getNextPageParam: (page) => page.cursor ?? undefined,
    // Warm one bounded history page after the log; opening the rail shares this read.
    enabled: enabled && (showHistory || Boolean(loading.warmHistory)),
  });

  const workPages = {
    hasMore: Boolean(processes.hasNextPage),
    pending: processes.isFetchingNextPage,
    loadMore: () => processes.fetchNextPage({ throwOnError: true }),
    history: {
      loaded: history.isFetched,
      visible: showHistory,
      toggle: () =>
        setHistorySession((value) => (value === historyTarget ? null : historyTarget)),
      items: history.data?.pages.flatMap((page) => page.items) ?? [],
      hasMore: Boolean(history.hasNextPage),
      pending: history.isFetching,
      loadMore: () => history.fetchNextPage({ throwOnError: true }),
      error: history.error instanceof Error ? history.error.message : '',
    },
  };
  return { contextFiles, contextFrames, diffs, processes, workPages };
}
