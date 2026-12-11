import type {
  ComputeJob,
  ComputeSiteSummary,
  InfrastructureTarget,
  TargetFacts,
} from '@clio/core/v3';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { isComputeJobActive } from '@/lib/compute-job-helpers';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { INFRASTRUCTURE_POLL_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { integrationStatus } from '@/routes/infrastructure-foundation';
import { gpuGroupsLabel } from './managed-service-gpus';
import { hostSummary, systemName } from './managed-service-target-utils';
import { plural, t } from '@lingui/core/macro';

/** Whether a computer answers now, so reading its facts does not wait on a dead route. */
export function reachable(target: InfrastructureTarget): boolean {
  return target.kind === 'local' || target.transport_state === 'connected';
}

/**
 * Each reachable computer's inspected facts, from the same cached inspection
 * the Services and Computers tabs read.
 */
export function useComputerFacts(targets: InfrastructureTarget[]): Map<string, TargetFacts> {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const ids = targets.filter(reachable).map((target) => target.id);
  const results = useQueries({
    queries: ids.map((targetId) => ({
      queryKey: ['managed-service-catalog', settings.endpoint, targetId],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        repository.managedServiceCatalog(targetId, signal),
      retry: false,
      staleTime: 30_000,
    })),
  });
  return new Map(
    ids.flatMap((id, index) => {
      const facts = results[index]?.data?.facts;
      return facts ? [[id, facts] as const] : [];
    }),
  );
}
/** What a computer has, in one line: "Linux, 64-bit. 4 × A100, 40 GB". */
export function computerSummary(facts: TargetFacts): string {
  return facts.gpus?.length
    ? `${systemName(facts)}. ${gpuGroupsLabel(facts.gpus)}`
    : hostSummary(facts);
}

/** The map's short line for a computer: "Linux, 4 GPUs". */
export function computerBrief(facts: TargetFacts): string {
  const count = facts.gpus?.length ?? 0;
  const system = systemName({ os: facts.os, arch: '' });
  if (count) return t`${system}, ${plural(count, { one: '# GPU', other: '# GPUs' })}`;
  // Inspection can name the GPU vendor without listing the devices.
  if (facts.accelerator === 'nvidia') return t`${system}, NVIDIA GPU`;
  if (facts.accelerator === 'amd') return t`${system}, AMD GPU`;
  return t`${system}, no GPU`;
}

export interface RelaySite {
  site: ComputeSiteSummary;
  active: ComputeJob[];
}

/**
 * Clusters reached through the relay plugin and the jobs recorded on each.
 * Only recorded jobs: the overview never asks a scheduler for live state.
 */
export function useRelayCompute() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const sites = useQuery({
    queryKey: queryKeys.key('compute-sites', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.computeSites(signal),
    staleTime: 10_000,
    refetchInterval: INFRASTRUCTURE_POLL_MS,
    retry: false,
  });
  const installed = Boolean(sites.data?.installed);
  const jobs = useQuery({
    enabled: installed,
    queryKey: queryKeys.key('compute-jobs', settings.endpoint, scope, 'overview-recorded'),
    queryFn: ({ signal }) => repository.computeJobs({ live: false }, signal),
    refetchInterval: 10_000,
    retry: false,
  });
  const allJobs = jobs.data?.jobs;
  const rows = useMemo<RelaySite[]>(
    () =>
      (sites.data?.sites ?? []).map((site) => ({
        site,
        active: (allJobs ?? []).filter(
          (job) => job.site_id === site.id && isComputeJobActive(job),
        ),
      })),
    [sites.data?.sites, allJobs],
  );
  const active = useMemo(() => (allJobs ?? []).filter(isComputeJobActive), [allJobs]);
  return { sites, installed, rows, active, jobs };
}

/** The agent's own supporting services that need the person, in their translated words. */
export function useHealthAttention() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const health = useQuery({
    queryKey: queryKeys.key('service-health', settings.endpoint),
    queryFn: ({ signal }) => repository.serviceHealth(signal),
    refetchInterval: INFRASTRUCTURE_POLL_MS,
  });
  const integrations = health.data?.integrations;
  const attention = useMemo(
    () =>
      (integrations ?? []).filter(
        (integration) =>
          integration.required !== false && integrationStatus(integration.status) !== 'healthy',
      ),
    [integrations],
  );
  return { health, attention };
}

/** Sessions working now, from the same snapshot the Activity page reads. */
export function useActiveSessions() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('activity-snapshot', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.activitySnapshot(signal),
    refetchInterval: 10_000,
    retry: false,
  });
}

/** "Slurm, queue: gpu, account: proj42": what a cluster site was set up with. */
export function siteDetail(site: RelaySite['site']): string {
  return [
    site.scheduler ? t`Scheduler: ${site.scheduler}` : '',
    site.queue ? t`Queue: ${site.queue}` : '',
    site.account ? t`Account: ${site.account}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}
