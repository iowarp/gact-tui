import type { ComputeJob } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { formatDuration } from '@clio/view-kit/react/format';
import { formatClockTime } from '@clio/view-kit/react/locale-format';
import type { RunRow } from '@/routes/runs-rows';

const ACTIVE_STATES = new Set(['running', 'queued', 'ending']);

/** Stable key per submitted job so multiple jobs under one relay operation never collide. */
export function computeJobKey(job: Pick<ComputeJob, 'operation_id' | 'job_id'>): string {
  return job.job_id ? `${job.operation_id}:${job.job_id}` : job.operation_id;
}

export function isComputeJobActive(job: ComputeJob): boolean {
  return ACTIVE_STATES.has(job.state);
}

/**
 * Jobs whose state is unknown (e.g. site unreachable during the live check)
 * must not be grouped under finished/failed jobs or shown with a stop mark.
 */
export function isComputeJobUnchecked(job: ComputeJob): boolean {
  return job.state === 'unknown';
}

/**
 * Interactive viewer/serve jobs (such as ParaView) run until their wall-clock
 * reservation ends. Reaching that time cap is an expected stop, not a failure.
 */
export function isTimeCappedServeJob(job: ComputeJob): boolean {
  if (job.state !== 'failed' && job.state !== 'timed_out') return false;
  const snap = job.snapshot as Record<string, unknown> | null | undefined;
  const isServe =
    snap?.['kind'] === 'serve' ||
    /\bparaview\b|\bviewer\b|\bserver\b/iu.test(job.label);
  if (!isServe) return false;
  if (job.state === 'timed_out') return true;
  if (job.step && /\btime\s*limit\b|\btimed?\s*out\b|\bwall\s*time\b/iu.test(job.step)) {
    return true;
  }
  if (
    job.time_limit_s != null &&
    job.time_limit_s > 0 &&
    job.time_used_s != null &&
    job.time_used_s >= job.time_limit_s * 0.95
  ) {
    return true;
  }
  return false;
}

export function isNeverSubmittedComputeJob(job: ComputeJob): boolean {
  return (
    !job.job_id &&
    !isComputeJobActive(job) &&
    !isComputeJobUnchecked(job) &&
    job.state !== 'completed'
  );
}

export function effectiveComputeJobState(job: ComputeJob): string {
  if (isNeverSubmittedComputeJob(job)) return 'not_submitted';
  if (
    job.outcome === 'needs_decision' &&
    !isComputeJobActive(job) &&
    !isComputeJobUnchecked(job)
  ) {
    return 'needs_decision';
  }
  return isTimeCappedServeJob(job) ? 'cancelled' : job.state;
}

export function computeJobRunState(state: string): RunRow['state'] {
  switch (state) {
    case 'queued':
      return 'queued';
    case 'running':
    case 'ending':
      return 'running';
    case 'completed':
    case 'needs_decision':
      return 'completed';
    case 'failed':
    case 'timed_out':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'stopped';
  }
}

export function computeJobStateLabel(state: string): string {
  switch (state) {
    case 'queued':
      return t`Queued`;
    case 'running':
      return t`Running`;
    case 'ending':
      return t`Finishing`;
    case 'completed':
      return t`Finished`;
    case 'needs_decision':
      return t`Done, decision needed`;
    case 'failed':
      return t`Failed`;
    case 'cancelled':
      return t`Stopped`;
    case 'timed_out':
      return t`Timed out`;
    case 'not_submitted':
      return t`Not submitted`;
    default:
      return t`Unknown`;
  }
}

export function formatJobTimeUsage(
  usedSeconds: number | null | undefined,
  limitSeconds: number | null | undefined,
): string | null {
  const effectiveUsed =
    usedSeconds != null &&
    limitSeconds != null &&
    limitSeconds > 0 &&
    usedSeconds > limitSeconds
      ? limitSeconds
      : usedSeconds;
  const used =
    effectiveUsed != null && effectiveUsed >= 0 ? formatDuration(effectiveUsed * 1000) : null;
  const limit =
    limitSeconds != null && limitSeconds > 0 ? formatDuration(limitSeconds * 1000) : null;
  if (used && limit) return t`${used} of ${limit}`;
  if (used) return used;
  if (limit) return t`Limit ${limit}`;
  return null;
}

const RAW_UTC_STAMP = /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?(?:\s*UTC|Z)\b/gu;

function formatLocalStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return formatClockTime(iso);
  }
}

/**
 * Clean up raw backend status notes such as "Last seen failed at 2026-12-13 05:48 UTC"
 * into localized, human-readable text.
 */
export function formatComputeJobStep(
  step: string | null | undefined,
  job?: ComputeJob,
): string | null {
  if (!step || !step.trim()) return null;
  let text = step.trim();
  if (job && isTimeCappedServeJob(job)) {
    text = text.replace(/\bLast seen (?:failed|timed[_ ]out) at\b/iu, t`Time limit reached at`);
  } else {
    text = text.replace(/\bLast seen failed at\b/iu, t`Ended with error at`);
    text = text.replace(/\bLast seen timed[_ ]out at\b/iu, t`Timed out at`);
    text = text.replace(/\bLast seen (\w+) at\b/iu, t`Last updated at`);
  }
  return text.replace(RAW_UTC_STAMP, (_match, day: string, hm: string) =>
    formatLocalStamp(`${day}T${hm}:00Z`),
  );
}

/**
 * Build display labels for compute jobs so jobs sharing the same name
 * (e.g. repeated runs of `wing-bp4-readback-120`) remain distinguishable.
 */
export function disambiguateComputeJobLabels(
  jobs: readonly ComputeJob[],
): Map<string, string> {
  const counts = new Map<string, number>();
  for (const job of jobs) {
    counts.set(job.label, (counts.get(job.label) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const job of jobs) {
    const key = computeJobKey(job);
    if ((counts.get(job.label) ?? 0) <= 1) {
      labels.set(key, job.label);
      continue;
    }
    const stamp = job.started_at || job.updated_at;
    const suffix = job.job_id
      ? `#${job.job_id}`
      : stamp
        ? formatClockTime(stamp)
        : t`Not submitted`;
    labels.set(key, `${job.label} (${suffix})`);
  }
  return labels;
}

export function formatChargedUnits(
  units: number | null | undefined,
  label: string | null | undefined,
): string | null {
  if (units == null) return null;
  const rounded = Number.isInteger(units) ? String(units) : units.toFixed(2);
  return label ? `${rounded} ${label}` : rounded;
}

const OPERATION_NOT_FOUND_PATTERN =
  /\boperation_not_found\b|\bno such operation\b|\bthere is no operation\b/iu;

/** True when relay reported that a tracked operation no longer exists on a reachable site. */
export function isOperationNotFoundError(text: string | null | undefined): boolean {
  return Boolean(text && OPERATION_NOT_FOUND_PATTERN.test(text));
}

export interface ComputeOperationGroup {
  operationId: string;
  label: string;
  siteLabel?: string;
  sessionTitle?: string;
  jobs: ComputeJob[];
}

function operationGroupLabel(jobs: readonly ComputeJob[]): string {
  for (const job of jobs) {
    const snap = job.snapshot as Record<string, unknown> | null | undefined;
    const opLabel =
      (typeof snap?.['operation_label'] === 'string' && snap['operation_label'].trim()) ||
      (typeof snap?.['package'] === 'string' && snap['package'].trim()
        ? t`Install ${snap['package'].trim()}`
        : '');
    if (opLabel) return opLabel;
  }
  // If jobs share a target suffix (e.g. "Check Xcompact3d" + "Build Xcompact3d"), use it.
  const stripped = jobs
    .map((job) => job.label.replace(/^(?:Check|Build|Install|Run|Pilot|Serve)\s+/iu, '').trim())
    .filter(Boolean);
  if (stripped.length > 0 && new Set(stripped).size === 1) {
    return stripped[0]!;
  }
  const sessionTitle = jobs.find((job) => job.session_title?.trim())?.session_title?.trim();
  if (sessionTitle) return sessionTitle;
  return jobs[0]?.label || t`Operation`;
}

/**
 * Group compute jobs that share an `operation_id` so multi-job relay operations
 * (such as Check + Build under one Install) render nested under their operation,
 * matching the Runs hierarchy.
 */
export function groupComputeJobsByOperation(
  jobs: readonly ComputeJob[],
): ComputeOperationGroup[] {
  const byOp = new Map<string, ComputeJob[]>();
  const order: string[] = [];
  for (const job of jobs) {
    const key = job.operation_id || computeJobKey(job);
    const list = byOp.get(key);
    if (list) {
      list.push(job);
    } else {
      byOp.set(key, [job]);
      order.push(key);
    }
  }
  return order.map((operationId) => {
    const groupJobs = [...(byOp.get(operationId) ?? [])].sort((a, b) => {
      const aSnap = a.snapshot as Record<string, unknown> | null | undefined;
      const bSnap = b.snapshot as Record<string, unknown> | null | undefined;
      const aIdx = typeof aSnap?.['job_index'] === 'number' ? aSnap['job_index'] : undefined;
      const bIdx = typeof bSnap?.['job_index'] === 'number' ? bSnap['job_index'] : undefined;
      if (aIdx !== undefined && bIdx !== undefined && aIdx !== bIdx) return aIdx - bIdx;
      const at = Date.parse(a.submitted_at || a.started_at || a.updated_at || '') || 0;
      const bt = Date.parse(b.submitted_at || b.started_at || b.updated_at || '') || 0;
      return at - bt;
    });
    return {
      operationId,
      label: operationGroupLabel(groupJobs),
      siteLabel: groupJobs.find((job) => job.site_label?.trim())?.site_label?.trim(),
      sessionTitle: groupJobs.find((job) => job.session_title?.trim())?.session_title?.trim(),
      jobs: groupJobs,
    };
  });
}
