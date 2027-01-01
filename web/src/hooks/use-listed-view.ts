import { useQuery } from '@tanstack/react-query';
import type { ViewTarget } from '@/components/clio/plugin-view/use-view-opening';
import { useOfferedPluginTabs } from '@/hooks/use-offered-plugin-tabs';
import { usePluginPagesQuery } from '@/lib/a2ui/plugin-pages';
import { pluginViewersQuery } from '@/lib/plugin-viewers-query';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

export interface ListedView {
  /** Whether the list has the view; `undefined` until it was read. */
  listed: boolean | undefined;
  /** When the list was read last. */
  readAt: number;
}

/**
 * What the list that has a view's own button says of it: the tabs of its conversation, the pages
 * of the left bar, or the viewers of **Open with**. A page that is open follows the same list, so
 * it cannot stay when its button is gone.
 */
export function useListedView({ placement, sessionId, view, workspaceId }: ViewTarget): ListedView {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  // Before the conversation begins the strip closes a tab that left its list.
  const inConversation = placement === 'tab' ? (sessionId ?? '') : '';
  const tabs = useOfferedPluginTabs(inConversation, workspaceId, undefined);
  const pages = usePluginPagesQuery(placement === 'page');
  const viewers = useQuery({
    ...pluginViewersQuery(repository, connectionScope(settings), workspaceId, sessionId ?? ''),
    enabled: placement === 'viewer',
  });
  if (placement === 'tab')
    return { listed: tabs.offered?.some(({ id }) => id === view), readAt: tabs.readAt };
  if (placement === 'page') {
    // The list kept from the last visit is no word on what there is now.
    const known = pages.isPlaceholderData ? undefined : pages.data;
    return { listed: known?.some(({ id }) => id === view), readAt: pages.dataUpdatedAt };
  }
  return {
    listed: viewers.data?.viewers.some(({ id }) => id === view),
    readAt: viewers.dataUpdatedAt,
  };
}
