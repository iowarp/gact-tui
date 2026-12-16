import type { WorkspaceResource } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/** Keep the transcript's immutable resource lookup stable across unrelated renders. */
export function useWorkspaceResourceMap(resources: readonly WorkspaceResource[] | undefined) {
  return useMemo(
    () => Object.fromEntries((resources ?? []).map((resource) => [resource.id, resource])),
    [resources],
  );
}

/** A workspace's resources by id, read only while a transcript names one of them. */
export function useWorkspaceResourceLookup(workspaceId: string | undefined, enabled: boolean) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const resources = useQuery({
    queryKey: queryKeys.workspaceResources(settings.endpoint, workspaceId ?? ''),
    queryFn: ({ signal }) => repository.resources(workspaceId ?? '', signal),
    enabled: enabled && Boolean(workspaceId),
  });
  return useWorkspaceResourceMap(resources.data);
}
