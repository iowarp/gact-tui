import type { WorkspaceReference } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_STALE_TIME_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * `@run.h5::/entry/data` names one object inside an HDF5 file: the silx/NeXus
 * file-plus-object form (a single `:` would clash with Windows paths). The
 * reference id carries it as is, and the service resolves the object inside the
 * workspace (clio-agent `gact/context_reference_hdf5.py`).
 */
export const HDF5_LOCATOR_SEPARATOR = '::';
// NetCDF-4 files are HDF5 files; a classic NetCDF file fails the drill with the reader's reason.
const HDF5_EXTENSIONS = ['h5', 'hdf5', 'he5', 'nxs', 'nc', 'nc4'];
const HDF5_MEDIA_TYPE = 'application/x-hdf5';

export function isHdf5File(path: string): boolean {
  return HDF5_EXTENSIONS.includes(path.split('.').at(-1)?.toLowerCase() ?? '');
}

/** The file, the group being listed and the typed filter of a `file::/group/fil` mention. */
export interface Hdf5Mention {
  file: string;
  group: string;
  filter: string;
}

export function parseHdf5Mention(query: string): Hdf5Mention | undefined {
  const at = query.indexOf(HDF5_LOCATOR_SEPARATOR);
  if (at <= 0) return undefined;
  const file = query.slice(0, at);
  const inner = query.slice(at + HDF5_LOCATOR_SEPARATOR.length) || '/';
  if (!isHdf5File(file) || !inner.startsWith('/')) return undefined;
  const slash = inner.lastIndexOf('/');
  return { file, group: inner.slice(0, slash) || '/', filter: inner.slice(slash + 1) };
}

/** The mention text that lists a row's contents, or undefined when the row is not a container. */
export function hdf5DrillQuery(reference: WorkspaceReference): string | undefined {
  if (reference.kind !== 'workspace_file') return undefined;
  if (reference.navigation['hdf5_kind'] === 'group') return `${reference.id}/`;
  if (!reference.id.includes(HDF5_LOCATOR_SEPARATOR) && isHdf5File(reference.id)) {
    return `${reference.id}${HDF5_LOCATOR_SEPARATOR}/`;
  }
  return undefined;
}

/** The mention text one level up: the parent group, or the file itself in the workspace list. */
export function hdf5UpQuery(mention: Hdf5Mention): string {
  if (mention.group === '/') return mention.file;
  const parent = mention.group.slice(0, mention.group.lastIndexOf('/'));
  return `${mention.file}${HDF5_LOCATOR_SEPARATOR}${parent}/`;
}

/** The reference to one object inside an HDF5 file, selected in a viewer. */
export function hdf5ObjectReference(
  file: string,
  locator: string,
  detail: string,
): WorkspaceReference {
  const name = file.split('/').at(-1) ?? file;
  return {
    kind: 'workspace_file',
    id: `${file}${HDF5_LOCATOR_SEPARATOR}${locator}`,
    label: `${name} › ${locator}`,
    detail,
    media_type: HDF5_MEDIA_TYPE,
    revision: '',
    navigation: { path: file, locator },
  };
}

/**
 * The objects in the group a `file::/group/fil` mention points at, whose name has the text after
 * its last `/` in it. The service lists them; links never leave the workspace.
 */
export function useHdf5ReferenceRows(workspaceId: string, query: string) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const mention = parseHdf5Mention(query);
  const file = mention?.file;
  const group = mention?.group;
  const typed = mention?.filter ?? '';
  const listing = useQuery({
    enabled: Boolean(workspaceId && mention),
    queryKey: queryKeys.key(
      'hdf5-reference-rows',
      settings.endpoint,
      workspaceId,
      file ?? '',
      group ?? '',
      typed,
    ),
    queryFn: ({ signal }) => {
      const inside = `${group === '/' ? '' : group}/${typed}`;
      const q = `${file}${HDF5_LOCATOR_SEPARATOR}${inside}`;
      return repository.workspaceReferences(workspaceId, { q }, signal);
    },
    // While the next letter's rows are read, the group's last ones stay, narrowed below.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === file && previousQuery?.queryKey[4] === group
        ? previous
        : undefined,
    staleTime: QUERY_STALE_TIME_MS,
  });
  // Stable across renders: the menu reports its rows to the composer from an effect.
  const rows = useMemo(() => {
    if (file === undefined) return [];
    const wanted = typed.toLocaleLowerCase();
    return (listing.data ?? []).filter(({ navigation }) =>
      String(navigation['locator']).split('/').at(-1)!.toLocaleLowerCase().includes(wanted),
    );
  }, [file, listing.data, typed]);
  return { mention, rows, listing };
}
