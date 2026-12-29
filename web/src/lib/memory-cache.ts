import type { QueryClient } from '@tanstack/react-query';

/** Canonical connection-scoped TanStack Query keys for Memory reads, writes, and invalidation. */
export const memoryQueryKeys = {
  root: (scope: string) => ['memory', scope] as const,
  summary: (scope: string) => ['memory', scope, 'summary'] as const,
  documentsOverview: (scope: string, filter = 'all') =>
    ['memory', scope, 'documents-overview', filter] as const,
  documents: (scope: string, filter = 'all') => ['memory', scope, 'documents', filter] as const,
  document: (scope: string, name: string) => ['memory', scope, 'document', name] as const,
  versions: (scope: string, name: string) => ['memory', scope, 'versions', name] as const,
  proposals: (scope: string, status: 'pending' | 'all') =>
    ['memory', scope, 'proposals', status] as const,
  workspaceSettings: (scope: string, workspaceId: string | undefined) =>
    ['memory', scope, 'workspace-settings', workspaceId] as const,
  creationRuns: (scope: string) => ['memory', scope, 'creation-runs'] as const,
  assistantPrompt: (scope: string) => ['memory', scope, 'assistant-prompt'] as const,
} as const;

function evictRemovedQuery(client: QueryClient, queryKey: readonly unknown[]): void {
  const cache = client.getQueryCache();
  const target = cache.find({ queryKey, exact: true });
  if (!target) return;
  if (target.getObserversCount() === 0) {
    client.removeQueries({ queryKey, exact: true, type: 'inactive' });
    return;
  }
  const removedAt = target.state.dataUpdatedAt;
  const unsubscribe = cache.subscribe((event) => {
    if (event.query !== target) return;
    if (
      event.type === 'removed' ||
      (event.type === 'updated' && target.state.dataUpdatedAt > removedAt)
    ) {
      unsubscribe();
      return;
    }
    if (event.type === 'observerRemoved' && target.getObserversCount() === 0) {
      unsubscribe();
      client.removeQueries({ queryKey, exact: true, type: 'inactive' });
    }
  });
}

/** Refresh one connection's lists after deletion and evict the removed document/versions without refetching them. */
export async function refreshAfterMemoryRemoval(
  client: QueryClient,
  scope: string,
  name: string,
): Promise<void> {
  const documentKey = memoryQueryKeys.document(scope, name);
  const versionsKey = memoryQueryKeys.versions(scope, name);
  await Promise.all([
    client.cancelQueries({ queryKey: documentKey, exact: true }),
    client.cancelQueries({ queryKey: versionsKey, exact: true }),
  ]);
  evictRemovedQuery(client, documentKey);
  evictRemovedQuery(client, versionsKey);
  await client.invalidateQueries({
    queryKey: memoryQueryKeys.root(scope),
    predicate: (query) =>
      !(
        (query.queryKey[2] === 'document' || query.queryKey[2] === 'versions') &&
        query.queryKey[3] === name
      ),
  });
}
