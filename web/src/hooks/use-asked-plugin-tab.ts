import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent } from 'react';
import type { ClioWorkbenchOpenRequest } from '@/components/clio/workbench-open-request';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { subscribePluginTabAsked } from '@/lib/plugin-updates';
import { useConnectionSettings } from '@/providers/connection-provider';

/** How long a tab is waited for. One listed later does not take the panel by surprise. */
const WAIT_MS = 60_000;
const LOOK_EVERY_MS = 1_000;

/**
 * Opens the workbench at a plugin's tab once the conversation lists it: the one the agent just
 * made here, or one asked for in the notice about a plugin.
 */
export function useAskedPluginTab(
  sessionId: string,
  reveal: (request: ClioWorkbenchOpenRequest, options?: { byAgent?: boolean }) => void,
): void {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const listed = useEffectEvent(async (tabId: string) => {
    const tabs = await queryClient.fetchQuery({
      queryKey: ['plugin-tabs', scope, sessionId],
      queryFn: ({ signal }) => repository.pluginTabs(sessionId, signal),
      staleTime: 0,
    });
    return tabs.find(({ id }) => id === tabId);
  });
  const show = useEffectEvent(reveal);
  useEffect(() => {
    let left = false;
    const open = async (tabId: string, byAgent?: boolean) => {
      const until = Date.now() + WAIT_MS;
      while (!left && Date.now() < until) {
        // A list that cannot be read now is read again; the strip says what is wrong with it.
        const offered = await listed(tabId).catch(() => undefined);
        if (left) return;
        if (offered) {
          const { title: label, plugin, plugin_title: pluginTitle, icon, content } = offered;
          const page = content === 'page';
          show(
            {
              kind: 'plugin-tab',
              tab: { label, sessionId, tabId, plugin, pluginTitle, icon, page },
            },
            { byAgent },
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
      }
    };
    const unsubscribe = subscribePluginTabAsked((asked) => {
      if (asked.sessionId === sessionId) void open(asked.tabId, asked.byAgent);
    });
    return () => {
      left = true;
      unsubscribe();
    };
  }, [scope, sessionId]);
}
