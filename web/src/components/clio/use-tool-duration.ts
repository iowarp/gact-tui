import type { ToolApprovalWait, ToolInvocation, ToolStartupSpan } from '@clio/core/v3';
import { formatDuration } from '@/lib/format';
import { useSharedNow } from '@/lib/shared-clock';
import { getToolActionLabel } from './tool-presentation';
import { ph, t } from '@lingui/core/macro';

export interface ToolTiming {
  /** Work time excluding human approval waits (ms). */
  runMs?: number;
  /** Time waiting for the person's approval (ms). */
  waitMs: number;
  /** Cold-start time included in runMs (net of approval-wait overlap, ms). */
  startupMs: number;
  /** Wall-clock total duration (ms). */
  totalMs?: number;
  /** Individual human approval waits attributed to this call. */
  waits: readonly ToolApprovalWait[];
  /** Individual cold-start phases attributed to this call. */
  startups: readonly ToolStartupSpan[];
}

/** Prefer recorded execution time; derive it from timestamps only when available. */
export function toolDuration(tool: ToolInvocation | undefined, now: number): number | undefined {
  if (!tool) return undefined;
  const active = tool.state === 'running' || tool.state === 'pending';
  if (!active && Number.isFinite(tool.duration_ms) && tool.duration_ms! >= 0)
    return tool.duration_ms;
  const start = Date.parse(tool.started_at ?? '');
  const end = tool.completed_at ? Date.parse(tool.completed_at) : active ? now : NaN;
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) return end - start;
  return Number.isFinite(tool.duration_ms) && tool.duration_ms! >= 0 ? tool.duration_ms : undefined;
}

/** Split a call's timing into work time, human approval wait time, startup time, and total wall time. */
export function toolTiming(tool: ToolInvocation | undefined, now: number): ToolTiming {
  if (!tool) return { waitMs: 0, startupMs: 0, waits: [], startups: [] };
  const active = tool.state === 'running' || tool.state === 'pending';
  const totalMs = toolDuration(tool, now);
  const waits = tool.approval_waits ?? [];
  const startups = tool.startups ?? [];
  const waitMs =
    Number.isFinite(tool.wait_duration_ms) && tool.wait_duration_ms! > 0
      ? tool.wait_duration_ms!
      : waits.reduce((sum, entry) => sum + (Number.isFinite(entry.wait_ms) ? Math.max(0, entry.wait_ms) : 0), 0);
  const startupMs =
    Number.isFinite(tool.startup_duration_ms) && tool.startup_duration_ms! > 0
      ? tool.startup_duration_ms!
      : 0;
  const runMs =
    !active && Number.isFinite(tool.run_duration_ms) && tool.run_duration_ms! >= 0
      ? tool.run_duration_ms!
      : totalMs !== undefined && waitMs > 0
        ? Math.max(0, totalMs - waitMs)
        : totalMs;
  return { runMs, waitMs, startupMs, totalMs, waits, startups };
}

/** Tick only mounted active calls with a real start time, and stop at completion. */
export function useToolDuration(tool: ToolInvocation | undefined): number | undefined {
  const ticking = Boolean(
    tool &&
      (tool.state === 'running' || tool.state === 'pending') &&
      !tool.completed_at &&
      Number.isFinite(Date.parse(tool.started_at ?? '')),
  );
  const now = useSharedNow(ticking);
  return toolDuration(tool, now);
}

/** Live work/wait timing for a single tool invocation. */
export function useToolTiming(tool: ToolInvocation | undefined): ToolTiming {
  const ticking = Boolean(
    tool &&
      (tool.state === 'running' || tool.state === 'pending') &&
      !tool.completed_at &&
      Number.isFinite(Date.parse(tool.started_at ?? '')),
  );
  const now = useSharedNow(ticking);
  return toolTiming(tool, now);
}

/** Format a duration in plain short units: "44s", "8m 7s", "0.8s". */
export function formatTimingSpan(ms: number): string {
  return formatDuration(Math.max(0, ms), 'elapsed');
}

/** Human label for a cold-start phase ("Browser", "Python kernel"). */
export function formatStartupLabel(startup: ToolStartupSpan): string {
  const label = startup.label?.trim();
  if (label) {
    switch (label.toLowerCase()) {
      case 'browser':
        return t`Browser`;
      case 'python kernel':
        return t`Python kernel`;
      default:
        return label;
    }
  }
  switch (startup.component.trim().toLowerCase()) {
    case 'browser':
      return t`Browser`;
    case 'python_kernel':
      return t`Python kernel`;
    default:
      return startup.component.replace(/[_-]+/gu, ' ').trim() || t`startup`;
  }
}

/** Whether a cold-start span overlapped any recorded approval wait. */
export function startupOverlappedWait(
  startup: ToolStartupSpan,
  waits: readonly ToolApprovalWait[],
): boolean {
  if (!waits.length) return false;
  const start = Date.parse(startup.started_at ?? '');
  const end = Date.parse(startup.completed_at ?? '');
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false;
  return waits.some((wait) => {
    const wStart = Date.parse(wait.opened_at);
    const wEnd = Date.parse(wait.answered_at);
    return Number.isFinite(wStart) && Number.isFinite(wEnd) && Math.min(end, wEnd) > Math.max(start, wStart);
  });
}

function startupClause(timing: ToolTiming): string | undefined {
  if (timing.startupMs <= 0) return undefined;
  const startup = formatTimingSpan(timing.startupMs);
  const labels = Array.from(
    new Set(
      timing.startups
        .filter((entry) => entry.duration_ms > 0)
        .map((entry) => formatStartupLabel(entry)),
    ),
  );
  if (labels.length === 1) {
    const target = labels[0]!;
    return t`${ph({ startup })} starting ${ph({ target })}`;
  }
  if (labels.length > 1) {
    const target = labels.join(', ');
    return t`${ph({ startup })} starting ${ph({ target })}`;
  }
  return t`${ph({ startup })} starting up`;
}

/**
 * Plain-word timing for a tool row, row group, or Flow item.
 * Shows work time alone when there was no approval wait or cold start; shows
 * startup time inside the run time and both times without a middle dot when needed.
 */
export function formatToolElapsed(timing: ToolTiming, active: boolean): string | undefined {
  const startup = startupClause(timing);
  if (timing.waitMs > 0) {
    const run = formatTimingSpan(timing.runMs ?? 0);
    const wait = formatTimingSpan(timing.waitMs);
    if (startup) {
      return active
        ? t`Running ${ph({ run })} (${ph({ startup })}), waited ${ph({ wait })} for you`
        : t`Ran ${ph({ run })} (${ph({ startup })}), waited ${ph({ wait })} for you`;
    }
    return active
      ? t`Running ${ph({ run })}, waited ${ph({ wait })} for you`
      : t`Ran ${ph({ run })}, waited ${ph({ wait })} for you`;
  }
  if (timing.runMs === undefined) return undefined;
  if (startup) {
    const run = formatTimingSpan(timing.runMs);
    return active
      ? t`Running ${ph({ run })} (${ph({ startup })})`
      : t`Ran ${ph({ run })} (${ph({ startup })})`;
  }
  return formatDuration(timing.runMs, 'elapsed');
}

/** Sum work, startup, and approval-wait time across top-level calls in a row group. */
export function aggregateToolTiming(tools: readonly ToolInvocation[]): ToolTiming {
  const now = Date.now();
  const topLevel = tools.filter((tool) => !tool.parent_call_id);
  const source = topLevel.length > 0 ? topLevel : tools;
  let runMs = 0;
  let waitMs = 0;
  let startupMs = 0;
  let totalMs = 0;
  let hasRun = false;
  let hasTotal = false;
  const waits: ToolApprovalWait[] = [];
  const startups: ToolStartupSpan[] = [];
  for (const tool of source) {
    const timing = toolTiming(tool, now);
    if (timing.runMs !== undefined) {
      runMs += timing.runMs;
      hasRun = true;
    }
    if (timing.totalMs !== undefined) {
      totalMs += timing.totalMs;
      hasTotal = true;
    }
    waitMs += timing.waitMs;
    startupMs += timing.startupMs;
    waits.push(...timing.waits);
    startups.push(...timing.startups);
  }
  return {
    runMs: hasRun ? runMs : undefined,
    waitMs,
    startupMs,
    totalMs: hasTotal ? totalMs : undefined,
    waits,
    startups,
  };
}

/** Human answer label for a recorded approval wait's `grant` field. */
export function formatApprovalGrant(grant: string): string {
  switch (grant.trim().toLowerCase()) {
    case 'allow_once':
    case 'allow':
    case 'approved':
    case 'approve':
      return t`Approved once`;
    case 'allow_session':
      return t`Approved for this conversation`;
    case 'allow_workspace':
      return t`Approved for this workspace`;
    case 'allow_always':
      return t`Always approved`;
    case 'deny':
    case 'denied':
    case 'reject':
    case 'rejected':
      return t`Denied`;
    case 'timeout':
    case 'expired':
      return t`Timed out`;
    case 'cancelled':
    case 'canceled':
      return t`Cancelled`;
    default:
      return grant || t`Answered`;
  }
}

/** What an approval wait asked about: the browser host, or the tool's human title. */
export function formatApprovalTarget(wait: ToolApprovalWait, fallbackTitle: string): string {
  if (wait.host?.trim()) return wait.host.trim();
  const kind = wait.kind?.trim();
  if (kind && !['tool', 'permission', 'approval'].includes(kind.toLowerCase())) {
    return getToolActionLabel({ id: '', session_id: '', name: kind, state: 'succeeded' });
  }
  return fallbackTitle;
}
