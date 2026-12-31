import type { UnsavedView } from '@clio/core/v3';
import {
  archiveArtifactAt,
  normalizeArchivePath,
  type ArchiveFileInventory,
} from './archive-file-reference';
import type { ArchiveSavedView, ArchiveSnapshot } from './archive-pieces';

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
