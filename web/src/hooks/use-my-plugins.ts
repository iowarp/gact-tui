import type { PluginFile } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { connectionScope } from '@/lib/connection-scope';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/**
 * The person's plugin files and, with `workspaceId`, its project's. The files are changed in
 * other programs too, so they are read again whenever the list is opened or looked at.
 */
export function useMyPlugins(workspaceId = '', enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key(
      'plugin-files',
      settings.endpoint,
      connectionScope(settings),
      workspaceId,
      'mine',
    ),
    queryFn: ({ signal }) => repository.myPlugins(workspaceId, signal),
    enabled,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
}

/** Read again everything a changed plugin file makes stale. */
export function usePluginFilesChanged(): () => Promise<void> {
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  return () =>
    invalidatePluginDependents(queryClient, settings, [
      queryKeys.key('plugin-files', settings.endpoint, connectionScope(settings)),
      ['plugin-review', connectionScope(settings)],
      ['plugin-settings', connectionScope(settings)],
    ]);
}

/** What the person decides about one plugin file, with its reads kept fresh. */
export function usePluginFileActions(file: PluginFile, workspaceId: string) {
  const repository = useRepository();
  const changed = usePluginFilesChanged();
  const address = {
    ref: file.ref,
    ...(file.place === 'project' ? { workspace_id: workspaceId } : {}),
  };
  const version = file.waiting?.version ?? '';
  const accept = useMutation({
    mutationFn: (keepApplying: boolean) =>
      repository.acceptPluginFile({
        ...address,
        version,
        ...(keepApplying ? { keep_applying: true } : {}),
      }),
    onSettled: changed,
  });
  const decline = useMutation({
    mutationFn: () => repository.declinePluginFile({ ...address, version }),
    onSettled: changed,
  });
  const keepApplying = useMutation({
    mutationFn: (on: boolean) => repository.keepApplyingPluginFile(address, on),
    onSettled: changed,
  });
  const remove = useMutation({
    mutationFn: () => repository.removePluginFile(address),
    onSettled: changed,
  });
  return { accept, decline, keepApplying, remove };
}
