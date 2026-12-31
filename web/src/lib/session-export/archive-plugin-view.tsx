import { useContext, useMemo, useState } from 'react';
import { ClioRepository, type UnsavedView } from '@clio/core/v3';
import { StateView } from '@clio/view-kit/react/state-view';
import { formatDateTime } from '@clio/view-kit/react/locale-format';
import { ph, t } from '@lingui/core/macro';
import { OpenView } from '@/components/clio/plugin-view/plugin-view';
import { memoryKey, rememberView } from '@/components/clio/plugin-view/requests/memory';
import { SavedPage, type SavedPageFrame } from '@/components/clio/plugin-view/saved-page-context';
import { ViewTabFrame } from '@/components/clio/plugin-view/view-tab-frame';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { RepositoryOverrideProvider } from '@/providers/repository-override';
import { archiveArtifactAt, normalizeArchivePath } from './archive-file-reference';
import type { ArchiveFileInventory } from './archive-file-reference';
import type { ArchivePieceStore, ArchiveSavedView, ArchiveSnapshot } from './archive-pieces';
import { ArchiveSource } from './archive-source-context';
import { savedPageDocument, savedPageStart } from './saved-page';
import { SavedViewTransport } from './saved-view-transport';

const nothing = () => undefined;

/** The export's view of a file or artifact, or why it has none. */
export function savedViewOf(
  snapshot: ArchiveSnapshot,
  inventory: ArchiveFileInventory,
  file: { path: string; root: string } | { artifactId: string },
): { saved?: ArchiveSavedView; unsaved?: UnsavedView } {
  const path = 'path' in file ? normalizeArchivePath(file.path) : undefined;
  const artifact = 'path' in file ? archiveArtifactAt(file.path, inventory) : file.artifactId;
  const isIt = ({ source }: Pick<UnsavedView, 'source'>) =>
    source?.kind === 'workspace_file'
      ? 'path' in file &&
        [source.path, `${file.root}/${source.path}`].some(
          (one) => normalizeArchivePath(one) === path,
        )
      : source?.kind === 'artifact' && source.id === artifact;
  return { saved: snapshot.views?.find(isIt), unsaved: snapshot.unsaved_views?.find(isIt) };
}

/** Why the export does not have a view, where the view would be. */
export function UnsavedPluginView({ view }: { view: UnsavedView }) {
  return (
    <StateView
      detail={view.message}
      kind="unavailable"
      size="viewer"
      title={t`${ph({ title: view.title })} is not in this export as a view`}
    />
  );
}

/**
 * A plugin's view as it was when the conversation was exported: the page itself, over what it had
 * read. It can be turned, scrolled and zoomed; what needs CLIO is off, and a line says so.
 */
export function SavedPluginView({
  store,
  view,
}: {
  store: ArchivePieceStore;
  view: ArchiveSavedView;
}) {
  const archive = useContext(ArchiveSource);
  const { settings } = useConnectionSettings();
  const { opening, source } = view;
  const repository = useMemo(
    () => new ClioRepository(new SavedViewTransport(view, store, archive!)),
    [archive, store, view],
  );
  const [frame] = useState<SavedPageFrame>(() => {
    // How the person had left it, which the page reads as it starts.
    if (view.memory !== undefined)
      rememberView(memoryKey(connectionScope(settings), opening, source), view.memory);
    return {
      document: savedPageDocument(),
      settings: { settings: view.settings },
      start: async () =>
        savedPageStart(
          view.entry,
          await Promise.all(
            view.page.map(async ({ path, type, piece }) => ({
              path,
              type,
              bytes: await store.loadBytesPiece(piece),
            })),
          ),
        ),
    };
  });
  const label = opening.file?.name ?? opening.title;
  const savedAt = formatDateTime(view.saved_at);
  const target = useMemo(
    () => ({
      workspaceId: opening.workspace_id,
      view: opening.view,
      placement: opening.placement,
      sessionId: opening.session_id,
      file: source,
    }),
    [opening, source],
  );
  return (
    <RepositoryOverrideProvider repository={repository}>
      <ViewTabFrame
        label={label}
        plugin={opening.view.split('/')[0]!}
        pluginTitle={opening.plugin_title}
      >
        <div className="flex h-full min-h-0 flex-col">
          <p
            className="shrink-0 border-b border-border px-3 py-1.5 text-xs text-muted-foreground"
            data-slot="saved-copy"
          >
            {t`Saved copy from ${savedAt}. It has what the view showed then. Saving, tools and anything live work only in ${vocab.product}.`}
          </p>
          <div className="min-h-0 flex-1">
            <SavedPage.Provider value={frame}>
              <OpenView onRecheck={nothing} opening={opening} target={target} />
            </SavedPage.Provider>
          </div>
        </div>
      </ViewTabFrame>
    </RepositoryOverrideProvider>
  );
}
