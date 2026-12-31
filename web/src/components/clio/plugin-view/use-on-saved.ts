import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatList } from '@clio/view-kit/react/locale-format';
import { ph, t } from '@lingui/core/macro';

/** Everything the app has read of a workspace's files, by the head of the query's key. */
const FILE_QUERIES = new Set(['workspace-file', 'workspace-file-bytes', 'workspace-files']);

/** After a save from a page: say so, and have what else shows the files read them again. */
export function useOnSaved(workspaceId: string): (names: string[], message: string) => void {
  const queryClient = useQueryClient();
  return useCallback(
    (names, message) => {
      const title = t`Saved ${ph({ files: formatList(names, { and: true }) })}`;
      if (message) toast.warning(title, { description: message });
      else toast.success(title);
      void queryClient.invalidateQueries({
        predicate: ({ queryKey: [head, , workspace] }) =>
          FILE_QUERIES.has(String(head)) && workspace === workspaceId,
      });
    },
    [queryClient, workspaceId],
  );
}
