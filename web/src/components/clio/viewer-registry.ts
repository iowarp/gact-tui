import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CLIO_VIEWER,
  fileTypeKey,
  selectViewer,
  TEXT_VIEWER,
  type PluginViewer,
  type ViewFileSource,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { textFileFormat } from '@/lib/file-presentation';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { officeMediaType } from './comments/file-comments';
import { useRememberedView } from './remembered-view';
import { useKeptViewer } from './use-kept-viewer';
import { fileName, inferredWorkspaceMediaType } from './resource-media-types';

/**
 * Which viewer opens a file, for every place a file opens: the workspace, an artifact's
 * version, an attached file. CLIO's own viewers and the plugins' are candidates of one list,
 * and one rule picks from it (`selectViewer`, which the service has too).
 */

/** The viewers the app itself has beside plain text, which shows any file. */
export type ClioViewer =
  | 'dashboard'
  | 'diagram'
  | 'html'
  | 'image'
  | 'latex'
  | 'markdown'
  | 'media'
  | 'notebook'
  | 'office'
  | 'patch'
  | 'pdf'
  | 'table';

/**
 * The types of files whose viewer is a plugin of CLIO's own marketplace, and the plugin. Without
 * it such a file is neither text nor without a viewer: the app offers to install the plugin.
 */
const VIEWED_BY_PLUGIN = [
  {
    id: 'hdf5',
    title: 'HDF5',
    fileTypes: ['.h5', '.hdf5', '.he5', '.nxs', '.nc', '.nc4'],
  },
  {
    id: 'cad',
    title: 'Parametric CAD',
    fileTypes: ['.step', '.stp', '.stl', '.3mf', '.obj', '.ply', '.glb', '.gltf'],
  },
];

/** The plugin that has the viewer for a file, by its name: a STEP is listed as text. */
const viewingPlugin = (name: string) =>
  VIEWED_BY_PLUGIN.find(({ fileTypes }) => fileTypes.includes(fileTypeKey(name)));

/** A list's generic type says nothing, so the name decides, as it does for NetCDF. */
const NAME_DECIDES = new Set([
  'application/octet-stream',
  'application/x-netcdf',
  'application/netcdf',
]);

/** The media type a file has by what is said of it, or by its name when that says nothing. */
export function detectedMediaType(name: string, mediaType = ''): string {
  return mediaType && !NAME_DECIDES.has(mediaType) ? mediaType : inferredWorkspaceMediaType(name);
}

/** The app's own viewer for a file; none for one it shows as text, or not at all. */
export function clioViewerOf(
  path: string,
  mediaType: string,
  /** What only some places can show: sound and video. */
  { media = false }: { media?: boolean } = {},
): ClioViewer | undefined {
  if (mediaType === 'application/pdf') return 'pdf';
  if (mediaType.startsWith('image/')) return 'image';
  if (/^(?:audio|video)\//u.test(mediaType)) return media ? 'media' : undefined;
  if (viewingPlugin(fileName(path))) return undefined;
  if (officeMediaType(path)) return 'office';
  const name = fileName(path);
  if (/\.(?:mmd|mermaid)$/iu.test(name) || mediaType === 'text/vnd.mermaid') return 'diagram';
  if (/\.(?:patch|diff)$/iu.test(name)) return 'patch';
  if (/\.tex$/iu.test(name)) return 'latex';
  const format = textFileFormat(name, mediaType);
  if (format === 'csv') return 'table';
  return format === 'source' || format === 'json' ? undefined : format;
}

function clioViewerTitle(viewer: ClioViewer): string {
  switch (viewer) {
    case 'dashboard':
      return t`Dashboard`;
    case 'diagram':
      return t`Diagram`;
    case 'html':
      return t`Web page`;
    case 'image':
      return t`Image`;
    case 'latex':
      return t`LaTeX paper`;
    case 'markdown':
      return t`Formatted document`;
    case 'media':
      return t`Player`;
    case 'notebook':
      return t`Notebook`;
    case 'office':
      return t`Document`;
    case 'patch':
      return t`Changed lines`;
    case 'pdf':
      // i18n-ignore: the format's name
      return 'PDF';
    case 'table':
      return t`Table`;
  }
}

/** One viewer Open with lists. */
export interface ViewerCandidate {
  /** A plugin's `<plugin>/<view>`, `clio` or `text`. */
  id: string;
  title: string;
  /** Whose it is: the plugin's name, or that it is built in. */
  owner: string;
}

/** What the Open with chooser of a file shows and does. */
export interface OpenWith {
  name: string;
  /** `.step`, or the whole name of a file without an extension. */
  fileType: string;
  candidates: readonly ViewerCandidate[];
  /** The one that shows the file now. */
  current: string;
  /** What always opens this type of file, when the person said so and it still can. */
  always?: string;
  /** Whether the service can keep what always opens this type. */
  canRemember: boolean;
  /** Whether something other than the default was picked, for this file or its type. */
  changed: boolean;
  /** Show this file with a viewer, until its tab closes. */
  pick: (viewer: string) => void;
  /** Always open this type of file with a viewer; null goes back to the default. */
  remember: (viewer: string | null) => Promise<void>;
}

export interface FileViewers {
  /** The list of viewers has not been read yet. */
  pending: boolean;
  /** The plugin's viewer that shows the file; none when CLIO shows it. */
  plugin?: PluginViewer;
  /** The title of the plugin that has the viewer for this type, when it is not installed. */
  missing?: string;
  /** Show the file's plain text, in the place of CLIO's own viewer or of a guess. */
  plainText: boolean;
  /** The conversation a plugin's viewer is opened in; none for a file of another workspace. */
  sessionId?: string;
  /** The viewer said it cannot show this file: the next one that fits opens it. */
  decline: (viewer: string) => void;
  /** Absent when there is only one way to show the file. */
  openWith?: OpenWith;
}

const NO_VIEWERS: readonly PluginViewer[] = [];
const NONE: readonly string[] = [];
/** So that what the person picked on one device opens a file on another. Unit: ms. */
const CHOICES_STALE_MS = 30_000;

/**
 * The viewers of one file and the one that shows it. A list that cannot be read leaves the
 * file to CLIO's own viewers.
 */
export function useFileViewers({
  workspaceId,
  name,
  file,
  clioViewer,
  sessionId,
}: {
  workspaceId: string;
  /** The file's name, without folders. */
  name: string;
  /** The file as a view opens it. Absent for one no plugin's page may open. */
  file?: ViewFileSource;
  clioViewer?: ClioViewer;
  sessionId?: string;
}): FileViewers {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const fileKey = file ? JSON.stringify(file) : name;
  const listKey = useMemo(
    () => ['plugin-viewers', scope, workspaceId, sessionId ?? ''],
    [scope, sessionId, workspaceId],
  );
  const list = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => repository.pluginViewers(workspaceId, signal, sessionId),
    enabled: Boolean(workspaceId),
    retry: false,
    staleTime: CHOICES_STALE_MS,
  });
  // Under the list's own key, so that a change of the plugins forgets it: an updated viewer is
  // asked again.
  const declinedKey = useMemo(() => [...listKey, 'declined', fileKey], [fileKey, listKey]);
  const declined = useQuery({
    queryKey: declinedKey,
    queryFn: () => NONE,
    initialData: NONE,
    staleTime: Infinity,
  }).data;
  const [picked, pick] = useRememberedView(`open-with:${fileKey}`, '');
  const sessionWorkspace = useLiveStore((state) =>
    sessionId ? state.entities.sessions[sessionId]?.workspace_id : undefined,
  );

  const viewers = (file && list.data?.viewers) || NO_VIEWERS;
  const fileType = fileTypeKey(name);
  const stored = list.data?.choices[fileType];
  const select = (choice?: string) =>
    selectViewer({
      fileName: name,
      workspaceId,
      viewers,
      choice,
      clioViewer: Boolean(clioViewer),
      declined,
    });
  const kept = select(stored);
  const forFile = picked && kept.openWith.includes(picked) ? picked : undefined;
  const selection = forFile ? select(forFile) : kept;

  const {
    viewer: plugin,
    gone,
    release,
  } = useKeptViewer({
    of: JSON.stringify([listKey, fileKey]),
    selected: viewers.find((row) => row.id === selection.viewer),
    viewers: file && list.data?.viewers,
  });
  const decline = useCallback(
    (viewer: string) => {
      release();
      queryClient.setQueryData<readonly string[]>(declinedKey, (ids = NONE) =>
        ids.includes(viewer) ? ids : [...ids, viewer],
      );
    },
    [declinedKey, queryClient, release],
  );
  /** What shows the file now, or would in the place of a viewer that is gone. */
  const current = plugin && !gone ? plugin.id : selection.viewer;

  const remember = useCallback(
    async (viewer: string | null) => {
      const choice = { file_type: fileType, viewer };
      const next = await repository.chooseViewer(workspaceId, choice, sessionId);
      release();
      queryClient.setQueryData(listKey, next);
      pick('');
    },
    [fileType, listKey, pick, queryClient, release, repository, sessionId, workspaceId],
  );
  // The plugin whose viewer the file lacks: not one that declined it, and not where none may open.
  const lacks = viewingPlugin(name);
  const installed = list.data?.viewers.some(({ plugin }) => plugin === lacks?.id);
  const brings = file && installed === false ? lacks : undefined;
  const candidates = selection.openWith.flatMap((id): ViewerCandidate[] => {
    if (id === TEXT_VIEWER) return [{ id, title: t`Plain text`, owner: t`Built in` }];
    if (id === CLIO_VIEWER)
      return clioViewer ? [{ id, title: clioViewerTitle(clioViewer), owner: t`Built in` }] : [];
    const row = viewers.find((viewer) => viewer.id === id);
    return row ? [{ id, title: row.title, owner: row.plugin_title || row.plugin }] : [];
  });
  return {
    pending: list.isLoading,
    plugin,
    missing: brings && !plugin && selection.why === 'text' ? brings.title : undefined,
    plainText:
      !plugin &&
      selection.viewer === TEXT_VIEWER && (Boolean(clioViewer) || selection.why === 'chosen'),
    sessionId:
      sessionWorkspace === undefined || sessionWorkspace === workspaceId ? sessionId : undefined,
    decline,
    openWith:
      candidates.length > 1
        ? {
            name,
            fileType,
            candidates,
            current,
            always: kept.why === 'chosen' ? kept.viewer : undefined,
            canRemember: Boolean(list.data),
            changed: selection.why === 'chosen',
            pick: (viewer) => {
              if (viewer !== current) release();
              pick(viewer);
            },
            remember,
          }
        : undefined,
  };
}
