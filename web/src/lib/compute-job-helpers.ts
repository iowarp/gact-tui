import type { ComputeJob } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { formatDuration } from '@/lib/format';
import type { RunRow } from '@/routes/runs-rows';

const ACTIVE_STATES = new Set(['running', 'queued', 'ending']);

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

export function computeJobRunState(state: string): RunRow['state'] {
  switch (state) {
    case 'queued':
      return 'queued';
    case 'running':
    case 'ending':
      return 'running';
    case 'completed':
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
    case 'failed':
      return t`Failed`;
    case 'cancelled':
      return t`Stopped`;
    case 'timed_out':
      return t`Timed out`;
    default:
      return t`Unknown`;
  }
}

export function formatJobTimeUsage(
  usedSeconds: number | null | undefined,
  limitSeconds: number | null | undefined,
): string | null {
  const used = usedSeconds != null && usedSeconds >= 0 ? formatDuration(usedSeconds * 1000) : null;
  const limit =
    limitSeconds != null && limitSeconds > 0 ? formatDuration(limitSeconds * 1000) : null;
  if (used && limit) return t`${used} of ${limit}`;
  if (used) return used;
  if (limit) return t`Limit ${limit}`;
  return null;
}

export function formatChargedUnits(
  units: number | null | undefined,
  label: string | null | undefined,
): string | null {
  if (units == null) return null;
  const rounded = Number.isInteger(units) ? String(units) : units.toFixed(2);
  return label ? `${rounded} ${label}` : rounded;
}
