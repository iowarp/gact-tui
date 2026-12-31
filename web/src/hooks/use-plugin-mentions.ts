import type { MentionRows, PluginMention, WorkspaceReference } from '@clio/core/v3';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

const NO_MENTIONS: readonly PluginMention[] = [];

/** What plugins add to `@` here: a group of the menu each, or the files they find places in. */
export function usePluginMentions(
  workspaceId: string | undefined,
  sessionId: string | undefined,
): readonly PluginMention[] {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return (
    useQuery({
      queryKey: queryKeys.key('mentions', settings.endpoint, sessionId ?? '', workspaceId ?? ''),
      queryFn: ({ signal }) =>
        repository.pluginMentions(workspaceId ?? '', sessionId ?? '', signal),
      enabled: Boolean(workspaceId),
    }).data ?? NO_MENTIONS
  );
}

/** The key of one plugin's list for a typed text. */
export function mentionRowsKey(
  endpoint: string,
  sessionId: string,
  workspaceId: string,
  mention: string,
  text: string,
) {
  return queryKeys.key('mention-rows', endpoint, sessionId, workspaceId, mention, text);
}

/** What a plugin listed for the longest text this one starts with, if it listed any. */
export function listedBefore(
  queryClient: QueryClient,
  endpoint: string,
  sessionId: string,
  workspaceId: string,
  mention: string,
  text: string,
): MentionRows | undefined {
  for (let end = text.length - 1; end >= 0; end -= 1) {
    const key = mentionRowsKey(endpoint, sessionId, workspaceId, mention, text.slice(0, end));
    const listed = queryClient.getQueryData<MentionRows>(key);
    if (listed) return listed;
  }
  return undefined;
}

/**
 * Every item a plugin listed for this conversation while the person typed. A name they typed in
 * full without picking it is found here: the menu searched for exactly that name.
 */
export function listedPluginItems(
  queryClient: QueryClient,
  endpoint: string,
  sessionId: string,
  workspaceId: string,
): WorkspaceReference[] {
  return queryClient
    .getQueriesData<MentionRows>({
      queryKey: queryKeys.key('mention-rows', endpoint, sessionId, workspaceId),
    })
    .flatMap(([, listed]) => listed?.rows ?? [])
    .filter((row) => row.kind === 'plugin_item');
}
