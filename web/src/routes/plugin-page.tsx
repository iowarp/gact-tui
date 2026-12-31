import { useEffect } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CpuIcon } from 'lucide-react';
import { useSchool } from '@/lib/school/context';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { ClioAppShell } from '@/components/clio/app-shell';
import { ComputePageView } from '@/components/clio/compute-page-view';
import { PluginPageView } from '@/components/clio/plugin-page-view';
import { HeaderIconButton } from '@/components/clio/primitives/icon-button';
import { StateView } from '@/components/clio/primitives/state-view';
import { RunsNavigation } from '@/components/clio/runs-navigation';
import { useRepository } from '@/hooks/use-repository';
import {
  localizedPluginPageTitle,
  pluginPagesQueryKey,
  usePluginPagesQuery,
} from '@/lib/a2ui/plugin-pages';
import { PluginTabIcon } from '@/lib/a2ui/plugin-tab-icons';
import { openPluginPage, usePluginPageState } from '@/lib/a2ui/plugin-tab-store';
import { connectionScope } from '@/lib/connection-scope';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { returnRouteFromState, workspaceIdFromRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ph, t } from '@lingui/core/macro';

function ReloadPage({ pageId, label }: { pageId: string; label: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const state = usePluginPageState(pageId, scope);
  const stillWaiting = state?.status === 'loading' && state.stillWaiting;
  return (
    <HeaderIconButton
      disabled={state?.status === 'loading' && !stillWaiting}
      icon={<RefreshIcon />}
      label={t`Reload ${ph({ label })}`}
      onClick={() => void openPluginPage(repository, pageId, { retry: stillWaiting, scope })}
    />
  );
}

/**
 * A plugin's own page (`/plugins/:plugin/:page`), opened from its left-bar
 * entry: the left bar beside it, the plugin's surfaces filling the main area.
 */
export function PluginPageRoute() {
  const location = useLocation();
  const { settings } = useConnectionSettings();
  const { plugin = '', page: pageName = '' } = useParams();
  const isCompute =
    location.pathname === '/compute' ||
    (plugin === 'clio-relay' && pageName === 'compute');
  const school = useSchool();
  const inPractice = usePracticeLayer();
  useEffect(() => {
    if (inPractice) return;
    if (isCompute) {
      school.offer('relay');
    }
  }, [inPractice, isCompute, school]);
  const queryClient = useQueryClient();
  const pages = usePluginPagesQuery();
  const page = pages.data?.find((entry) =>
    isCompute
      ? entry.plugin === 'clio-relay' && entry.page === 'compute'
      : entry.plugin === plugin && entry.page === pageName,
  );
  const pagesUpdateCount =
    queryClient.getQueryState(pluginPagesQueryKey(connectionScope(settings)))?.dataUpdateCount ??
    0;
  const pagesLoading =
    pages.isPending ||
    pages.isPlaceholderData ||
    ((pages.data?.length ?? 0) === 0 && pagesUpdateCount < 30);
  const workspaceId =
    workspaceIdFromRoute(
      returnRouteFromState(location.state, settings.endpoint, connectionScope(settings)),
    ) ?? '';
  const label = isCompute ? t`Compute` : page ? localizedPluginPageTitle(page) : '';
  return (
    <ClioAppShell
      contextBar={
        <h1 className="flex min-w-0 items-center gap-1.5 text-ui font-semibold whitespace-nowrap text-foreground">
          {isCompute ? (
            <CpuIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          ) : page ? (
            <PluginTabIcon className="size-3.5 shrink-0 text-muted-foreground" name={page.icon} />
          ) : null}
          <span className="min-w-0 truncate">{label}</span>
        </h1>
      }
      navigation={<RunsNavigation workspaceId={workspaceId} />}
      statusStrip={null}
      toolbarActions={!isCompute && page && page.content !== 'page' ? <ReloadPage label={label} pageId={page.id} /> : undefined}
      workbench={null}
    >
      {isCompute ? (
        <ComputePageView page={page} pagesLoading={pagesLoading} />
      ) : page ? (
        <PluginPageView key={page.id} page={page} />
      ) : pagesLoading ? (
        <StateView kind="loading" size="viewer" title={t`Opening the page`} />
      ) : (
        <StateView
          detail={t`The plugin that added this page may have been removed.`}
          kind="unavailable"
          size="viewer"
          title={t`This page is not available`}
        />
      )}
    </ClioAppShell>
  );
}
