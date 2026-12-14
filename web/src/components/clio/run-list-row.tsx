import {
  BotIcon,
  CheckIcon,
  MessageCircleQuestionIcon,
  TriangleAlertIcon,
  WorkflowIcon,
  WrenchIcon,
} from 'lucide-react';
import { memo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useCountedTaskProgress } from '@/hooks/use-count-up';
import { useNow } from '@/hooks/use-now';
import { cn } from '@/lib/utils';
import { formatDuration } from '@/lib/format';
import { formatCompactRelativeTime } from '@/lib/relative-time';
import { CloseIcon, HelpIcon } from '@/lib/icon-vocabulary';
import { NamedTooltip } from '@/components/clio/primitives/icon-button';
import { ListRow } from '@/components/clio/primitives/list-row';
import { StatusIndicator } from '@/components/clio/primitives/status-indicator';
import { taskProgressLabel } from '@/components/clio/task-progress-label';
import {
  RUN_ACTIONS_WIDTH,
  RUNNING_STATES,
  compactWhen,
  elapsedSince,
  runCancelPending,
  runLook,
  runStateLabel,
} from '@/components/clio/run-presentation';
import { runSourceLabel, type RunRow, type RunSource } from '@/routes/runs-rows';
import { formatLocale } from '@/lib/locale-format';
import { ph, t } from '@lingui/core/macro';

/*
 * Under 560px with a mouse, the hover actions take no column of their own: they
 * sit over the time, which hides while they show. Touch keeps them visible.
 */
const NARROW_ACTIONS_OVERLAY =
  'pointer-fine:@max-[559px]/runs:[&_[data-slot=list-row-actions]]:absolute pointer-fine:@max-[559px]/runs:[&_[data-slot=list-row-actions]]:inset-y-0 pointer-fine:@max-[559px]/runs:[&_[data-slot=list-row-actions]]:right-1.5 pointer-fine:@max-[559px]/runs:[&_[data-slot=list-row-actions]]:z-10';
const NARROW_TIME_UNDER_ACTIONS =
  'pointer-fine:@max-[559px]/runs:group-hover/list-row:invisible pointer-fine:@max-[559px]/runs:group-focus-within/list-row:invisible pointer-fine:@max-[559px]/runs:group-has-[[aria-haspopup][aria-expanded=true]]/list-row:invisible';

const SOURCE_ICONS: Record<RunSource, typeof BotIcon> = {
  agent_task: BotIcon,
  mcp_task: WrenchIcon,
  flow: WorkflowIcon,
  unknown: HelpIcon,
};

/** What ran: an agent, a tool, a flow. */
export function RunSourceIcon({ source, className }: { source: RunSource; className?: string }) {
  const Icon = SOURCE_ICONS[source];
  return <Icon aria-hidden="true" className={className} />;
}

/** The ring of a run that has not started (spec `.ring`). */
const QUEUED_RING = (
  <span aria-hidden="true" className="block size-3 rounded-full border-[1.5px] border-faint" />
);

/**
 * A run's own 14px glyph (spec `.d-st`): a question bubble while it waits on you,
 * ⚠ when it failed or needs inspecting, a ring when queued, ✓ when done, × when
 * stopped; work in progress keeps the shared spinner.
 */
function runStatusGlyph(state: RunRow['state']): ReactNode {
  switch (state) {
    case 'waiting_user':
    case 'waiting_permission':
      return <MessageCircleQuestionIcon className="size-3.5 text-warning" />;
    case 'failed':
      return <TriangleAlertIcon className="size-3.5 text-destructive-text" />;
    case 'interrupted':
    case 'task_state_uncertain':
    case 'recovery_required':
      return <TriangleAlertIcon className="size-3.5 text-warning" />;
    case 'queued':
    case 'yielded':
      return QUEUED_RING;
    case 'completed':
      return <CheckIcon className="size-3.5 text-accent-foreground" />;
    case 'cancelled':
    case 'stopped':
    case 'paused':
      return <CloseIcon className="size-3.5 text-muted-foreground" />;
    default:
      return undefined;
  }
}

/** The status column of a run: its glyph, named by the state in words on hover. */
export function RunStatusMark({
  row,
  cancelRequested,
  className,
}: {
  row: Pick<RunRow, 'state' | 'computeSignInSiteId' | 'jobOutcome'>;
  cancelRequested: boolean;
  className?: string;
}) {
  const isTerminal =
    row.state === 'completed' ||
    row.state === 'failed' ||
    row.state === 'cancelled' ||
    row.state === 'stopped';
  const cancelPending = cancelRequested && !isTerminal;
  const look = runLook(row);
  const label = runStateLabel(row, cancelPending);
  return (
    <StatusIndicator
      className={cn('size-3.5', className)}
      display="column"
      icon={cancelPending ? undefined : runStatusGlyph(row.state)}
      label={label}
      tone={cancelPending ? 'running' : look.tone}
    />
  );
}

/**
 * The spec's `.tl2` state word beside a run's name: "running 4m" in teal,
 * "queued on ares", a red "failed", "done in 6m". The row, the tab and a job
 * card say the same thing.
 */
export function RunStateWord({
  row,
  stateLabel,
  duration,
}: {
  row: Pick<RunRow, 'state' | 'createdAt' | 'terminalAt' | 'host' | 'source' | 'jobOutcome'>;
  stateLabel: string;
  /** Preferred run duration so header, Result, and Details show the same number. */
  duration?: string;
}) {
  const running = RUNNING_STATES.includes(row.state);
  const now = useNow(running);
  if (running) {
    const time = elapsedSince(row.createdAt, now);
    return (
      <span className="text-accent-foreground">
        {runLook(row).word}
        {time ? ` ${time}` : ''}
      </span>
    );
  }
  if (row.state === 'queued') {
    const host = row.source === 'flow' ? '' : row.host;
    return <span>{host ? t`Queued on ${host}` : t`Queued`}</span>;
  }
  if (row.state === 'failed') return <span className="text-destructive-text">{t`Failed`}</span>;
  if (row.state === 'completed') {
    const end = row.terminalAt ? Date.parse(row.terminalAt) : Number.NaN;
    const time = duration ?? (Number.isNaN(end) ? undefined : elapsedSince(row.createdAt, end));
    if (row.jobOutcome === 'needs_decision') {
      return <span>{time ? t`Done in ${time}, decision needed` : t`Done, decision needed`}</span>;
    }
    return <span>{time ? t`Done in ${time}` : t`Done`}</span>;
  }
  const tone = runLook(row).tone;
  return (
    <span className={tone === 'waiting' || tone === 'warning' ? 'text-warning' : undefined}>
      {stateLabel}
    </span>
  );
}

/** A run's 3px inline progress bar: a muted track with the share done filled in. */
export function RunProgressBar({ percent, className }: { percent: number; className?: string }) {
  return (
    <span
      aria-label={t`${percent}% done`}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent}
      className={cn('h-[3px] w-full overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
    >
      <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </span>
  );
}

function fullWhen(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return t`Time unavailable`;
  return new Intl.DateTimeFormat(formatLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(at));
}

/** "3 of 5" when a running task reports counted progress; it fits the state column. */
function countedProgress(progress: RunRow['progress']): string | undefined {
  const completed = progress?.completed;
  const total = progress?.total;
  return typeof completed === 'number' && typeof total === 'number' && total > 0
    ? t`${ph({ completed })} of ${ph({ total })}`
    : undefined;
}

const LIVE_STATES: ReadonlySet<RunRow['state']> = new Set([
  'running',
  'queued',
  'recovering',
  'stopping',
  'cancellation_requested',
  'pause_requested',
]);

const WAITING_STATES: ReadonlySet<RunRow['state']> = new Set([
  'waiting_user',
  'waiting_permission',
]);

/**
 * Counted progress that never steps back within one run: a producer that
 * re-reports an earlier step between phases keeps the furthest step shown.
 */
function useForwardProgress(progress: RunRow['progress'], taskId: string): RunRow['progress'] {
  const [furthest, setFurthest] = useState<{ taskId: string; total: unknown; completed: number }>();
  const completed = progress?.completed;
  if (typeof completed !== 'number') return progress;
  if (!furthest || furthest.taskId !== taskId || furthest.total !== progress?.total) {
    setFurthest({ taskId, total: progress?.total, completed });
    return progress;
  }
  if (completed > furthest.completed) {
    setFurthest({ ...furthest, completed });
    return progress;
  }
  return completed === furthest.completed
    ? progress
    : { ...progress, completed: furthest.completed };
}

/** Whole percent done, for the inline bar; undefined without counted progress. */
function progressPercent(progress: RunRow['progress']): number | undefined {
  const completed = progress?.completed;
  const total = progress?.total;
  if (typeof completed !== 'number' || typeof total !== 'number' || total <= 0) return undefined;
  return Math.max(0, Math.min(100, Math.round((completed / total) * 100)));
}

/** ↑/↓ on a run's name move to the next or previous run in its `[data-run-list]`. */
function moveBetweenRuns(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const list = event.currentTarget.closest('[data-run-list]');
  if (!list) return;
  const titles = [...list.querySelectorAll<HTMLElement>('[data-run-title]')];
  const next = titles[titles.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)];
  event.preventDefault();
  next?.focus();
}

export interface RunListRowProps {
  row: RunRow;
  cancelRequested: boolean;
  /** The Stop and More actions shown on hover (RunActions). */
  actions?: ReactNode;
  selected?: boolean;
  /** Open the run in the tab beside the list. */
  onSelect?: (row: RunRow) => void;
  /** Hide the workspace column (a conversation's own rail). */
  showWorkspace?: boolean;
  /** Open the run in place (a workbench tab) from its name. */
  onOpen?: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Keys on the run's name while it has focus (the rail's Delete and Shift+Enter). */
  onTitleKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  /** Indent this row as a child nested beneath its owning operation row. */
  nested?: boolean;
  /**
   * `rail` sizes for a narrow conversation rail: the state word always shows, so the
   * status mark is never the only cue; outcomes draw as glyphs (✓, ⚠); the source
   * icon drops, and a child agent without a timestamp shows how long it ran.
   */
  density?: 'page' | 'rail';
}

/**
 * One run on one 32px line: status mark, name, a progress bar (narrow lists
 * only; wide lists show source and workspace instead), the state word (or "3 of 5"),
 * what ran, workspace, time and hover actions. A failed run's reason takes a
 * second line. Every column has one width; source and workspace drop first as
 * the list narrows. Choosing the row opens it beside the list.
 */
export const RunListRow = memo(function RunListRow({
  row,
  cancelRequested,
  actions,
  selected = false,
  onSelect,
  showWorkspace = true,
  onOpen,
  onTitleKeyDown,
  nested = false,
  density = 'page',
}: RunListRowProps) {
  const rail = density === 'rail';
  const look = runLook(row);
  const stateLabel = runStateLabel(row, cancelRequested);
  const word = runCancelPending(row, cancelRequested)
    ? runLook({ state: 'stopping' }).word
    : look.word;
  const forward = useForwardProgress(row.progress, row.taskId);
  const shownProgress = useCountedTaskProgress(forward, row.taskId);
  const progress = taskProgressLabel(shownProgress, row.taskKind, row.statusDetail);
  const counted = look.tone === 'running' ? countedProgress(forward) : undefined;
  const percent = look.tone === 'running' ? progressPercent(forward) : undefined;
  const elapsed =
    row.elapsedMs !== undefined && Number.isFinite(row.elapsedMs) && row.elapsedMs >= 0
      ? row.elapsedMs
      : undefined;
  // A live run shows how long it has been going; a waiting row shows its relative age
  // using the same shared formatter as file cards and sidebar timestamps.
  const startedAt = row.createdAt ? Date.parse(row.createdAt) : Number.NaN;
  const live = LIVE_STATES.has(row.state) && !Number.isNaN(startedAt);
  const waiting = WAITING_STATES.has(row.state) && !Number.isNaN(startedAt);
  const now = useNow(live || waiting);
  const runningFor = live ? Math.max(0, now - startedAt) : undefined;
  const reason =
    row.statusReason && row.state !== 'task_state_uncertain' ? row.statusReason : undefined;
  // A run that still reports progress updates every few seconds: its age, not its last tick.
  const when =
    (look.tone === 'running' || look.tone === 'waiting' || row.state === 'queued'
      ? row.createdAt
      : row.terminalAt) ?? row.updatedAt;
  const where = row.source === 'flow' ? row.placement : row.host || t`Host unavailable`;
  const source =
    row.source === 'flow'
      ? runSourceLabel('flow')
      : t`${ph({ source: runSourceLabel(row.source) })} on ${ph({ where })}`;
  const select = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (!event.currentTarget.contains(target)) return;
    if (target.closest('[data-slot=list-row-actions]')) return;
    onSelect?.(row);
  };
  const jobDuration =
    row.jobDurationMs !== undefined &&
    Number.isFinite(row.jobDurationMs) &&
    row.jobDurationMs >= 0
      ? row.jobDurationMs
      : undefined;
  return (
    <ListRow
      className={cn(
        reason ? 'min-h-[44px] cursor-default' : 'h-8 cursor-default text-menu',
        // The name's span truncates and would clip a ring drawn on the name itself.
        'has-[[data-run-title]:focus-visible]:ring-1 has-[[data-run-title]:focus-visible]:ring-ring has-[[data-run-title]:focus-visible]:ring-inset',
        // A narrow list doesn't reserve the hover actions' column: they cover the time instead.
        !rail && NARROW_ACTIONS_OVERLAY,
        nested && 'pl-6',
      )}
      data-run-child={nested ? '' : undefined}
      data-run-state={row.state}
      layout={reason ? 'stacked' : 'inline'}
      onClick={select}
      selected={selected}
      status={<RunStatusMark cancelRequested={cancelRequested} row={row} />}
      title={
        <button
          aria-current={selected ? 'true' : undefined}
          className="max-w-full truncate text-left outline-none"
          data-rail-row={rail ? '' : undefined}
          data-run-title=""
          onClick={onOpen}
          onKeyDown={(event) => {
            onTitleKeyDown?.(event);
            if (!event.defaultPrevented) moveBetweenRuns(event);
          }}
          data-hint={progress ? `${row.label}: ${progress}` : row.label}
          type="button"
        >
          {row.label}
        </button>
      }
      description={
        reason ? (
          <span
            className={
              row.computeSignInSiteId
                ? 'text-label text-muted-foreground'
                : 'text-label text-destructive'
            }
          >
            {reason}
          </span>
        ) : undefined
      }
      columns={
        <>
          {/* The box is narrow: it gives the name the progress slot when there is no percent. */}
          {rail && percent === undefined ? null : (
            <span
              className="flex w-[34px] shrink-0 items-center @[560px]/runs:hidden"
              data-slot="run-progress"
            >
              {percent === undefined ? null : <RunProgressBar percent={percent} />}
            </span>
          )}
          <span
            className="shrink-0 text-caption whitespace-nowrap text-muted-foreground tabular-nums"
            data-slot="run-state-word"
            data-hint={progress ?? stateLabel}
          >
            {counted ?? word}
          </span>
          {!rail && jobDuration !== undefined && runningFor === undefined ? (
            <span
              className="hidden w-[44px] shrink-0 text-right text-caption text-muted-foreground tabular-nums @[380px]/runs:inline"
              data-hint={t`Ran for ${ph({ duration: formatDuration(jobDuration) })}`}
              data-slot="run-job-duration"
            >
              {formatDuration(jobDuration, 'compact')}
            </span>
          ) : null}
          {rail ? null : (
            <NamedTooltip label={source}>
              <span className="hidden w-3.5 shrink-0 text-muted-foreground @[560px]/runs:flex">
                <RunSourceIcon className="size-3.5" source={row.source} />
                <span className="sr-only">{source}</span>
              </span>
            </NamedTooltip>
          )}
          {showWorkspace ? (
            <span
              className="hidden w-[92px] shrink-0 truncate text-caption text-muted-foreground @[680px]/runs:block"
              data-hint={row.workspaceLabel}
            >
              {row.workspaceLabelFields.name}
            </span>
          ) : null}
          {runningFor !== undefined ? (
            <span
              className={cn(
                'w-[30px] shrink-0 text-right text-caption text-muted-foreground tabular-nums',
                !rail && NARROW_TIME_UNDER_ACTIONS,
              )}
              data-hint={t`Running for ${ph({ duration: formatDuration(runningFor) })}`}
            >
              {formatDuration(runningFor, 'compact')}
            </span>
          ) : waiting ? (
            <time
              className={cn(
                'min-w-[52px] shrink-0 text-right text-caption whitespace-nowrap text-muted-foreground tabular-nums',
                !rail && NARROW_TIME_UNDER_ACTIONS,
              )}
              dateTime={when}
              data-hint={fullWhen(when)}
            >
              {formatCompactRelativeTime(when, now)}
            </time>
          ) : rail && !row.updatedAt ? (
            elapsed === undefined ? null : (
              <span
                className="w-[30px] shrink-0 text-right text-caption text-muted-foreground tabular-nums"
                data-hint={t`Ran for ${ph({ duration: formatDuration(elapsed) })}`}
              >
                {formatDuration(elapsed, 'compact')}
              </span>
            )
          ) : (
            <time
              className={cn(
                'min-w-[52px] shrink-0 text-right text-caption whitespace-nowrap text-muted-foreground tabular-nums',
                !rail && NARROW_TIME_UNDER_ACTIONS,
              )}
              dateTime={when}
              data-hint={fullWhen(when)}
            >
              {compactWhen(when)}
            </time>
          )}
        </>
      }
      actions={actions ?? null}
      actionsWidth={rail ? 28 : RUN_ACTIONS_WIDTH}
    />
  );
});
