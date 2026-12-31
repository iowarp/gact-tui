import type { InfrastructureInventory, SavedServer } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ActivityIcon, CpuIcon, HardDriveIcon, HistoryIcon, ServerIcon } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useEffectivePolicy, useTelemetryStatus } from '@/hooks/use-policy-telemetry';
import { useProviderGroups } from '@/hooks/use-provider-groups';
import { useSavedServers } from '@/hooks/use-saved-servers';
import { useConnectionSettings } from '@/providers/connection-provider';
import { Button } from '@clio/view-kit/react/button';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import type { SshHost } from '@/lib/ssh-hosts';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { cn } from '@clio/view-kit/react/cn';
import { BrandIcon } from './brand-icon';
import { agentIdentity } from './connection-names';
import { FoundationRow } from './infrastructure-foundation-row';
import {
  computerBrief,
  siteDetail,
  useComputerFacts,
  useHealthAttention,
  useRelayCompute,
} from './infrastructure-overview-data';
import {
  OpenLink,
  OverviewActivity,
  OverviewClusters,
  OverviewComputers,
  OverviewModels,
  OverviewRunning,
  OverviewSection,
  OverviewStorage,
} from './infrastructure-overview-sections';
import { InfraList, InfraRow, type InfraStatus } from './infrastructure-row';
import { OverviewRuntimePackages } from './infrastructure-runtime-packages';
import { InfraTabActions } from './infrastructure-tab-actions';
import { InfrastructureTopology, type MapProvider, type MapSite } from './infrastructure-topology';
import type { ProviderGroup } from './model-picker-model';
import { providerGroupStatus } from './model-picker-model';
import { organizationDisplayName } from './policy-display-labels';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { StateView } from '@clio/view-kit/react/state-view';
import { ph, t } from '@lingui/core/macro';

const MORE = [
  {
    to: '/infrastructure/agent',
    label: t`Manage computers`,
    short: t`Computers`,
    icon: ServerIcon,
  },
  {
    to: '/infrastructure/models',
    label: t`Models & storage`,
    short: t`Models`,
    icon: HardDriveIcon,
  },
  {
    to: '/infrastructure/activity',
    label: t`View activity`,
    short: t`Activity`,
    icon: HistoryIcon,
  },
] as const;

/** The health row that names the document tools; shown in the setup list, not under attention. */
const DOCUMENT_TOOLS = 'managed_packages';

/**
 * The person's picture of their compute and the place they act from: what
 * needs attention, the live map of what connects to what beside the setup
 * rows, then computers, clusters, what runs now, models, storage and recent
 * activity. Every empty part names its next step with a real action.
 */
export function InfrastructureOverview({
  data,
  targetId,
  onReconnect,
  onConnectComputer,
  reconnecting = false,
  reconnectError,
}: {
  data: InfrastructureInventory;
  /** The selected computer; Inspect again re-reads its capabilities too. */
  targetId: string;
  /** Reconnect a computer that needs sign-in, from its node on the map or its row. */
  onReconnect?: (host: SshHost) => Promise<unknown>;
  /** Add a computer over SSH; absent outside the Desktop app. */
  onConnectComputer?: (host: SshHost) => Promise<unknown>;
  reconnecting?: boolean;
  reconnectError?: string;
}) {
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const { servers } = useSavedServers();
  const { configuration, groups } = useProviderGroups();
  const { health, attention } = useHealthAttention();
  const effectivePolicy = useEffectivePolicy();
  const telemetryStatus = useTelemetryStatus();
  const relay = useRelayCompute();
  const facts = useComputerFacts(data.targets);
  const queryClient = useQueryClient();
  const inspect = useMutation({
    mutationFn: () =>
      Promise.all([
        queryClient.refetchQueries({
          queryKey: ['infrastructure-inventory', settings.endpoint],
          exact: true,
        }),
        queryClient.refetchQueries({
          queryKey: ['managed-service-catalog', settings.endpoint, targetId],
          exact: true,
        }),
        servers.refetch(),
        health.refetch(),
        relay.sites.refetch(),
      ]),
  });
  const activeId = configuration.data?.provider_id;
  const activeGroup = activeId ? groups.find((group) => group.id === activeId) : undefined;
  // With no default provider saved, a signed-in provider still answers: the
  // person picks its model when a conversation starts.
  const readyGroups = groups.filter((group) => group.health === 'healthy');
  const inference = inferenceRow(
    servers.data,
    Boolean(servers.error),
    activeGroup,
    configuration.data?.model,
    readyGroups,
  );
  const agent = agentDetail(settings.label, settings.endpoint, settings.location);
  const documentTools = health.data?.integrations.find(
    (integration) => integration.name === DOCUMENT_TOOLS,
  );
  const needs = attention.filter((integration) => integration.name !== DOCUMENT_TOOLS);
  const noModel =
    !configuration.isLoading &&
    !servers.isLoading &&
    !servers.error &&
    !activeGroup &&
    !readyGroups.length &&
    !servers.data?.length;
  const factBriefs = new Map([...facts].map(([id, row]) => [id, computerBrief(row)]));
  const mapGroup = activeGroup ?? readyGroups[0];
  const provider: MapProvider | null | undefined = configuration.isLoading
    ? undefined
    : mapGroup
      ? {
          id: mapGroup.id,
          name: activeGroup ? activeGroup.name : readyGroups.map((group) => group.name).join(', '),
          model: activeGroup ? configuration.data?.model : undefined,
          status: providerGroupStatus(mapGroup).label,
          ready: mapGroup.health === 'healthy',
        }
      : null;
  const sites: MapSite[] = relay.rows.map(({ site, active }) => ({
    id: site.id,
    name: site.name,
    detail: siteDetail(site) || site.address,
    active: active.length,
  }));
  return (
    <div className="@container/overview flex min-w-0 flex-1 flex-col gap-5 pt-1 pb-6">
      <InfraTabActions>
        <IconButton
          aria-busy={inspect.isPending || undefined}
          disabled={inspect.isPending}
          icon={<RefreshIcon className={cn(inspect.isPending && 'motion-safe:animate-spin')} />}
          label={t`Inspect again`}
          onClick={() => inspect.mutate()}
        />
      </InfraTabActions>
      {needs.length ? (
        <OverviewSection slot="attention" title={t`Needs attention`}>
          <InfraList label={t`Needs attention`}>
            {needs.map((integration) => (
              <FoundationRow integration={integration} key={integration.name} />
            ))}
          </InfraList>
        </OverviewSection>
      ) : null}
      <div className="grid min-w-0 gap-5 @[1100px]/overview:grid-cols-[minmax(0,1.7fr)_minmax(340px,1fr)]">
        {/* The map shows once whole titles and on-edge labels fit; below that, Your setup says the same. */}
        <InfrastructureTopology
          agentLabel={agent}
          agentRoute={
            settings.infrastructure?.targetId && settings.infrastructure.targetId !== 'local'
              ? 'SSH'
              : 'Direct'
          }
          className="hidden min-w-0 flex-col self-start rounded-lg border border-border @[640px]/overview:flex"
          client={inTauri() ? t`Desktop app` : t`Browser`}
          data={data}
          facts={factBriefs}
          provider={provider}
          reconnecting={reconnecting}
          sites={relay.installed ? sites : []}
          onReconnect={onReconnect}
        />
        <div className="flex min-w-0 flex-col">
          <OverviewSection slot="setup" title={t`Your setup`}>
            <InfraList label={t`Your setup`} meta={110} status={120}>
              <InfraRow
                className="cursor-pointer"
                description={named(t`Sessions and tools run here.`)}
                icon={<BrandIcon className="size-4" />}
                meta={agent}
                onClick={() => navigate('/infrastructure/agent')}
                primaryAction={<OpenLink label={t`Open Agent`} to="/infrastructure/agent" />}
                status={{ tone: 'success', label: t`Connected` }}
                title={named(t`Agent`)}
              />
              <InfraRow
                className="cursor-pointer"
                description={named(inference.description)}
                icon={<CpuIcon />}
                meta={inference.meta}
                onClick={() => navigate(inference.to)}
                primaryAction={<OpenLink label={t`Open Inference`} to={inference.to} />}
                details={
                  noModel ? (
                    <div className="flex">
                      <Button asChild size="compact" variant="outline">
                        <Link to="/settings/providers">{t`Connect a model`}</Link>
                      </Button>
                    </div>
                  ) : undefined
                }
                status={inference.status}
                title={named(t`Inference`)}
              />
              <InfraRow
                className="cursor-pointer"
                description={named(
                  effectivePolicy.data?.managed
                    ? t`Managed by ${ph({ org: organizationDisplayName(effectivePolicy.data.envelope?.profile) })}`
                    : t`Not managed`,
                )}
                icon={<ActivityIcon />}
                meta={telemetryStatus.data?.otel_enabled ? t`Summary only` : t`Local only`}
                onClick={() => navigate('/infrastructure/telemetry')}
                primaryAction={
                  <OpenLink label={t`Open Telemetry`} to="/infrastructure/telemetry" />
                }
                status={
                  telemetryStatus.data?.last_export_error
                    ? { tone: 'error', label: t`Send failed` }
                    : telemetryStatus.data?.otel_enabled
                      ? { tone: 'success', label: t`On` }
                      : { tone: 'inactive', label: t`Off` }
                }
                title={named(t`Telemetry`)}
              />
              {documentTools ? <FoundationRow integration={documentTools} /> : null}
            </InfraList>
          </OverviewSection>
          {servers.error ? (
            <StateView
              kind="error"
              size="row"
              title={t`Saved model servers could not load`}
              detail={servers.error.message}
              action={{ label: t`Retry`, onClick: () => void servers.refetch() }}
            />
          ) : null}
          {reconnectError ? (
            <StateView
              kind="error"
              size="row"
              title={t`Could not connect this computer`}
              detail={reconnectError}
            />
          ) : null}
          <nav
            aria-label={t`More infrastructure`}
            className="flex min-w-0 flex-wrap items-center gap-1.5 px-0.5 pt-2 pb-1"
          >
            {MORE.map(({ to, label, short, icon: Icon }) => (
              <Button
                asChild
                className="shrink-0 gap-1.5 text-foreground [&_svg]:size-3.5"
                key={to}
                size="compact"
                variant="ghost"
              >
                {/* A phone-width overview names each link by its place; the links wrap
                    rather than clip. */}
                <Link aria-label={label} to={to}>
                  <Icon aria-hidden="true" />
                  <span className="@max-[440px]/overview:hidden">{label}</span>
                  <span className="hidden @max-[440px]/overview:inline">{short}</span>
                </Link>
              </Button>
            ))}
          </nav>
        </div>
      </div>
      <div className="grid min-w-0 items-start gap-x-6 gap-y-5 @[760px]/overview:grid-cols-2 @[1320px]/overview:grid-cols-3">
        <OverviewComputers
          data={data}
          error={reconnectError}
          facts={facts}
          onConnectComputer={onConnectComputer}
          pending={reconnecting}
        />
        <OverviewClusters
          failed={relay.sites.isError}
          installed={relay.installed}
          loading={relay.sites.isLoading}
          rows={relay.rows}
          trusted={Boolean(relay.sites.data?.trusted)}
        />
        <OverviewRunning clusterJobs={relay.active} />
        <OverviewModels />
        <OverviewStorage data={data} />
        <OverviewRuntimePackages />
        <OverviewActivity data={data} />
      </div>
    </div>
  );
}

/**
 * Inference in words: the provider the agent answers with, then the saved
 * model servers, how many answered their last check and which.
 */
function inferenceRow(
  servers: SavedServer[] | undefined,
  failed: boolean,
  provider: ProviderGroup | undefined,
  model: string | undefined,
  ready: readonly ProviderGroup[],
): { status: InfraStatus; meta?: string; description: string; to: string } {
  const serverNames = [...new Set((servers ?? []).map((row) => row.label))].join(', ');
  if (!provider && ready[0])
    return {
      status: { tone: 'success', label: providerGroupStatus(ready[0]).label },
      meta: ready.map((group) => group.name).join(', '),
      description: [t`Pick a model when you start a conversation.`, serverNames]
        .filter(Boolean)
        .join(', '),
      to: '/settings/providers',
    };
  if (provider) {
    const status = providerGroupStatus(provider);
    const tone: InfraStatus['tone'] =
      provider.health === 'healthy'
        ? 'success'
        : provider.health === 'checking'
          ? 'running'
          : provider.health === 'setup'
            ? 'waiting'
            : 'error';
    return {
      status: { tone, label: status.label },
      meta: provider.name,
      description: [model ? t`Answers with ${model}` : provider.name, serverNames]
        .filter(Boolean)
        .join(', '),
      to: `/settings/providers?provider=${encodeURIComponent(provider.id)}`,
    };
  }
  const description = t`Connect an API or a model server on any host.`;
  const to = '/infrastructure/services';
  if (failed) return { status: { tone: 'error', label: t`Could not load` }, description, to };
  if (!servers) return { status: { tone: 'running', label: t`Loading` }, description, to };
  if (!servers.length)
    return {
      status: { tone: 'idle', label: t`None connected` },
      description,
      to: '/settings/providers',
    };
  const reachable = servers.filter((server) => server.check?.reachable);
  const meta = [...new Set((reachable.length ? reachable : servers).map((row) => row.label))].join(
    ', ',
  );
  if (reachable.length)
    return {
      status: { tone: 'success', label: t`${ph({ count: reachable.length })} connected` },
      meta,
      description,
      to,
    };
  if (servers.some((server) => server.check))
    return { status: { tone: 'warning', label: t`Not reachable` }, meta, description, to };
  return { status: { tone: 'idle', label: t`Not checked` }, meta, description, to };
}

/** The agent row names the computer it runs on: its given name, or its host, never a URL. */
function agentDetail(label: string | undefined, endpoint: string, location?: string): string {
  const identity = agentIdentity(endpoint, label, location);
  return identity.defaultLocalName ? t`This computer` : identity.name;
}

/** Row text that keeps its full wording on hover when it is cut short. */
function named(text: string) {
  return <span>{text}</span>;
}
