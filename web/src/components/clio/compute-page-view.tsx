import type { ComputeJob, ComputeSiteError, ComputeSiteSummary, PluginPage } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BriefcaseIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  Loader2Icon,
  RefreshCwIcon,
  ServerIcon,
  SlidersHorizontalIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ComputeJobDetail, ComputeJobRow } from '@/components/clio/compute-job-components';
import {
  disambiguateComputeJobLabels,
  isComputeJobActive,
  isComputeJobUnchecked,
} from '@/lib/compute-job-helpers';
import { PluginPageView } from '@/components/clio/plugin-page-view';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { useConnectionSettings } from '@/providers/connection-provider';

type ComputeTab = 'jobs' | 'sites';

function SiteCard({
  site,
  jobCount,
  activeJobCount,
  onViewJobs,
}: {
  site: ComputeSiteSummary;
  jobCount: number;
  activeJobCount: number;
  onViewJobs: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3.5 transition-colors hover:border-foreground/20">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ServerIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-ui font-semibold text-foreground">{site.name}</span>
          {site.local ? (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
              {t`This computer`}
            </span>
          ) : null}
        </div>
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
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
        {site.address ? <span className="truncate">{site.address}</span> : null}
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
export function ComputePageView({ page }: { page?: PluginPage }) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);

  // The Overview and Machines menu open the Sites tab or site setup directly: /compute?tab=sites&manage=1.
  const [params] = useSearchParams();
  const [tab, setTab] = useState<ComputeTab>(() =>
    params.get('tab') === 'sites' ? 'sites' : 'jobs',
  );
  const [selectedSite, setSelectedSite] = useState<string>(() => params.get('site') ?? 'all');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [recentExpanded, setRecentExpanded] = useState(true);
  const [manageOpen, setManageOpen] = useState(() => params.get('manage') === '1');

  useEffect(() => {
    if (params.get('tab') === 'sites') setTab('sites');
    const siteParam = params.get('site');
    if (siteParam) setSelectedSite(siteParam);
    if (params.get('manage') === '1') setManageOpen(true);
  }, [params]);

  const sitesQuery = useQuery({
    queryKey: queryKeys.key('compute-sites', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.computeSites(signal),
    staleTime: 10_000,
  });

  const recordedJobsQuery = useQuery({
    queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope, 'compute-recorded', selectedSite),
    queryFn: ({ signal }) =>
      repository.computeJobs(
        { site: selectedSite === 'all' ? undefined : selectedSite, live: false },
        signal,
      ),
    refetchInterval: 5_000,
  });

  const liveJobsQuery = useQuery({
    queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope, 'compute-live', selectedSite),
    queryFn: ({ signal }) =>
      repository.computeJobs(
        { site: selectedSite === 'all' ? undefined : selectedSite, live: true, timeoutS: 12 },
        signal,
      ),
    refetchInterval: 15_000,
    retry: false,
  });

  const sites = sitesQuery.data?.sites ?? [];

  const jobs: ComputeJob[] = useMemo(() => {
    const live = liveJobsQuery.data?.jobs;
    if (live && live.length > 0) return live;
    return recordedJobsQuery.data?.jobs ?? [];
  }, [liveJobsQuery.data?.jobs, recordedJobsQuery.data?.jobs]);

  const activeJobs = useMemo(() => jobs.filter(isComputeJobActive), [jobs]);
  const jobLabels = useMemo(() => disambiguateComputeJobLabels(jobs), [jobs]);
  const uncheckedJobs = useMemo(
    () => jobs.filter((job) => !isComputeJobActive(job) && isComputeJobUnchecked(job)),
    [jobs],
  );
  const recentJobs = useMemo(
    () => jobs.filter((job) => !isComputeJobActive(job) && !isComputeJobUnchecked(job)),
    [jobs],
  );

  const selectedJob = useMemo(
    () => (selectedJobId ? jobs.find((job) => job.operation_id === selectedJobId) ?? null : null),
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
    void queryClient.invalidateQueries({ queryKey: ['compute-sites'] });
    void queryClient.invalidateQueries({ queryKey: ['compute-jobs'] });
  };

  const liveStreaming = liveJobsQuery.isFetching;
  const liveError = liveJobsQuery.data?.live_error ?? null;
  const siteErrors: ComputeSiteError[] = liveJobsQuery.data?.site_errors ?? [];

  const unreachableBanner = useMemo(() => {
    const resolveSiteName = (siteId: string, siteLabel?: string): string => {
      const needle = siteId.trim().toLowerCase();
      if (needle) {
        const match = sites.find((entry) => entry.id.toLowerCase() === needle);
        if (match?.name) return match.name;
      }
      if (siteLabel && siteLabel.trim()) return siteLabel.trim();
      return siteId.trim();
    };

    const validErrors = siteErrors.filter((entry) => entry.error.trim().length > 0);
    if (validErrors.length === 1) {
      const only = validErrors[0]!;
      const siteName = resolveSiteName(only.site_id, only.site_label);
      if (siteName) {
        return t`Couldn't reach ${siteName} just now: ${only.error}. Showing what was last recorded.`;
      }
      return t`Couldn't reach this site just now: ${only.error}. Showing what was last recorded.`;
    }
    if (validErrors.length > 1) {
      const names = validErrors
        .map((entry) => resolveSiteName(entry.site_id, entry.site_label))
        .filter(Boolean);
      const details = validErrors
        .map((entry) => {
          const name = resolveSiteName(entry.site_id, entry.site_label);
          return name ? `${name}: ${entry.error}` : entry.error;
        })
        .join('; ');
      const target = names.length > 0 ? names.join(', ') : t`compute sites`;
      return t`Couldn't reach ${target} just now: ${details}. Showing what was last recorded.`;
    }
    if (!liveError) return null;
    if (selectedSite !== 'all') {
      const siteName = resolveSiteName(selectedSite);
      return t`Couldn't reach ${siteName} just now: ${liveError}. Showing what was last recorded.`;
    }
    return t`Couldn't reach compute sites just now: ${liveError}. Showing what was last recorded.`;
  }, [liveError, selectedSite, siteErrors, sites]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-6">
        <div className="flex items-center gap-1.5" role="tablist">
          <Button
            aria-selected={tab === 'jobs'}
            className="cursor-pointer gap-1.5"
            onClick={() => setTab('jobs')}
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
            onClick={() => setTab('sites')}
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

        <div className="flex flex-wrap items-center gap-2">
          {liveStreaming ? (
            <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
              <span>{t`Checking live cluster status`}</span>
            </span>
          ) : null}
          <Button
            className="cursor-pointer gap-1"
            onClick={refresh}
            size="xs"
            type="button"
            variant="ghost"
          >
            <RefreshCwIcon aria-hidden="true" className="size-3.5" />
            <span>{t`Refresh`}</span>
          </Button>
          <Button asChild className="cursor-pointer gap-1" size="xs" variant="ghost">
            <Link to="/activity">
              <span>{t`All live activity`}</span>
              <ExternalLinkIcon aria-hidden="true" className="size-3" />
            </Link>
          </Button>
        </div>
      </div>

      {tab === 'jobs' ? (
        <div
          className={cn(
            'grid min-h-0 flex-1 grid-cols-1 overflow-hidden',
            selectedJob && 'lg:grid-cols-[minmax(0,1fr)_minmax(360px,480px)]',
          )}
        >
          <div
            className={cn(
              'min-h-0 overflow-y-auto px-3 py-4 sm:px-6',
              selectedJob && 'hidden lg:block lg:border-r',
            )}
          >
            <div className="mx-auto flex max-w-3xl flex-col gap-5">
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

              {unreachableBanner ? (
                <div className="rounded-md border border-border bg-muted/40 px-3.5 py-2.5 text-caption text-muted-foreground">
                  {unreachableBanner}
                </div>
              ) : null}

              {activeJobs.length > 0 || uncheckedJobs.length === 0 ? (
                <section aria-label={t`Running jobs`} className="flex flex-col gap-2">
                  <h2 className="font-heading text-h3 font-semibold text-foreground">
                    {t`Running and queued jobs`}
                  </h2>
                  {activeJobs.length === 0 ? (
                    <div className="rounded-md border border-dashed px-4 py-6 text-center text-ui text-muted-foreground">
                      {sites.length === 0
                        ? t`No compute sites connected yet. Open the Sites tab to connect a cluster or local scheduler.`
                        : t`No jobs are running or queued right now.`}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {activeJobs.map((job) => (
                        <ComputeJobRow
                          displayLabel={jobLabels.get(job.operation_id)}
                          job={job}
                          key={job.operation_id}
                          onSelect={(chosen) => setSelectedJobId(chosen.operation_id)}
                          selected={selectedJobId === job.operation_id}
                          showConversation
                          showSite={selectedSite === 'all'}
                        />
                      ))}
                    </div>
                  )}
                </section>
              ) : null}

              {uncheckedJobs.length > 0 ? (
                <section
                  aria-label={t`Not checked: site unreachable`}
                  className="flex flex-col gap-2"
                >
                  <div className="flex items-center gap-2 px-1 py-1">
                    <h2 className="font-heading text-h3 font-semibold text-foreground">
                      {t`Not checked: site unreachable`}
                    </h2>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground tabular-nums">
                      {uncheckedJobs.length}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    {uncheckedJobs.map((job) => (
                      <ComputeJobRow
                        displayLabel={jobLabels.get(job.operation_id)}
                        job={job}
                        key={job.operation_id}
                        onSelect={(chosen) => setSelectedJobId(chosen.operation_id)}
                        selected={selectedJobId === job.operation_id}
                        showConversation
                        showSite={selectedSite === 'all'}
                      />
                    ))}
                  </div>
                </section>
              ) : null}

              {recentJobs.length > 0 ? (
                <section aria-label={t`Recent jobs`} className="flex flex-col gap-2">
                  <button
                    aria-expanded={recentExpanded}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-left transition-colors hover:bg-hover"
                    onClick={() => setRecentExpanded((open) => !open)}
                    type="button"
                  >
                    {recentExpanded ? (
                      <ChevronDownIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    ) : (
                      <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    )}
                    <span className="font-heading text-h3 font-semibold text-foreground">
                      {t`Finished and failed jobs`}
                    </span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground tabular-nums">
                      {recentJobs.length}
                    </span>
                  </button>
                  {recentExpanded ? (
                    <div className="flex flex-col gap-1">
                      {recentJobs.map((job) => (
                        <ComputeJobRow
                          displayLabel={jobLabels.get(job.operation_id)}
                          job={job}
                          key={job.operation_id}
                          onSelect={(chosen) => setSelectedJobId(chosen.operation_id)}
                          selected={selectedJobId === job.operation_id}
                          showConversation
                          showSite={selectedSite === 'all'}
                        />
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>
          </div>

          {selectedJob ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
              <ComputeJobDetail
                displayLabel={jobLabels.get(selectedJob.operation_id)}
                job={selectedJob}
                onClose={() => setSelectedJobId(null)}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
          <div className="mx-auto flex max-w-4xl flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-heading text-h3 font-semibold text-foreground">
                  {t`Connected sites`}
                </h2>
                <p className="text-caption text-muted-foreground">
                  {t`Clusters and computers where you can run batch jobs and services.`}
                </p>
              </div>
              {page ? (
                <Button
                  className="cursor-pointer gap-1.5"
                  onClick={() => setManageOpen((open) => !open)}
                  size="sm"
                  type="button"
                  variant={manageOpen ? 'secondary' : 'outline'}
                >
                  <SlidersHorizontalIcon aria-hidden="true" className="size-3.5" />
                  <span>{manageOpen ? t`Hide site setup` : t`Add or edit sites`}</span>
                </Button>
              ) : null}
            </div>

            {sites.length === 0 ? (
              <div className="rounded-md border border-dashed px-4 py-6 text-center text-ui text-muted-foreground">
                {t`No sites configured yet. Use Add or edit sites to connect a cluster or local computer.`}
              </div>
            ) : (
              <div className="grid gap-3">
                {sites.map((site) => {
                  const counts = countsBySite.get(site.id.toLowerCase()) ?? { total: 0, active: 0 };
                  return (
                    <SiteCard
                      activeJobCount={counts.active}
                      jobCount={counts.total}
                      key={site.id}
                      onViewJobs={() => {
                        setSelectedSite(site.id);
                        setTab('jobs');
                      }}
                      site={site}
                    />
                  );
                })}
              </div>
            )}

            {page && manageOpen ? (
              <div className="min-h-[420px] overflow-hidden rounded-lg border">
                <PluginPageView key={page.id} page={page} />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
