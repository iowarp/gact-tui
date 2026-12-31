import { useQuery } from '@tanstack/react-query';
import type { PluginTabTarget } from '@/components/clio/workbench-shared';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';

/** The tab of the conversation's plugins that links of `scheme` open. */
export function usePluginLinkTab(sessionId: string, scheme: string): PluginTabTarget | undefined {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const { data } = useQuery({
    queryKey: ['plugin-tabs', connectionScope(settings), sessionId],
    queryFn: ({ signal }) => repository.pluginTabs(sessionId, signal),
    enabled: Boolean(sessionId),
    retry: false,
    staleTime: 30_000,
  });
  const row = data?.find(
    (tab) =>
      tab.content === 'page' &&
      tab.available &&
      Array.isArray(tab.links) &&
      tab.links.includes(scheme),
  );
  return row
    ? {
        label: row.title,
        sessionId,
        tabId: row.id,
        plugin: row.plugin,
        pluginTitle: row.plugin_title,
        icon: row.icon,
        page: true,
      }
    : undefined;
}
