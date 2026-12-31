import { matchesFilePattern, type PluginMention, type WorkspaceReference } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { mentionRowsKey } from '@/hooks/use-plugin-mentions';
import { useRepository } from '@/hooks/use-repository';
import { QUERY_STALE_TIME_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * `@run.h5::/entry/data` names a place inside a file, for the types of file a plugin finds places
 * in. A single `:` would clash with Windows paths. The reference id carries it as is; the plugin
 * lists the places and says what the picked one is.
 */
export const PLACE_SEPARATOR = '::';

/** Whether a plugin here finds places in this file. */
export function hasPlaces(path: string, mentions: readonly PluginMention[]): boolean {
  const name = path.split('/').at(-1) ?? path;
  return mentions.some(({ files }) => files.some((pattern) => matchesFilePattern(pattern, name)));
}

/** The file, the level being listed and the typed filter of a `file::/group/fil` mention. */
export interface PlaceMention {
  file: string;
  level: string;
  filter: string;
}

export function parsePlaceMention(
  query: string,
  mentions: readonly PluginMention[],
): PlaceMention | undefined {
  const at = query.indexOf(PLACE_SEPARATOR);
  if (at <= 0) return undefined;
  const file = query.slice(0, at);
  if (!hasPlaces(file, mentions)) return undefined;
  const inner = query.slice(at + PLACE_SEPARATOR.length) || '/';
  const slash = inner.lastIndexOf('/');
  return { file, level: inner.slice(0, Math.max(slash, 0)) || '/', filter: inner.slice(slash + 1) };
}

/** The mention text that lists what is inside a row, or undefined when nothing is. */
export function placeDrillQuery(
  reference: WorkspaceReference,
  mentions: readonly PluginMention[],
): string | undefined {
  if (reference.kind !== 'workspace_file') return undefined;
  if (reference.navigation['inside']) return `${reference.id}/`;
  if (!reference.navigation['locator'] && hasPlaces(reference.id, mentions)) {
    return `${reference.id}${PLACE_SEPARATOR}/`;
  }
  return undefined;
}

/** The mention text one level up, or the file itself in the workspace list. */
export function placeUpQuery(mention: PlaceMention): string {
  if (mention.level === '/') return mention.file;
  const parent = mention.level.slice(0, mention.level.lastIndexOf('/'));
  return `${mention.file}${PLACE_SEPARATOR}${parent}/`;
}

/** The reference to one place inside a file, selected in a viewer. */
export function placeReference(file: string, locator: string, detail: string): WorkspaceReference {
  const name = file.split('/').at(-1) ?? file;
  return {
    kind: 'workspace_file',
    id: `${file}${PLACE_SEPARATOR}${locator}`,
    label: `${name} › ${locator}`,
    detail,
    media_type: '',
    revision: '',
    navigation: { path: file, locator },
  };
}

/** What the plugin lists for a `file::/group/fil` mention. */
export function usePlaceRows(
  workspaceId: string,
  sessionId: string,
  query: string,
  mentions: readonly PluginMention[],
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const mention = parsePlaceMention(query, mentions);
  const file = mention?.file;
  const typed = mention?.filter ?? '';
  const level = mention?.level === '/' ? '' : (mention?.level ?? '');
  const inside = `${file ?? ''}${PLACE_SEPARATOR}${level}/`;
  const listing = useQuery({
    enabled: Boolean(workspaceId && mention),
    queryKey: mentionRowsKey(settings.endpoint, sessionId, workspaceId, inside, typed),
    queryFn: ({ signal }) =>
      repository.mentionRows(workspaceId, { q: `${inside}${typed}`, sessionId }, signal),
    // While the next letter's rows are read, the level's last ones stay, narrowed below.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[4] === inside ? previous : undefined,
    staleTime: QUERY_STALE_TIME_MS,
  });
  // Stable across renders: the menu reports its rows to the composer from an effect.
  const rows = useMemo(() => {
    if (file === undefined) return [];
    const listed = listing.data?.rows ?? [];
    if (!listing.isPlaceholderData) return listed;
    const wanted = typed.toLocaleLowerCase();
    return listed.filter(({ navigation }) =>
      String(navigation['locator']).split('/').at(-1)!.toLocaleLowerCase().includes(wanted),
    );
  }, [file, listing.data, listing.isPlaceholderData, typed]);
  return { mention, rows, listing, problem: listing.data?.problem };
}
