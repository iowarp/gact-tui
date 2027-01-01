import { queryOptions } from '@tanstack/react-query';
import type { ClioRepository } from '@clio/core/v3';

/** So that what the person picked on one device opens a file on another. Unit: ms. */
const CHOICES_STALE_MS = 30_000;

/** The viewers plugins have for a workspace's files, and what the person picked for each type. */
export function pluginViewersQuery(
  repository: ClioRepository,
  scope: string,
  workspaceId: string,
  sessionId: string,
) {
  return queryOptions({
    queryKey: ['plugin-viewers', scope, workspaceId, sessionId],
    queryFn: ({ signal }) => repository.pluginViewers(workspaceId, signal, sessionId || undefined),
    retry: false,
    staleTime: CHOICES_STALE_MS,
  });
}
