import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PluginPage } from '@clio/core/v3';
import { useRepository } from '@/hooks/use-repository';
import { localizedPluginPageTitle } from '@/lib/a2ui/plugin-pages';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { usePluginTabPlace } from '@/lib/a2ui/plugin-tab-place';
import { useLiveStore } from '@/store/live-store';
import { StateView } from '@clio/view-kit/react/state-view';
import type { WorkbenchTab } from '../workbench-shared';
import { PageQuestions } from './page-questions';
import { PluginView } from './plugin-view';
import { ViewTabFrame } from './view-tab-frame';
import { ph, t } from '@lingui/core/macro';

/** A plugin's own page as a tab of a conversation. */
export function PluginPageTab({ tab }: { tab: Extract<WorkbenchTab, { kind: 'plugin' }> }) {
  const { draft, label, plugin, pluginTitle = '', tabId } = tab;
  const sessionId = draft ? null : tab.sessionId;
  const workspaceId = useLiveStore((state) =>
    draft ? draft.workspaceId : state.entities.sessions[tab.sessionId]?.workspace_id,
  );
  const place = usePluginTabPlace((state) => state.places[tab.id]);
  return (
    <ViewTabFrame label={label} plugin={plugin} pluginTitle={pluginTitle}>
      {workspaceId ? (
        <TabView
          label={label}
          place={place}
          sessionId={sessionId}
          view={tabId}
          workspaceId={workspaceId}
        />
      ) : (
        <StateView kind="loading" size="viewer" title={t`Opening ${ph({ label })}`} />
      )}
    </ViewTabFrame>
  );
}

function TabView({
  label,
  place,
  placement = 'tab',
  sessionId,
  view,
  workspaceId,
}: {
  label: string;
  place?: { locator: string; at: number };
  placement?: 'tab' | 'page';
  /** `null` before the conversation begins: the tab acts for the workspace. */
  sessionId: string | null;
  view: string;
  workspaceId: string;
}) {
  const target = useMemo(
    () => ({ workspaceId, view, placement, sessionId, file: null }),
    [placement, sessionId, view, workspaceId],
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      {sessionId ? (
        <PageQuestions leftBar={placement === 'page'} sessionId={sessionId} view={view} />
      ) : null}
      <div className="min-h-0 flex-1">
        <PluginView locator={place?.locator} locatorAt={place?.at} target={target} title={label} />
      </div>
    </div>
  );
}

/** A plugin's own page in the left bar, in the context CLIO keeps for it. */
export function PluginLeftBarPage({ page }: { page: PluginPage }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const label = localizedPluginPageTitle(page);
  const context = useQuery({
    queryKey: ['plugin-view-page', connectionScope(settings), page.id],
    queryFn: async () => {
      const { context_session_id: sessionId } = await repository.openPluginPage(page.id);
      const session = await repository.session(sessionId, '');
      return { sessionId, workspaceId: session.workspace_id };
    },
    gcTime: 0,
    retry: false,
  });
  return (
    <ViewTabFrame label={label} plugin={page.plugin} pluginTitle={page.plugin_title}>
      {context.data ? (
        <TabView label={label} placement="page" view={page.id} {...context.data} />
      ) : (
        <StateView
          action={
            context.isError ? { label: t`Retry`, onClick: () => void context.refetch() } : undefined
          }
          detail={context.error?.message}
          kind={context.isError ? 'error' : 'loading'}
          size="viewer"
          title={
            context.isError ? t`${ph({ label })} could not be opened` : t`Opening ${ph({ label })}`
          }
        />
      )}
    </ViewTabFrame>
  );
}
