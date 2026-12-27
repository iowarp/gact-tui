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

/** Refresh one connection's lists after deletion without asking an open viewer to refetch its removed document. */
export async function refreshAfterMemoryRemoval(
  client: QueryClient,
  scope: string,
  name: string,
): Promise<void> {
  await client.cancelQueries({ queryKey: memoryQueryKeys.document(scope, name), exact: true });
  await client.invalidateQueries({
    queryKey: memoryQueryKeys.root(scope),
    predicate: (query) => !(query.queryKey[2] === 'document' && query.queryKey[3] === name),
  });
}
