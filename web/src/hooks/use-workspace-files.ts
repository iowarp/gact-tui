import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_RESULT_FIELDS, useQueryFetching } from '@/lib/query-notify';
import { WORKSPACE_FILES_POLL_MS } from '@/lib/runtime-limits';
import { loadSessionResource, type SessionResourceLoading } from '@/lib/session-resource-loading';
import { useAppearancePreferences } from '@/providers/appearance-provider';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

const NO_FILES: readonly never[] = [];

/**
 * The top of a workbench's Files view: a workspace's root, or a Code thread's worktree when
 * `workspaceId` is its `code:` scope.
 */
export function useWorkspaceFiles(
  workspaceId: string,
  filesViewActive: boolean,
  loading: SessionResourceLoading = {},
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const { hideDotFiles } = useAppearancePreferences();
  const filesScope = connectionScope(settings);
  // The "Hide dot files and folders" toggle changes what the server sends (include_hidden), so
  // it is part of the cache identity, spelled as the exact param so no other consumer's variant
  // collides with it. The ['workspace-files', endpoint, workspaceId] prefix stays intact so the
  // live stream's broader invalidation still matches every variant.
  const workspaceFilesKey = useMemo(
    () =>
      queryKeys.key(
        'workspace-files',
        settings.endpoint,
        workspaceId,
        `include_hidden=${!hideDotFiles}`,
        'directory=',
        filesScope,
      ),
    [settings.endpoint, workspaceId, hideDotFiles, filesScope],
  );
  const workspaceFiles = useQuery({
    queryKey: workspaceFilesKey,
    queryFn: ({ signal }) =>
      loadSessionResource(loading, signal, () =>
        repository.workspaceFiles(workspaceId, signal, {
          includeHidden: !hideDotFiles,
          directory: '',
        }),
      ),
    enabled: Boolean(workspaceId) && loading.enabled !== false,
    refetchInterval: filesViewActive ? WORKSPACE_FILES_POLL_MS : false,
    refetchIntervalInBackground: false,
    // Each poll flips the fetch flag; only the Files view reads it.
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
  });
  const filesFetching = useQueryFetching(workspaceFilesKey);
  const workbenchFiles = {
    files: workspaceFiles.data?.entries ?? NO_FILES,
    filesError: workspaceFiles.error?.message,
    filesFetching,
    filesNextOffset: workspaceFiles.data?.next_offset,
    filesPending: workspaceFiles.isPending,
    filesTruncated: workspaceFiles.data?.truncated ?? false,
    onRefreshFiles: () => void workspaceFiles.refetch(),
  };
  return { workspaceFiles, workspaceFilesKey, workbenchFiles };
}
