import type { ComputeJob, ComputeSiteError, ComputeSiteSummary, PluginPage } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BriefcaseIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Loader2Icon,
  ServerIcon,
} from 'lucide-react';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { ComputeJobDetail, ComputeJobRow } from '@/components/clio/compute-job-components';
import {
  COMPUTE_SURFACE,
  readComputeSurface,
  sendComputeAction,
  type ComputeEndpoint,
} from '@/components/clio/machines/machine-compute-surface';
import { NamedTooltip } from '@/components/clio/primitives/icon-button';
import { StateView } from '@/components/clio/primitives/state-view';
import { StatusIndicator, type StatusTone } from '@/components/clio/primitives/status-indicator';
import {
  computeJobKey,
  disambiguateComputeJobLabels,
  groupComputeJobsByOperation,
  isComputeJobActive,
  isComputeJobUnchecked,
  isOperationNotFoundError,
  type ComputeOperationGroup,
} from '@/lib/compute-job-helpers';
import { PluginPageView } from '@/components/clio/plugin-page-view';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { invalidatePluginPages } from '@/lib/a2ui/plugin-pages';
import { openPluginPage, usePluginPageState } from '@/lib/a2ui/plugin-tab-store';
import { readRetryDelayMs, shouldRetryStartingRead } from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';

type ComputeTab = 'jobs' | 'sites';

const SITE_MUTATION_ACTIONS = new Set([
  'compute_save_endpoint',
  'compute_save_site',
  'compute_add_site',
  'compute_add_from_catalog',
  'compute_confirm_remove',
  'compute_remove_site',
  'compute_undo',
  'compute_switch_adapter',
  'compute_set_value',
]);

function siteEndpointStatus(
  endpoint: ComputeEndpoint | undefined,
  connecting: boolean,
): { label: string; tone: StatusTone } | undefined {
  if (connecting) return { label: t`Connecting…`, tone: 'running' };
  if (!endpoint) return undefined;
  switch (endpoint.status) {
    case 'ready':
      return { label: t`Ready`, tone: 'success' };
    case 'needs_sign_in':
      return { label: t`Sign-in needed`, tone: 'warning' };
    case 'unavailable':
      return { label: t`Unavailable`, tone: 'error' };
    case 'checking':
      return { label: t`Checking`, tone: 'running' };
    default: {
      if (!endpoint.statusLabel) return undefined;
      const tone: StatusTone =
        endpoint.statusTone === 'positive'
          ? 'success'
          : endpoint.statusTone === 'warning'
            ? 'warning'
            : endpoint.statusTone === 'negative'
              ? 'error'
              : 'idle';
      return { label: endpoint.statusLabel, tone };
    }
  }
}

function siteNeedsAttention(endpoint: ComputeEndpoint | undefined): boolean {
  if (!endpoint) return false;
  return (
    endpoint.status === 'needs_sign_in' ||
    endpoint.statusTone === 'warning' ||
    endpoint.statusTone === 'negative'
  );
}

function SiteCard({
  site,
  endpoint,
  connecting,
  jobCount,
  activeJobCount,
  onConnect,
  onViewJobs,
}: {
  site: ComputeSiteSummary;
  endpoint?: ComputeEndpoint;
  connecting: boolean;
  jobCount: number;
  activeJobCount: number;
  onConnect?: () => void;
  onViewJobs: () => void;
}) {
  const status = siteEndpointStatus(endpoint, connecting);
  const needsAttention = siteNeedsAttention(endpoint);
  const showConnect = Boolean(needsAttention && endpoint?.connect && onConnect);
  const connectLabel =
    !endpoint?.connectLabel || endpoint.connectLabel === 'Connect'
      ? t`Connect`
      : endpoint.connectLabel;

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3.5 transition-colors hover:border-foreground/20',
        needsAttention && !connecting && 'border-warning/40',
      )}
      data-compute-site-card={site.id}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="flex min-w-0 items-center gap-2">
            <ServerIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate text-ui font-semibold text-foreground">{site.name}</span>
          </span>
          {site.local ? (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
              {t`This computer`}
            </span>
          ) : null}
          {status ? (
            <StatusIndicator
              className="shrink-0 text-caption"
              display="visible"
              label={status.label}
              tone={status.tone}
            />
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {showConnect ? (
            <Button
              className="cursor-pointer gap-1"
              data-site-action="connect"
              disabled={connecting}
              onClick={onConnect}
              size="xs"
              type="button"
              variant="default"
            >
              {connecting ? (
                <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
              ) : null}
              <span>{connecting ? t`Connecting…` : connectLabel}</span>
            </Button>
          ) : null}
          <Button
            className="cursor-pointer gap-1"
            onClick={onViewJobs}
            size="xs"
            type="button"
            variant="outline"
          >
            <span>
              {activeJobCount > 0
                ? t`View jobs (${activeJobCount} active)`
                : jobCount > 0
                  ? t`View jobs (${jobCount})`
                  : t`View jobs`}
            </span>
          </Button>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
        {site.address ? <span className="truncate">{site.address}</span> : null}
        {needsAttention && endpoint?.caption ? (
          <span className="break-words text-foreground/80">{endpoint.caption}</span>
        ) : null}
        {site.scheduler ? <span>{t`Scheduler: ${site.scheduler}`}</span> : null}
        {site.queue ? <span>{t`Queue: ${site.queue}`}</span> : null}
        {site.account ? <span>{t`Account: ${site.account}`}</span> : null}
      </div>
    </div>
  );
}

/**
 * Fast-opening Compute experience: renders immediately from local site config and
 * recorded job history while live cluster jobs and site-management controls stream in.
 */
export function ComputePageView({
  page,
  pagesLoading = false,
}: {
  page?: PluginPage;
  pagesLoading?: boolean;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const { captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();

  // The Overview, Runs, Bell and Machines menu open Sites or sign-in directly: /compute?tab=sites&connect=<id>.
  const [params, setParams] = useSearchParams();
  const [explicitTab, setExplicitTab] = useState<ComputeTab | null>(() =>
    params.get('tab') === 'sites' || Boolean(params.get('connect'))
      ? 'sites'
      : params.get('tab') === 'jobs'
        ? 'jobs'
        : null,
  );
  const [selectedSite, setSelectedSite] = useState<string>(() => params.get('site') ?? 'all');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [recentExpanded, setRecentExpanded] = useState(true);
  const [connectingSites, setConnectingSites] = useState<ReadonlySet<string>>(new Set());
  const handledConnectRef = useRef<string | null>(null);

  const pageId = page?.id ?? '';
  const pageState = usePluginPageState(pageId, scope);

  const pageSurfaces = pageState?.surfaces;
  const computeSurface = useMemo(() => {
    if (!pageId || !pageSurfaces?.length) return undefined;
    const surface =
      pageSurfaces.find((entry) => entry.id === COMPUTE_SURFACE) ?? pageSurfaces[0];
    return surface ? readComputeSurface(pageId, surface) : undefined;
  }, [pageId, pageSurfaces]);

  const endpointsById = useMemo(() => {
    const map = new Map<string, ComputeEndpoint>();
    for (const endpoint of computeSurface?.endpoints ?? []) {
      map.set(endpoint.id.toLowerCase(), endpoint);
    }
    return map;
  }, [computeSurface]);

  // Keep the outer Connected sites list in sync when the embedded Relay page saves, edits, or removes a site.
  const liveEndpointsSignature = useMemo(() => {
    if (!computeSurface || pageState?.stored || pageState?.status !== 'ready') return null;
    return computeSurface.endpoints
      .map(
        (endpoint) =>
          `${endpoint.id}\u0000${endpoint.title}\u0000${endpoint.address ?? ''}\u0000${endpoint.protocol ?? ''}`,
      )
      .join('\u0001');
  }, [computeSurface, pageState?.status, pageState?.stored]);
  const previousEndpointsSignatureRef = useRef<{ scope: string; signature: string } | null>(null);
  useEffect(() => {
    if (liveEndpointsSignature === null) return;
    const previous = previousEndpointsSignatureRef.current;
    previousEndpointsSignatureRef.current = { scope, signature: liveEndpointsSignature };
    if (
      previous !== null &&
      previous.scope === scope &&
      previous.signature !== liveEndpointsSignature
    ) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('compute-sites', settings.endpoint, scope),
      });
    }
  }, [liveEndpointsSignature, queryClient, scope, settings.endpoint]);

  const handleSitePageAction = useCallback(
    (action: { name: string }) => {
      if (SITE_MUTATION_ACTIONS.has(action.name)) {
        const origin = captureOrigin();
        if (canApplyLiveUi(origin)) setExplicitTab('sites');
        void queryClient.invalidateQueries({
          queryKey: queryKeys.key('compute-sites', origin.endpoint, origin.scope),
        });
      }
    },
    [canApplyLiveUi, captureOrigin, queryClient, setExplicitTab],
  );
  const connectSite = useCallback(
    async (site: Pick<ComputeSiteSummary, 'id' | 'name'>, endpoint: ComputeEndpoint) => {
      if (!page || !computeSurface || !endpoint.connect) return;
      const origin = captureOrigin();
      if (!canApplyLiveUi(origin)) return;
      setConnectingSites((current) => new Set(current).add(site.id));
      try {
        await sendComputeAction(repository, computeSurface, endpoint.connect, { row: endpoint.id });
        if (canApplyLiveUi(origin)) {
          await openPluginPage(repository, page.id, { scope: origin.scope });
        }
        void queryClient.invalidateQueries({
          queryKey: queryKeys.key('compute-sites', origin.endpoint, origin.scope),
        });
      } catch (error) {
        if (canApplyLiveUi(origin)) {
          toast.error(t`Couldn't connect ${ph({ site: site.name })}`, {
            description: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        if (canApplyLiveUi(origin)) {
          setConnectingSites((current) => {
            const next = new Set(current);
            next.delete(site.id);
            return next;
          });
        }
      }
    },
    [canApplyLiveUi, captureOrigin, computeSurface, page, queryClient, repository],
  );

  const [appliedParams, setAppliedParams] = useState(params);
  if (appliedParams !== params) {
    setAppliedParams(params);
    if (params.get('tab') === 'sites' || params.get('connect')) setExplicitTab('sites');
    else if (params.get('tab') === 'jobs') setExplicitTab('jobs');
    const siteParam = params.get('site');
    if (siteParam) setSelectedSite(siteParam);
  }

  const connectParam = params.get('connect')?.trim() ?? '';
  useEffect(() => {
    if (!connectParam) {
      handledConnectRef.current = null;
      return;
    }
    if (!computeSurface) return;
    const key = connectParam.toLowerCase();
    if (handledConnectRef.current === key) return;
    const endpoint = endpointsById.get(key);
    if (!endpoint) return;
    handledConnectRef.current = key;
    const next = new URLSearchParams(params);
    next.delete('connect');
    setParams(next, { replace: true });
    if (endpoint.status === 'needs_sign_in' && endpoint.connect) {
      queueMicrotask(() => {
        void connectSite({ id: endpoint.id, name: endpoint.title }, endpoint);
      });
    }
  }, [computeSurface, connectParam, connectSite, endpointsById, params, setParams]);

  const sitesQuery = useQuery({
    queryKey: queryKeys.key('compute-sites', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.computeSites(signal),
    retry: shouldRetryStartingRead,
    retryDelay: readRetryDelayMs,
    refetchInterval: (query) => (query.state.status === 'error' ? 2_000 : false),
    staleTime: 10_000,
  });

  const recordedJobsQuery = useQuery({
    queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope, 'compute-recorded', selectedSite),
    queryFn: ({ signal }) =>
      repository.computeJobs(
        { site: selectedSite === 'all' ? undefined : selectedSite, live: false },
        signal,
      ),
    retry: shouldRetryStartingRead,
    retryDelay: readRetryDelayMs,
    refetchInterval: 5_000,
  });

  const sites = sitesQuery.data?.sites ?? [];

  const liveJobsQuery = useQuery({
    queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope, 'compute-live', selectedSite),
    queryFn: ({ signal }) =>
      repository.computeJobs(
        { site: selectedSite === 'all' ? undefined : selectedSite, live: true, timeoutS: 12 },
        signal,
      ),
    enabled: sites.length > 0,
    refetchInterval: 15_000,
    retry: false,
  });

  const jobs: ComputeJob[] = useMemo(() => {
    const live = liveJobsQuery.data?.jobs;
    if (live && live.length > 0) return live;
    return recordedJobsQuery.data?.jobs ?? [];
  }, [liveJobsQuery.data?.jobs, recordedJobsQuery.data?.jobs]);

  const initialEmptyCheckPending =
    (!sitesQuery.data && (sitesQuery.isPending || sitesQuery.isError)) ||
    (!recordedJobsQuery.data && (recordedJobsQuery.isPending || recordedJobsQuery.isError));
  const hasNoSitesOrJobs =
    sitesQuery.isSuccess &&
    recordedJobsQuery.isSuccess &&
    sites.length === 0 &&
    jobs.length === 0;
  // On a fresh home with no configured sites and no recorded jobs, default to Sites so
  // setup progress and Add Site controls appear immediately without a reload or extra click.
  const tab: ComputeTab = explicitTab ?? (hasNoSitesOrJobs ? 'sites' : 'jobs');

  // Read live site connection/sign-in status from Relay's Compute page when on the Sites tab.
  const needsPageRead =
    tab === 'sites' && Boolean(page?.available) && (!pageState || pageState.stale);
  useEffect(() => {
    if (!needsPageRead || !page) return;
    void openPluginPage(repository, page.id, { scope });
  }, [needsPageRead, page, repository, scope]);

  const activeJobs = useMemo(() => jobs.filter(isComputeJobActive), [jobs]);
  const jobLabels = useMemo(() => disambiguateComputeJobLabels(jobs), [jobs]);
  const opGroups = useMemo(() => groupComputeJobsByOperation(jobs), [jobs]);

  const selectedJob = useMemo(
    () => (selectedJobId ? jobs.find((job) => computeJobKey(job) === selectedJobId) ?? null : null),
    [jobs, selectedJobId],
  );

  const countsBySite = useMemo(() => {
    const map = new Map<string, { total: number; active: number }>();
    for (const job of jobs) {
      const key = (job.site_id || job.site_label || '').toLowerCase();
      if (!key) continue;
      const entry = map.get(key) ?? { total: 0, active: 0 };
      entry.total += 1;
      if (isComputeJobActive(job)) entry.active += 1;
      map.set(key, entry);
    }
    return map;
  }, [jobs]);

  const refresh = () => {
    invalidatePluginPages(queryClient, scope);
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('compute-sites', settings.endpoint, scope),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope),
    });
    if (page?.available && tab === 'sites') void openPluginPage(repository, page.id, { scope });
  };

  const liveStreaming = liveJobsQuery.isFetching;
  const liveError = liveJobsQuery.data?.live_error ?? null;
  const siteErrors: ComputeSiteError[] = useMemo(
    () => liveJobsQuery.data?.site_errors ?? [],
    [liveJobsQuery.data?.site_errors],
  );

  const missingOpErrorsBySite = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of siteErrors) {
      if (isOperationNotFoundError(entry.error)) {
        map.set(entry.site_id.trim().toLowerCase(), entry.error.trim());
      }
    }
    return map;
  }, [siteErrors]);

  const { activeOpGroups, missingOpGroups, unreachableOpGroups, recentOpGroups } = useMemo(() => {
    const active: ComputeOperationGroup[] = [];
    const missing: ComputeOperationGroup[] = [];
    const unreachable: ComputeOperationGroup[] = [];
    const recent: ComputeOperationGroup[] = [];
    for (const group of opGroups) {
      if (group.jobs.some(isComputeJobActive)) {
        active.push(group);
      } else if (group.jobs.some(isComputeJobUnchecked)) {
        const isMissing = group.jobs.some(
          (job) =>
            isOperationNotFoundError(job.step) ||
            (job.site_id && missingOpErrorsBySite.has(job.site_id.trim().toLowerCase())),
        );
        if (isMissing) missing.push(group);
        else unreachable.push(group);
      } else {
        recent.push(group);
      }
    }
    return {
      activeOpGroups: active,
      missingOpGroups: missing,
      unreachableOpGroups: unreachable,
      recentOpGroups: recent,
    };
  }, [missingOpErrorsBySite, opGroups]);

  const statusBanners = (() => {
    const resolveSiteName = (siteId: string, siteLabel?: string): string => {
      const needle = siteId.trim().toLowerCase();
      if (needle) {
        const match = sites.find((entry) => entry.id.toLowerCase() === needle);
        if (match?.name) return match.name;
      }
      if (siteLabel && siteLabel.trim()) return siteLabel.trim();
      return siteId.trim();
    };

    const messages: string[] = [];
    const validErrors = siteErrors.filter((entry) => entry.error.trim().length > 0);
    const unreachableErrors = validErrors.filter((entry) => !isOperationNotFoundError(entry.error));
    const missingErrors = validErrors.filter((entry) => isOperationNotFoundError(entry.error));

    if (unreachableErrors.length === 1) {
      const only = unreachableErrors[0]!;
      const siteName = resolveSiteName(only.site_id, only.site_label);
      messages.push(
        siteName
          ? t`Couldn't reach ${siteName} just now: ${only.error}. Showing what was last recorded.`
          : t`Couldn't reach this site just now: ${only.error}. Showing what was last recorded.`,
      );
    } else if (unreachableErrors.length > 1) {
      const names = unreachableErrors
        .map((entry) => resolveSiteName(entry.site_id, entry.site_label))
        .filter(Boolean);
      const details = unreachableErrors
        .map((entry) => {
          const name = resolveSiteName(entry.site_id, entry.site_label);
          return name ? `${name}: ${entry.error}` : entry.error;
        })
        .join('; ');
      const target = names.length > 0 ? names.join(', ') : t`compute sites`;
      messages.push(
        t`Couldn't reach ${target} just now: ${details}. Showing what was last recorded.`,
      );
    }

    for (const entry of missingErrors) {
      const siteName = resolveSiteName(entry.site_id, entry.site_label);
      messages.push(
        siteName
          ? t`${siteName} reported a missing operation (${entry.error}). Showing what was last recorded.`
          : t`A tracked operation was not found on the site (${entry.error}). Showing what was last recorded.`,
      );
    }

    if (messages.length === 0 && liveError) {
      if (isOperationNotFoundError(liveError)) {
        messages.push(
          t`A tracked operation was not found on the site (${liveError}). Showing what was last recorded.`,
        );
      } else if (selectedSite !== 'all') {
        const siteName = resolveSiteName(selectedSite);
        messages.push(
          t`Couldn't reach ${siteName} just now: ${liveError}. Showing what was last recorded.`,
        );
      } else {
        messages.push(
          t`Couldn't reach compute sites just now: ${liveError}. Showing what was last recorded.`,
        );
      }
    }
    return messages;
  })();

  const renderOperationGroups = (
    groups: readonly ComputeOperationGroup[],
    options?: { missingOnSite?: boolean },
  ) => (
    <div className="flex flex-col gap-1.5">
      {groups.map((group) => {
        const missingOverride = (job: ComputeJob) =>
          options?.missingOnSite && isComputeJobUnchecked(job) ? t`Not found on site` : undefined;
        if (group.jobs.length === 1) {
          const job = group.jobs[0]!;
          const key = computeJobKey(job);
          return (
            <ComputeJobRow
              displayLabel={jobLabels.get(key)}
              job={job}
              key={key}
              onSelect={(chosen) => setSelectedJobId(computeJobKey(chosen))}
              selected={selectedJobId === key}
              showConversation
              showSite={selectedSite === 'all'}
              statusOverride={missingOverride(job)}
            />
          );
        }
        return (
          <div
            className="flex flex-col gap-1 rounded-md border border-border/70 bg-muted/15 p-2"
            data-slot="compute-op-group"
            key={group.operationId}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-1.5 py-0.5 text-caption text-muted-foreground">
              <span className="truncate font-medium text-foreground">{group.label}</span>
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                {group.siteLabel && selectedSite === 'all' ? <span>{group.siteLabel}</span> : null}
                <span>{group.jobs.length}</span>
              </span>
            </div>
            <div className="ml-2 flex flex-col gap-1 border-l border-border pl-2.5">
              {group.jobs.map((job) => {
                const key = computeJobKey(job);
                return (
                  <ComputeJobRow
                    displayLabel={jobLabels.get(key)}
                    job={job}
                    key={key}
                    onSelect={(chosen) => setSelectedJobId(computeJobKey(chosen))}
                    selected={selectedJobId === key}
                    showConversation={false}
                    showSite={false}
                    statusOverride={missingOverride(job)}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );

  const selectedSiteName =
    selectedSite === 'all'
      ? undefined
      : (sites.find((entry) => entry.id.toLowerCase() === selectedSite.toLowerCase())?.name ??
        selectedSite);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-6">
        <div className="flex items-center gap-1.5" role="tablist">
          <Button
            aria-selected={tab === 'jobs'}
            className="cursor-pointer gap-1.5"
            onClick={() => {
              setExplicitTab('jobs');
              setSelectedJobId(null);
            }}
            role="tab"
            size="sm"
            type="button"
            variant={tab === 'jobs' ? 'secondary' : 'ghost'}
          >
            <BriefcaseIcon aria-hidden="true" className="size-3.5" />
            <span>{t`Jobs`}</span>
            {activeJobs.length > 0 ? (
              <span className="rounded-full bg-accent px-1.5 py-0.2 text-caption text-accent-foreground tabular-nums">
                {activeJobs.length}
              </span>
            ) : null}
          </Button>
          <Button
            aria-selected={tab === 'sites'}
            className="cursor-pointer gap-1.5"
            onClick={() => {
              setExplicitTab('sites');
              setSelectedJobId(null);
            }}
            role="tab"
            size="sm"
            type="button"
            variant={tab === 'sites' ? 'secondary' : 'ghost'}
          >
            <ServerIcon aria-hidden="true" className="size-3.5" />
            <span>{t`Sites`}</span>
            {sites.length > 0 ? (
              <span className="rounded-full bg-muted px-1.5 py-0.2 text-caption text-muted-foreground tabular-nums">
                {sites.length}
              </span>
            ) : null}
          </Button>
        </div>

        <TooltipProvider disableHoverableContent>
          <div className="flex flex-wrap items-center gap-2">
            {liveStreaming ? (
              <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
                <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                <span>{t`Checking live cluster status`}</span>
              </span>
            ) : null}
            <NamedTooltip label={t`Refresh compute jobs and sites`}>
              <Button
                className="cursor-pointer gap-1"
                onClick={refresh}
                size="xs"
                type="button"
                variant="ghost"
              >
                <RefreshIcon aria-hidden="true" className="size-3.5" />
                <span>{t`Refresh`}</span>
              </Button>
            </NamedTooltip>
          </div>
        </TooltipProvider>
      </div>

      {tab === 'jobs' ? (
        selectedJob ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
            <ComputeJobDetail
              backLabel={
                selectedSiteName
                  ? t`Back to ${ph({ site: selectedSiteName })}`
                  : t`Back to Compute`
              }
              displayLabel={jobLabels.get(computeJobKey(selectedJob))}
              job={selectedJob}
              onBack={() => setSelectedJobId(null)}
              onShowAllJobs={
                selectedSite !== 'all'
                  ? () => {
                      setSelectedSite('all');
                      setSelectedJobId(null);
                    }
                  : undefined
              }
            />
          </div>
        ) : (
          <div className="clio-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
            <div className="mx-auto flex max-w-4xl flex-col gap-5">
              {initialEmptyCheckPending && explicitTab === null ? (
                <StateView
                  kind="loading"
                  size="viewer"
                  title={t`Opening ${ph({ label: t`Compute` })}`}
                />
              ) : sites.length === 0 && jobs.length === 0 ? (
                <div
                  className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-card/40 px-6 py-10 text-center"
                  data-slot="compute-jobs-no-sites"
                >
                  <ServerIcon aria-hidden="true" className="size-7 text-muted-foreground" />
                  <div className="grid max-w-md gap-1">
                    <h2 className="font-heading text-h3 font-semibold text-foreground">
                      {t`No compute sites connected yet`}
                    </h2>
                    <p className="text-ui text-muted-foreground">
                      {t`Connect a cluster, remote server, or local scheduler on Sites to run and monitor jobs here.`}
                    </p>
                  </div>
                  <Button
                    className="cursor-pointer gap-1.5"
                    onClick={() => {
                      setExplicitTab('sites');
                    }}
                    size="sm"
                    type="button"
                    variant="default"
                  >
                    <ServerIcon aria-hidden="true" className="size-3.5" />
                    <span>{t`Go to Sites`}</span>
                  </Button>
                </div>
              ) : (
                <>
                  {sites.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        className="cursor-pointer"
                        onClick={() => setSelectedSite('all')}
                        size="xs"
                        type="button"
                        variant={selectedSite === 'all' ? 'secondary' : 'outline'}
                      >
                        {t`All sites`}
                      </Button>
                      {sites.map((site) => (
                        <Button
                          className="cursor-pointer"
                          key={site.id}
                          onClick={() => setSelectedSite(site.id)}
                          size="xs"
                          type="button"
                          variant={selectedSite === site.id ? 'secondary' : 'outline'}
                        >
                          {site.name}
                        </Button>
                      ))}
                    </div>
                  ) : null}

                  {statusBanners.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {statusBanners.map((banner) => (
                        <div
                          className="rounded-md border border-border bg-muted/40 px-3.5 py-2.5 text-caption text-muted-foreground"
                          key={banner}
                        >
                          {banner}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {activeOpGroups.length > 0 ||
                  (missingOpGroups.length === 0 && unreachableOpGroups.length === 0) ? (
                    <section aria-label={t`Running jobs`} className="flex flex-col gap-2">
                      <h2 className="font-heading text-h3 font-semibold text-foreground">
                        {t`Running and queued jobs`}
                      </h2>
                      {activeOpGroups.length === 0 ? (
                        <div className="rounded-md border border-dashed px-4 py-6 text-center text-ui text-muted-foreground">
                          {t`No jobs are running or queued right now.`}
                        </div>
                      ) : (
                        renderOperationGroups(activeOpGroups)
                      )}
                    </section>
                  ) : null}

                  {missingOpGroups.length > 0 ? (
                    <section aria-label={t`Not found on site`} className="flex flex-col gap-2">
                      <div className="flex items-center gap-2 px-1 py-1">
                        <h2 className="font-heading text-h3 font-semibold text-foreground">
                          {t`Not found on site`}
                        </h2>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground tabular-nums">
                          {missingOpGroups.length}
                        </span>
                      </div>
                      {renderOperationGroups(missingOpGroups, { missingOnSite: true })}
                    </section>
                  ) : null}

                  {unreachableOpGroups.length > 0 ? (
                    <section
                      aria-label={t`Not checked: site unreachable`}
                      className="flex flex-col gap-2"
                    >
                      <div className="flex items-center gap-2 px-1 py-1">
                        <h2 className="font-heading text-h3 font-semibold text-foreground">
                          {t`Not checked: site unreachable`}
                        </h2>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground tabular-nums">
                          {unreachableOpGroups.length}
                        </span>
                      </div>
                      {renderOperationGroups(unreachableOpGroups)}
                    </section>
                  ) : null}

                  {recentOpGroups.length > 0 ? (
                    <section aria-label={t`Recent jobs`} className="flex flex-col gap-2">
                      <button
                        aria-expanded={recentExpanded}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-left transition-colors hover:bg-hover"
                        onClick={() => setRecentExpanded((open) => !open)}
                        type="button"
                      >
                        {recentExpanded ? (
                          <ChevronDownIcon
                            aria-hidden="true"
                            className="size-4 text-muted-foreground"
                          />
                        ) : (
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="size-4 text-muted-foreground"
                          />
                        )}
                        <span className="font-heading text-h3 font-semibold text-foreground">
                          {t`Past jobs`}
                        </span>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground tabular-nums">
                          {recentOpGroups.length}
                        </span>
                      </button>
                      {recentExpanded ? renderOperationGroups(recentOpGroups) : null}
                    </section>
                  ) : null}
                </>
              )}
            </div>
          </div>
        )
      ) : page ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <PluginPageView
            embedded
            keepOpen
            key={page.id}
            onActionCompleted={handleSitePageAction}
            page={page}
          />
        </div>
      ) : sites.length === 0 && pagesLoading ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <StateView
            kind="loading"
            size="viewer"
            title={t`Opening ${ph({ label: t`Compute` })}`}
          />
        </div>
      ) : sites.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <StateView
            kind="unavailable"
            size="viewer"
            title={t`This machine needs Relay to reach compute`}
          >
            <Button
              className="cursor-pointer gap-1.5"
              onClick={refresh}
              size="sm"
              type="button"
              variant="outline"
            >
              <RefreshIcon aria-hidden="true" className="size-3.5" />
              <span>{t`Retry`}</span>
            </Button>
          </StateView>
        </div>
      ) : (
        <div className="clio-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
          <div className="mx-auto flex max-w-4xl flex-col gap-5">
            <div>
              <h2 className="font-heading text-h3 font-semibold text-foreground">
                {t`Connected sites`}
              </h2>
              <p className="text-caption text-muted-foreground">
                {t`Clusters and computers where you can run batch jobs and services.`}
              </p>
            </div>
            <div className="grid gap-3">
              {sites.map((site) => {
                const counts = countsBySite.get(site.id.toLowerCase()) ?? { total: 0, active: 0 };
                const endpoint = endpointsById.get(site.id.toLowerCase());
                return (
                  <SiteCard
                    activeJobCount={counts.active}
                    connecting={connectingSites.has(site.id)}
                    endpoint={endpoint}
                    jobCount={counts.total}
                    key={site.id}
                    onConnect={
                      endpoint?.connect ? () => void connectSite(site, endpoint) : undefined
                    }
                    onViewJobs={() => {
                      setExplicitTab('jobs');
                      setSelectedSite(site.id);
                    }}
                    site={site}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
