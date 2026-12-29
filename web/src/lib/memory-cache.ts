import type { MemoryDocument } from '@clio/core/v3';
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

export interface MemoryRemovalRefreshOptions {
  /**
   * True when the mutation's live UI handler is closing the document viewer for
   * this removal (quiet close: evict on unmount without triggering a 404 refetch).
   * False when the originating component unmounted before the delete settled so
   * any active replacement viewer must drop stale data and revalidate.
   */
  closingViewer?: boolean;
  /** Content sha of the document version that was deleted, to protect fresh same-name data. */
  removedSha?: string;
}

/** True when cache already holds a newer same-name document than the deleted sha. */
export function hasFreshSameNameMemoryDocument(
  client: QueryClient,
  scope: string,
  name: string,
  removedSha?: string,
): boolean {
  if (!removedSha) return false;
  const cached = client.getQueryData<MemoryDocument>(memoryQueryKeys.document(scope, name));
  return Boolean(cached?.sha && cached.sha !== removedSha);
}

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

function reconcileRemovedQuery(
  client: QueryClient,
  queryKey: readonly unknown[],
  closingViewer: boolean,
): Promise<void> | undefined {
  const target = client.getQueryCache().find({ queryKey, exact: true });
  if (!target) return undefined;
  if (!closingViewer && target.getObserversCount() > 0) {
    // Clear stale deleted data immediately and let the active replacement viewer
    // revalidate against the server (404 if gone, or fresh data if recreated).
    return client.resetQueries({ queryKey, exact: true });
  }
  evictRemovedQuery(client, queryKey);
  return undefined;
}

/** Refresh one connection's lists after deletion and reconcile the removed document/versions caches. */
export async function refreshAfterMemoryRemoval(
  client: QueryClient,
  scope: string,
  name: string,
  options: MemoryRemovalRefreshOptions = {},
): Promise<void> {
  const { closingViewer = false, removedSha } = options;
  const documentKey = memoryQueryKeys.document(scope, name);
  const versionsKey = memoryQueryKeys.versions(scope, name);
  const tasks: Promise<unknown>[] = [];

  if (!hasFreshSameNameMemoryDocument(client, scope, name, removedSha)) {
    await Promise.all([
      client.cancelQueries({ queryKey: documentKey, exact: true }),
      client.cancelQueries({ queryKey: versionsKey, exact: true }),
    ]);

    if (!hasFreshSameNameMemoryDocument(client, scope, name, removedSha)) {
      const docTask = reconcileRemovedQuery(client, documentKey, closingViewer);
      const versionsTask = reconcileRemovedQuery(client, versionsKey, closingViewer);
      if (docTask) tasks.push(docTask);
      if (versionsTask) tasks.push(versionsTask);
    }
  }

  tasks.push(
    client.invalidateQueries({
      queryKey: memoryQueryKeys.root(scope),
      predicate: (query) =>
        !(
          (query.queryKey[2] === 'document' || query.queryKey[2] === 'versions') &&
          query.queryKey[3] === name
        ),
    }),
  );
  await Promise.all(tasks);
}
