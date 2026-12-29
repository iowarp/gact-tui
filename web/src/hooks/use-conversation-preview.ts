import { SessionArtifactsScopeError } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { retryRead } from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { sessionArtifactEntities } from '@/lib/session-artifacts';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/**
 * Fetch just the selected conversation's newest page; never fan out over the
 * whole family, and never read a long conversation whole for a preview.
 */
export function useConversationPreview(sessionId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const transcript = useQuery({
    queryKey: queryKeys.transcript(scope, sessionId, 'preview'),
    queryFn: ({ signal }) =>
      repository.transcript(sessionId, signal, { limit: TRANSCRIPT_PAGE_SIZE, scope: 'active' }),
    enabled: Boolean(sessionId),
    staleTime: 5000,
  });
  const artifactsKey = queryKeys.sessionArtifacts(scope, sessionId, 'active');
  const artifacts = useQuery({
    queryKey: artifactsKey,
    queryFn: async ({ signal }) => {
      try {
        return await repository.sessionArtifacts(sessionId, signal, { scope: 'active' });
      } catch (error) {
        if (error instanceof SessionArtifactsScopeError) {
          // TanStack Query's `setQueryData(key, undefined)` is a no-op; clear the
          // cached entry's `data` directly so stale pre-rewind outputs cannot
          // survive a failed refetch while still surfacing the scope error.
          queryClient
            .getQueryCache()
            .find({ queryKey: artifactsKey, exact: true })
            ?.setState({ data: undefined, dataUpdatedAt: 0 });
        }
        throw error;
      }
    },
    enabled: Boolean(sessionId),
    retry: (failures, error) =>
      error instanceof SessionArtifactsScopeError ? false : retryRead(failures, error),
    staleTime: 5000,
  });
  const hasScopeMismatchError = artifacts.error instanceof SessionArtifactsScopeError;
  const activeArtifacts =
    !hasScopeMismatchError && artifacts.data?.scope === 'active' ? artifacts.data : undefined;
  return {
    messages: transcript.data?.messages ?? [],
    /** Older messages exist before these. */
    partial: Boolean(transcript.data?.next_cursor),
    outputs: sessionArtifactEntities(activeArtifacts, [], sessionId).filter(
      (artifact) =>
        artifact.session_relation !== 'used' &&
        (!artifact.producer?.['session_id'] || artifact.producer['session_id'] === sessionId),
    ),
    pending: transcript.isPending,
    error: transcript.error,
    outputsError: artifacts.error,
  };
}
