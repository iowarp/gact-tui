import type {
  ActiveSessionActivity,
  InfrastructureInventory,
  InfrastructureTarget,
  TargetFacts,
} from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import {
  ActivityIcon,
  ChevronRightIcon,
  DatabaseIcon,
  HardDriveIcon,
  MessageSquareIcon,
  NetworkIcon,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@clio/view-kit/react/button';
import { Dialog } from '@clio/view-kit/react/dialog';
import { useAllJobs } from '@/hooks/use-job-snapshots';
import { useProviderGroups } from '@/hooks/use-provider-groups';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { formatBytes } from '@clio/view-kit/react/format';
import { AddIcon } from '@clio/view-kit/react/icon-vocabulary';
import type { SshHost } from '@/lib/ssh-hosts';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ComputeJobRow } from './compute-job-components';
import { activityHistory, activityHosts, activityStateLabel } from './infrastructure-activity-model';
import { InfrastructureActivityRow } from './infrastructure-activity-row';
import { connectionStatus } from './infrastructure-connection-status';
import { ComputerRow } from './infrastructure-hosts';
import { InfrastructureJobCards } from './infrastructure-jobs';
import {
  computerSummary,
  reachable,
  siteDetail,
  useActiveSessions,
  type RelaySite,
} from './infrastructure-overview-data';
import {
  INFRA_WRAPPED_TEXT,
  InfraList,
  InfraProgress,
  InfraRow,
  type InfraStatus,
} from './infrastructure-row';
import { ComputerConnectionContent } from './managed-service-host-selector';
import type { ProviderGroup } from './model-picker-model';
import { providerGroupStatus } from './model-picker-model';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ListGroupLabel } from './primitives/list-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { ProviderLogoMark } from './provider-logo-mark';
import { plural, ph, t } from '@lingui/core/macro';

/** One Overview card: a named group with its next step beside the name. */
export function OverviewSection({
  title,
  action,
  className,
  children,
  slot,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
  slot: string;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn('flex min-w-0 flex-col', INFRA_WRAPPED_TEXT, className)}
      data-slot={`overview-${slot}`}
    >
      <ListGroupLabel action={action} id={id} wrap>
        {title}
      </ListGroupLabel>
      {children}
    </section>
  );
}

/** Compute, filtered to one cluster's jobs. */
const siteRoute = (id: string) => `/compute?site=${encodeURIComponent(id)}`;

/** A quiet text button beside a section's name: "Add a computer", "View all". */
export function SectionAction({
  label,
  icon,
  to,
  onClick,
}: {
  label: string;
  icon?: ReactNode;
  to?: string;
  onClick?: () => void;
}) {
  const className =
    'h-6 gap-1 px-1.5 text-meta font-normal text-muted-foreground hover:bg-hover hover:text-foreground [&_svg]:size-3.5';
  return to ? (
    <Button asChild className={className} size="xs" variant="ghost">
      <Link to={to}>
        {icon}
        {label}
      </Link>
    </Button>
  ) : (
    <Button className={className} onClick={onClick} size="xs" type="button" variant="ghost">
      {icon}
      {label}
    </Button>
  );
}

/** A row's pinned arrow: opens the page that manages it, named on hover. */
export function OpenLink({ label, to }: { label: string; to: string }) {
  return (
    <NamedTooltip label={label}>
      <Button
        asChild
        className="rounded-[5px] text-muted-foreground hover:bg-hover hover:text-foreground"
        size="icon-xs"
        variant="ghost"
      >
        <Link aria-label={label} onClick={(event) => event.stopPropagation()} to={to}>
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        </Link>
      </Button>
    </NamedTooltip>
  );
}

/** Row text that keeps its full wording on hover when it is cut short. */
function named(text: string) {
  return <span>{text}</span>;
}

function sshHost(host: InfrastructureTarget): SshHost {
  return {
    id: host.id,
    label: host.label,
    profile: host.ssh?.profile,
    host: host.ssh?.host,
    user: host.ssh?.user,
    port: host.ssh?.port ?? 22,
    jumpHosts: host.ssh?.jump_hosts,
    identityFile: host.ssh?.identity_file,
    platform: host.ssh?.platform,
    installRoot: host.install_root,
  };
}

/**
 * Every computer the agent runs work on, with what it has. Opening one shows
 * its inspected facts; with only this computer, the next step is adding one.
 */
export function OverviewComputers({
  data,
  facts,
  onConnectComputer,
  pending = false,
  error,
}: {
  data: InfrastructureInventory;
  facts: ReadonlyMap<string, TargetFacts>;
  onConnectComputer?: (host: SshHost) => Promise<unknown>;
  pending?: boolean;
  error?: string;
}) {
  const navigate = useNavigate();
  const [connectOpen, setConnectOpen] = useState(false);
  const computers = data.targets.filter((host) => host.kind !== 'direct');
  const remote = computers.filter((host) => host.kind !== 'local');
  const add = () =>
    onConnectComputer ? setConnectOpen(true) : navigate('/infrastructure/agent');
  return (
    <OverviewSection
      action={
        remote.length ? (
          <SectionAction icon={<AddIcon />} label={t`Add a computer`} onClick={add} />
        ) : undefined
      }
      slot="computers"
      title={t`Computers`}
    >
      <InfraList hover={52} label={t`Computers`} meta={0} status={112}>
        {computers.map((host) => {
          const local = host.kind === 'local';
          const hostFacts = facts.get(host.id);
          return (
            <ComputerRow
              address={
                host.ssh?.host ||
                (local ? t`Connected ${ph({ agent: vocab.agent })}` : t`Saved computer`)
              }
              attention={[]}
              id={host.id}
              key={host.id}
              label={local ? t`Local` : host.label}
              local={local}
              onReconnect={
                host.ssh && onConnectComputer && host.transport_state !== 'connected'
                  ? () => onConnectComputer(sshHost(host))
                  : undefined
              }
              pending={pending}
              status={connectionStatus(local, host.transport_state)}
              summary={
                hostFacts
                  ? computerSummary(hostFacts)
                  : reachable(host)
                    ? t`Inspecting…`
                    : undefined
              }
            />
          );
        })}
      </InfraList>
      {!remote.length ? (
        <StateView
          action={{ label: t`Add a computer`, onClick: add, icon: <AddIcon /> }}
          className="mt-1"
          detail={t`Add a GPU workstation, a cloud host or a cluster login node over SSH. Its services and models then appear here.`}
          kind="empty"
          size="row"
          title={t`Only this computer so far`}
          wrapDetail
        />
      ) : null}
      {error ? (
        <StateView
          detail={error}
          kind="error"
          size="row"
          title={t`Could not connect this computer`}
        />
      ) : null}
      <Dialog onOpenChange={setConnectOpen} open={connectOpen}>
        {onConnectComputer ? (
          <ComputerConnectionContent
            error={error}
            onClose={() => setConnectOpen(false)}
            onConnect={onConnectComputer}
            pending={pending}
          />
        ) : null}
      </Dialog>
    </OverviewSection>
  );
}


/**
 * Clusters reached through the relay: scheduler, queue, account, spending
 * policy and jobs running there. Without the relay, the next step connects one.
 */
export function OverviewClusters({
  installed,
  trusted,
  loading,
  failed,
  rows,
}: {
  installed: boolean;
  trusted: boolean;
  loading: boolean;
  failed: boolean;
  rows: RelaySite[];
}) {
  const navigate = useNavigate();
  return (
    <OverviewSection
      action={
        installed ? <SectionAction label={t`Open Compute`} to="/compute" /> : undefined
      }
      slot="clusters"
      title={t`Clusters`}
    >
      {loading ? (
        <StateView kind="loading" size="row" title={t`Reading clusters…`} />
      ) : failed ? (
        <StateView
          kind="error"
          size="row"
          title={t`Clusters could not load`}
          detail={t`The relay plugin did not answer.`}
        />
      ) : !installed ? (
        <StateView
          action={{ label: t`Connect a cluster`, onClick: () => navigate('/settings/plugins') }}
          detail={t`Add the relay plugin to submit and watch jobs on an HPC cluster from here.`}
          kind="empty"
          size="row"
          title={t`No clusters connected`}
          wrapDetail
        />
      ) : !trusted ? (
        <StateView
          action={{ label: t`Review the relay`, onClick: () => navigate('/settings/plugins') }}
          detail={t`The relay plugin is installed but not trusted yet, so it cannot reach a cluster.`}
          kind="empty"
          size="row"
          title={t`Relay waiting for trust`}
          wrapDetail
        />
      ) : !rows.length ? (
        <StateView
          action={{ label: t`Add a cluster`, onClick: () => navigate('/compute?tab=sites') }}
          detail={t`Add the cluster's login node, scheduler and account in Compute.`}
          kind="empty"
          size="row"
          title={t`No cluster sites yet`}
          wrapDetail
        />
      ) : (
        <InfraList label={t`Clusters`} meta={120} status={120}>
          {rows.map(({ site, active }) => {
            const detail = [
              siteDetail(site),
              site.spending ? t`Spending: ${ph({ policy: site.spending })}` : '',
            ]
              .filter(Boolean)
              .join(', ');
            const status: InfraStatus = active.length
              ? {
                  tone: 'running',
                  label: plural(active.length, { one: '# job running', other: '# jobs running' }),
                }
              : { tone: 'idle', label: t`No jobs running` };
            return (
              <InfraRow
                className="cursor-pointer"
                description={named(detail || site.address)}
                icon={<NetworkIcon />}
                key={site.id}
                meta={site.address ? named(site.address) : undefined}
                onClick={() => navigate(siteRoute(site.id))}
                primaryAction={
                  <OpenLink label={t`Open ${ph({ name: site.name })} in Compute`} to={siteRoute(site.id)} />
                }
                status={status}
                title={site.name}
              />
            );
          })}
        </InfraList>
      )}
    </OverviewSection>
  );
}

function sessionLink(session: ActiveSessionActivity): string {
  return session.workspace_id
    ? `/workspaces/${encodeURIComponent(session.workspace_id)}/sessions/${encodeURIComponent(session.session_id)}`
    : '/activity';
}

/**
 * What runs now: scheduler jobs as the shared node card, cluster jobs through
 * the relay and conversations at work. Nothing running teaches where to look.
 */
export function OverviewRunning({ clusterJobs }: { clusterJobs: RelaySite['active'] }) {
  const navigate = useNavigate();
  const jobs = useAllJobs();
  const snapshot = useActiveSessions();
  const sessions = snapshot.data?.active_sessions ?? [];
  // A relay job a tool started already draws as its node card below.
  const carded = new Set(jobs.map((job) => job.operation_id));
  const clusterOnly = clusterJobs.filter((job) => !carded.has(job.operation_id));
  const empty = !jobs.length && !clusterOnly.length && !sessions.length;
  return (
    <OverviewSection
      action={<SectionAction label={t`Open Activity`} to="/activity" />}
      slot="running"
      title={t`Jobs and runs`}
    >
      {empty ? (
        <StateView
          detail={t`Jobs, cluster runs and working conversations appear here while they run.`}
          kind="empty"
          size="row"
          title={t`Nothing running right now`}
          wrapDetail
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-2">
          {sessions.length ? (
            <InfraList label={t`Working conversations`} meta={0} status={96}>
              {sessions.map((session) => (
                <InfraRow
                  className="cursor-pointer"
                  icon={<MessageSquareIcon />}
                  key={session.session_id}
                  onClick={() => navigate(sessionLink(session))}
                  primaryAction={
                    <OpenLink label={t`Open conversation`} to={sessionLink(session)} />
                  }
                  status={{ tone: 'running', label: t`Working` }}
                  title={named(session.session_title || t`Untitled conversation`)}
                  description={
                    session.child_count
                      ? plural(session.child_count, {
                          one: '# helper working',
                          other: '# helpers working',
                        })
                      : undefined
                  }
                />
              ))}
            </InfraList>
          ) : null}
          {clusterOnly.length ? (
            <div className="flex min-w-0 flex-col" role="list" aria-label={t`Cluster jobs`}>
              {clusterOnly.map((job) => (
                <div key={job.operation_id} role="listitem">
                  <ComputeJobRow job={job} onSelect={() => navigate('/compute')} />
                </div>
              ))}
            </div>
          ) : null}
          {jobs.length ? <InfrastructureJobCards jobs={jobs} /> : null}
        </div>
      )}
    </OverviewSection>
  );
}

function providerTone(group: ProviderGroup): InfraStatus['tone'] {
  switch (group.health) {
    case 'healthy':
      return 'success';
    case 'checking':
      return 'running';
    case 'degraded':
    case 'unavailable':
      return 'error';
    default:
      return 'idle';
  }
}

/**
 * The model the agent answers with, then every other provider that is ready
 * or needs attention. Nothing set up yet: the next step connects a model.
 */
export function OverviewModels() {
  const navigate = useNavigate();
  const { configuration, groups } = useProviderGroups();
  const activeId = configuration.data?.provider_id;
  const model = configuration.data?.model;
  const shown = groups
    .filter((group) => group.id === activeId || group.health !== 'setup')
    .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))
    .slice(0, 5);
  return (
    <OverviewSection
      action={<SectionAction label={t`Manage models`} to="/settings/providers" />}
      slot="models"
      title={t`Models`}
    >
      {configuration.isLoading ? (
        <StateView kind="loading" size="row" title={t`Reading model providers…`} />
      ) : !shown.length ? (
        <StateView
          action={{ label: t`Connect a model`, onClick: () => navigate('/settings/providers') }}
          detail={t`Sign in to a model provider or add a model server so ${ph({ agent: vocab.agent })} can answer.`}
          kind="empty"
          size="row"
          title={t`No model connected`}
          wrapDetail
        />
      ) : (
        <InfraList label={t`Models`} meta={0} status={120}>
          {shown.map((group) => {
            const status = providerGroupStatus(group);
            const inUse = group.id === activeId;
            const to = `/settings/providers?provider=${encodeURIComponent(group.id)}`;
            const ready = group.availableChoices.length;
            return (
              <InfraRow
                className="cursor-pointer"
                description={named(
                  inUse && model
                    ? t`In use: ${model}`
                    : ready
                      ? plural(ready, { one: '# model available', other: '# models available' })
                      : group.detail || status.label,
                )}
                icon={<ProviderLogoMark provider={group.id} />}
                key={group.id}
                onClick={() => navigate(to)}
                primaryAction={<OpenLink label={t`Open ${ph({ name: group.name })}`} to={to} />}
                status={{ tone: providerTone(group), label: status.label }}
                title={group.name}
              />
            );
          })}
        </InfraList>
      )}
    </OverviewSection>
  );
}

/** One computer's model folder: free space on its disk and models downloaded there. */
function StorageRow({ target, models }: { target: InfrastructureTarget; models: number }) {
  const repository = useRepository();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const storage = useQuery({
    queryKey: ['host-storage', settings.endpoint, target.id],
    queryFn: ({ signal }) => repository.hostStorageSettings(target.id, signal),
    retry: false,
  });
  const folder = storage.data?.effective.models ?? '';
  const capacity = useQuery({
    enabled: Boolean(folder),
    queryKey: ['host-storage-capacity', settings.endpoint, target.id, folder],
    queryFn: ({ signal }) => repository.inspectHostPath(target.id, { path: folder }, signal),
    staleTime: 60_000,
    retry: false,
  });
  const to = `/infrastructure/models?target=${encodeURIComponent(target.id)}`;
  const free = capacity.data?.free_bytes;
  const total = capacity.data?.total_bytes;
  const used = free !== undefined && total ? ((total - free) / total) * 100 : undefined;
  const name = target.kind === 'local' ? t`Local` : target.label;
  return (
    <InfraRow
      className="cursor-pointer"
      description={named(
        folder
          ? `${folder}, ${plural(models, { one: '# model', other: '# models' })}`
          : storage.isError
            ? t`Storage could not be read`
            : t`Reading storage…`,
      )}
      icon={<HardDriveIcon />}
      meta={
        used !== undefined ? (
          <InfraProgress label={t`${ph({ used: Math.round(used) })}% used`} value={used} />
        ) : undefined
      }
      onClick={() => navigate(to)}
      primaryAction={<OpenLink label={t`Models and storage on ${name}`} to={to} />}
      status={
        free !== undefined && total
          ? {
              tone: capacity.data?.capacity_ok === false ? 'warning' : 'success',
              label: t`${ph({ free: formatBytes(free) })} free of ${ph({ total: formatBytes(total) })}`,
            }
          : capacity.isError
            ? { tone: 'warning', label: t`Not checked` }
            : undefined
      }
      title={name}
    />
  );
}

/**
 * Where models and data live: each reachable computer's model folder and its
 * free disk, then the data sources the agent reads from.
 */
export function OverviewStorage({ data }: { data: InfrastructureInventory }) {
  const repository = useRepository();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const sources = useQuery({
    queryKey: ['connected-storage', connectionScope(settings), 'accounts'],
    queryFn: ({ signal }) => repository.storageProviders(signal),
    retry: false,
  });
  const targets = data.targets.filter((target) => target.kind !== 'direct' && reachable(target));
  // `configured` only means a source can be set up; it is connected once signed in.
  const accounts = (sources.data?.providers ?? []).filter((provider) => provider.authenticated);
  return (
    <OverviewSection
      action={<SectionAction label={t`Open Models & storage`} to="/infrastructure/models" />}
      slot="storage"
      title={t`Storage`}
    >
      {/* Wide enough for "100.7 GB ελεύθερα από 953.9 GB" whole. */}
      <InfraList label={t`Storage`} meta={96} status={190}>
        {targets.map((target) => (
          <StorageRow
            key={target.id}
            models={
              data.model_acquisitions.filter(
                (model) => (model.target_id || 'local') === target.id && model.state === 'ready',
              ).length
            }
            target={target}
          />
        ))}
        <InfraRow
          className="cursor-pointer"
          description={named(
            accounts.length
              ? accounts.map((provider) => provider.account_name || provider.name).join(', ')
              : t`Connect cloud drives and notes the agent can read.`,
          )}
          icon={<DatabaseIcon />}
          onClick={() => navigate('/settings/data-sources')}
          primaryAction={<OpenLink label={t`Open data sources`} to="/settings/data-sources" />}
          status={
            accounts.length
              ? {
                  tone: 'success',
                  label: plural(accounts.length, { one: '# connected', other: '# connected' }),
                }
              : { tone: 'idle', label: t`None connected` }
          }
          title={t`Data sources`}
        />
      </InfraList>
    </OverviewSection>
  );
}

/** The latest five operations and downloads, as the Activity tab draws them. */
export function OverviewActivity({ data }: { data: InfrastructureInventory }) {
  const history = activityHistory(data).slice(0, 5);
  const hosts = activityHosts(data);
  return (
    <OverviewSection
      action={<SectionAction label={t`View all`} to="/infrastructure/activity" />}
      slot="activity"
      title={t`Recent activity`}
    >
      {history.length ? (
        <InfraList hover={26} label={t`Recent activity`}>
          {history.map((row) => (
            <InfrastructureActivityRow
              host={hosts.get(row.target) ?? row.target}
              key={row.target + ':' + row.id}
              row={row}
              status={activityStateLabel(row.state)}
            />
          ))}
        </InfraList>
      ) : (
        <StateView
          detail={t`Installs, starts and model downloads on any computer appear here.`}
          icon={ActivityIcon}
          kind="empty"
          size="row"
          title={t`No activity yet`}
          wrapDetail
        />
      )}
    </OverviewSection>
  );
}
