import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CLIO_VIEWER,
  fileTypeKey,
  selectViewer,
  TEXT_VIEWER,
  type PluginViewer,
  type ViewerSelection,
} from '@clio/core/v3';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';

export interface FileViewerChoice {
  /** The plugin's viewer that opens the file; none when CLIO's own does, or the text one. */
  viewer?: PluginViewer;
  /** Which viewer opens the file and what else can; absent until the list has been read. */
  selection?: ViewerSelection;
  pending: boolean;
  /** The viewer said it cannot show this file: the next one that fits opens it. */
  decline: (viewer: string) => void;
}

/**
 * Which viewer opens a file, by the rule the service has too (`selectViewer`). The list of a
 * workspace's viewers is read once and kept until the plugins change, so a file waits for it
 * only the first time. A list that cannot be read leaves the file to CLIO's own viewers.
 */
export function useFileViewer(
  /** Empty for a file outside the workspace, which no plugin's page may open. */
  workspaceId: string,
  name: string,
  /** Whether the app itself has a viewer for the file. */
  clioViewer: boolean,
): FileViewerChoice {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const [declined, setDeclined] = useState<readonly string[]>([]);
  const decline = useCallback(
    (viewer: string) => setDeclined((ids) => (ids.includes(viewer) ? ids : [...ids, viewer])),
    [],
  );
  const list = useQuery({
    queryKey: ['plugin-viewers', connectionScope(settings), workspaceId],
    queryFn: ({ signal }) => repository.pluginViewers(workspaceId, signal),
    enabled: Boolean(workspaceId),
    retry: false,
    staleTime: Infinity,
  });
  if (!list.data) return { pending: list.isLoading, decline };
  const { viewers, choices } = list.data;
  const selection = selectViewer({
    fileName: name,
    workspaceId,
    viewers,
    choice: choices[fileTypeKey(name)],
    clioViewer,
    declined,
  });
  const viewer =
    selection.viewer === CLIO_VIEWER || selection.viewer === TEXT_VIEWER
      ? undefined
      : viewers.find((row) => row.id === selection.viewer);
  return { viewer, selection, pending: false, decline };
}
