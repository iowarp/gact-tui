import { useQuery } from '@tanstack/react-query';
import type { PluginTab } from '@clio/core/v3';
import {
  pluginTab,
  type DraftTabsAgent,
  type WorkbenchTab,
} from '@/components/clio/workbench-shared';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * The tabs the plugins of a conversation offer, and for a new one (`sessionId` empty) those it will
 * have with the agent chosen for it. A service without them has none.
 */
export function useOfferedPluginTabs(
  sessionId: string,
  workspaceId: string,
  draftAgent: DraftTabsAgent | undefined,
): {
  offered: PluginTab[] | undefined;
  /** When the list was read last. */
  readAt: number;
  tabOf: (offered: PluginTab) => WorkbenchTab;
} {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const draft = sessionId ? undefined : draftAgent;
  const { data: offered, dataUpdatedAt: readAt } = useQuery({
    queryKey: [
      'plugin-tabs',
      scope,
      sessionId,
      ...(draft ? [workspaceId, JSON.stringify(draft)] : []),
    ],
    queryFn: ({ signal }) =>
      draft
        ? repository.draftPluginTabs(workspaceId, draft, signal)
        : repository.pluginTabs(sessionId, signal),
    enabled: Boolean(sessionId || draft),
    retry: false,
    staleTime: 30_000,
  });
  const tabOf = (row: PluginTab) =>
    pluginTab({
      label: row.title,
      sessionId,
      tabId: row.id,
      plugin: row.plugin,
      pluginTitle: row.plugin_title,
      icon: row.icon,
      page: row.content === 'page',
      ...(draft ? { draft: { workspaceId, waits: Boolean(row.needs_conversation) } } : {}),
    });
  return { offered, readAt, tabOf };
}
