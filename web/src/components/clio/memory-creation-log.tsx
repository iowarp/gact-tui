import type { MemoryCreationRun, MemoryStageUsage } from '@clio/core/v3';
import { useInfiniteQuery } from '@tanstack/react-query';
import { MessageSquareIcon, UploadIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@clio/view-kit/react/button';
import { Skeleton } from '@clio/view-kit/react/skeleton';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { EditIcon, RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { memoryQueryKeys } from '@/lib/memory-cache';
import {
  preservedSettingsRouteState,
  type SettingsRouteState,
} from '@/lib/settings-window-route';
import { useConnectionSettings } from '@/providers/connection-provider';
import { memoryTime } from './memory-document-helpers';
import { MemoryErrorLine } from './memory-error-line';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemList, ItemRow, ItemRowTrigger } from './primitives/item-row';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator, type StatusTone } from '@clio/view-kit/react/status-indicator';
import { SettingsGroupLabel } from './settings-row';
import { ph, plural, t } from '@lingui/core/macro';
import { formatLocale, formatNumber } from '@clio/view-kit/react/locale-format';
import { Trans } from '@lingui/react/macro';

const STATES: Record<string, string> = {
  extracting: t`Reading conversation`,
  curating: t`Creating memories`,
  running: t`Creating memories`,
  completed: t`Completed`,
  no_candidates: t`Nothing to remember`,
  failed: t`Failed`,
  error: t`Failed`,
  cancelled: t`Cancelled`,
  missing: t`Run unavailable`,
  unknown: t`Outcome unknown`,
  skipped: t`Skipped`,
};
const TONES: Record<string, StatusTone> = {
  extracting: 'running',
  curating: 'running',
  running: 'running',
  completed: 'success',
  no_candidates: 'idle',
  failed: 'error',
  error: 'error',
  cancelled: 'stopped',
  missing: 'error',
  unknown: 'warning',
  skipped: 'idle',
};
const REASONS: Record<string, string> = {
  too_few_new_messages: t`Waiting for more conversation messages`,
  not_idle_yet: t`Waiting for the configured delay`,
  session_busy: t`Conversation still running`,
  pass_in_flight: t`Memory creation already running`,
  last_pass_failed: t`Previous attempt failed; waiting for new messages`,
  memory_disabled: t`Memory is off`,
  session_memory_off: t`Memory is off for this conversation`,
  no_candidates: t`No new durable facts found`,
  source_changed: t`Conversation changed while being read; another pass can read the new messages`,
  conversation_changed_during_extract: t`The conversation changed while it was being read. A later pass can read the new messages.`,
  created_by_user: t`Saved directly by you. No model call was used.`,
  already_present: t`These facts were already saved; no duplicate was added.`,
  memory_conflict: t`A memory with this subject already exists. Open it to inspect or update its facts.`,
  curator_tool_errors_no_proposals: t`The curator finished, but its memory tools failed and no changes were saved or proposed.`,
  curator_task_unavailable: t`The recorded curator task cannot be loaded. Its outcome is unknown.`,
};
/** Format a server `background.skipped` count so the number clearly refers to conversations. */
function backgroundSkippedText(reason: string, count: number): string | undefined {
  switch (reason) {
    case 'too_few_new_messages':
      return plural(count, {
        one: '# conversation waiting for new messages',
        other: '# conversations waiting for new messages',
      });
    case 'not_idle_yet':
      return plural(count, {
        one: '# conversation waiting for the configured delay',
        other: '# conversations waiting for the configured delay',
      });
    case 'session_busy':
      return plural(count, {
        one: '# conversation still running',
        other: '# conversations still running',
      });
    case 'pass_in_flight':
      return plural(count, {
        one: '# conversation already running memory creation',
        other: '# conversations already running memory creation',
      });
    case 'last_pass_failed':
      return plural(count, {
        one: '# conversation waiting for new messages after a failed attempt',
        other: '# conversations waiting for new messages after a failed attempt',
      });
    case 'session_memory_off':
      return plural(count, {
        one: '# conversation with memory off',
        other: '# conversations with memory off',
      });
    case 'memory_disabled':
      return t`Memory is off`;
    default:
      return REASONS[reason] ? `${REASONS[reason]} (${count})` : undefined;
  }
}

/** The background-pass roles, as Settings > Fleet names what they do. */
const ROLE_WORK: Record<string, string> = {
  memory_extract: t`noticing facts`,
  memory_consolidate: t`organizing memories`,
};

/** Why the background pass did not run at all, and where to fix it. */
function BackgroundBlocked({
  reason,
  roles,
  routeState,
}: {
  reason?: string;
  roles?: string[];
  routeState?: SettingsRouteState;
}) {
  if (reason !== 'lm_provider_unconfigured') return null;
  const work = (roles ?? []).map((role) => ROLE_WORK[role] ?? role.replaceAll('_', ' '));
  const named = work.length
    ? new Intl.ListFormat(formatLocale(), { type: 'conjunction' }).format(work)
    : t`creating memories`;
  const link = 'text-primary underline-offset-4 hover:underline';
  return (
    <p data-slot="memory-background-blocked">
      {work.length === 1 ? (
        <Trans>
          Background memory is off because no model is set for {named}. Choose a model for that role
          in{' '}
          <Link className={link} state={routeState} to="/settings/fleet">
            Fleet settings
          </Link>
          , or select a{' '}
          <Link className={link} state={routeState} to="/settings/providers">
            model provider
          </Link>{' '}
          to use its default model.
        </Trans>
      ) : work.length ? (
        <Trans>
          Background memory is off because no model is set for {named}. Choose a model for those
          roles in{' '}
          <Link className={link} state={routeState} to="/settings/fleet">
            Fleet settings
          </Link>
          , or select a{' '}
          <Link className={link} state={routeState} to="/settings/providers">
            model provider
          </Link>{' '}
          to use its default model.
        </Trans>
      ) : (
        <Trans>
          Background memory is off because no model is set for {named}. Choose a model for the
          memory roles in{' '}
          <Link className={link} state={routeState} to="/settings/fleet">
            Fleet settings
          </Link>
          , or select a{' '}
          <Link className={link} state={routeState} to="/settings/providers">
            model provider
          </Link>{' '}
          to use its default model.
        </Trans>
      )}
    </p>
  );
}

/** A token count in the interface language, or `missing` when it was not recorded. */
function tokenCount(count: number | null | undefined, missing: string): string {
  return count === null || count === undefined ? missing : formatNumber(count);
}

function formatCostAmount(amount: number): string {
  return `$${amount.toFixed(4)}`;
}

function formatRunCost(
  costKnown: boolean,
  costUsd: number | null,
  estimatedCostUsd: number | null | undefined,
): string {
  if (costKnown && costUsd !== null) return formatCostAmount(costUsd);
  if (estimatedCostUsd !== null && estimatedCostUsd !== undefined) {
    return t`~${ph({ amount: formatCostAmount(estimatedCostUsd) })} (estimated)`;
  }
  return t`Cost unavailable`;
}

function compactRunCost(run: MemoryCreationRun): string | undefined {
  if (run.origin === 'manual') return undefined;
  if (run.usage.cost_known && run.usage.cost_usd !== null) {
    return formatCostAmount(run.usage.cost_usd);
  }
  if (run.estimated_cost_usd !== null && run.estimated_cost_usd !== undefined) {
    return `~${formatCostAmount(run.estimated_cost_usd)}`;
  }
  return undefined;
}

function stageUsageText(stage: MemoryStageUsage): string {
  const hasTokens = stage.input_tokens !== null || stage.output_tokens !== null;
  if (
    hasTokens &&
    (stage.input_tokens ?? 0) === 0 &&
    (stage.output_tokens ?? 0) === 0 &&
    (stage.cost_usd ?? stage.estimated_cost_usd ?? 0) === 0
  ) {
    return t`No model call`;
  }
  const unknownInput = t`Unknown`;
  const unknownOutput = t({ message: 'unknown', context: 'token count' });
  const tokens = hasTokens
    ? t`${ph({ input: tokenCount(stage.input_tokens, unknownInput) })} in, ${ph({ output: tokenCount(stage.output_tokens, unknownOutput) })} out`
    : t`Tokens unavailable`;
  const cost = formatRunCost(stage.cost_known, stage.cost_usd, stage.estimated_cost_usd);
  return stage.cost_known || stage.estimated_cost_usd != null
    ? t`${ph({ tokens })} (${ph({ cost })})`
    : tokens;
}

function runDetails(run: MemoryCreationRun): KeyValueItem[] {
  const unknownInput = t`Unknown`;
  const unknownOutput = t({ message: 'unknown', context: 'token count' });
  const items: KeyValueItem[] = [
    { label: t`Extraction model`, value: run.models.extract?.model_id || t`Not recorded` },
    { label: t`Curator model`, value: run.models.curator?.model_id || t`Not started` },
    {
      label: t`Total model usage`,
      value:
        run.usage.input_tokens !== null || run.usage.output_tokens !== null
          ? t`${ph({ input: tokenCount(run.usage.input_tokens, unknownInput) })} input, ${ph({ output: tokenCount(run.usage.output_tokens, unknownOutput) })} output tokens`
          : t`Token usage unavailable`,
    },
    {
      label: t`Total cost`,
      value: formatRunCost(run.usage.cost_known, run.usage.cost_usd, run.estimated_cost_usd),
    },
  ];
  if (run.stage_usage) {
    items.push(
      { label: t`Extraction usage`, value: stageUsageText(run.stage_usage.extract) },
      { label: t`Curator usage`, value: stageUsageText(run.stage_usage.curator) },
    );
  }
  if (run.extract) {
    const excluded = Object.values(run.extract.dropped).reduce((sum, n) => sum + n, 0);
    const kept = run.extract.kept;
    const returned = run.extract.returned;
    items.push({
      label: t`Candidate facts`,
      value: excluded
        ? t`${kept} kept of ${returned}, ${excluded} excluded`
        : t`${kept} kept of ${returned}`,
    });
  }
  if (run.completed_at) items.push({ label: t`Finished`, value: memoryTime(run.completed_at) });
  return items;
}

function memoryHref(target?: string): string {
  return target
    ? `/settings/memory?${new URLSearchParams({ view: 'memories', doc: target })}`
    : '/settings/memory?view=memories';
}

function Run({
  run,
  expanded,
  onToggle,
  routeState,
  sessionHref,
  sessionTitle,
  targetLabel,
}: {
  run: MemoryCreationRun;
  expanded: boolean;
  onToggle: () => void;
  routeState?: SettingsRouteState;
  sessionHref: (id: string) => string | undefined;
  sessionTitle: (id: string) => string;
  targetLabel: (name: string) => string;
}) {
  const runHref = (id: string) =>
    sessionHref(id) ||
    (id && run.workspace_id
      ? `/workspaces/${encodeURIComponent(run.workspace_id)}/sessions/${encodeURIComponent(id)}`
      : undefined);
  const source = runHref(run.source_session);
  const curator = runHref(run.curator_session);
  const manual = run.origin === 'manual';
  const imported = run.origin.startsWith('import:');
  const title =
    (manual ? t`Manual entry` : imported ? t`Imported text` : sessionTitle(run.source_session)) ||
    t`Memory creation`;
  const counts = run.proposal_counts;
  const result = [
    counts.accepted
      ? plural(counts.accepted, { one: '# change saved', other: '# changes saved' })
      : '',
    counts.pending ? t`${ph({ count: counts.pending })} awaiting review` : '',
    counts.rejected ? t`${ph({ count: counts.rejected })} rejected` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const failed = ['failed', 'error', 'missing'].includes(run.state);
  const knownReason = run.reason ? REASONS[run.reason] : undefined;
  const unknownReason = Boolean(failed && run.reason && !knownReason);
  const detail = run.detail?.trim() || '';
  const reasonText = knownReason ?? run.reason;
  const subject = manual ? run.targets[0]?.split('/').at(-1)?.replaceAll('-', ' ') : undefined;
  const failureText = knownReason
    ? knownReason
    : unknownReason
      ? t`Something went wrong`
      : t`No failure reason recorded`;
  const summary = failed
    ? subject
      ? t`${ph({ subject })}: ${ph({ reason: failureText })}`
      : failureText
    : manual
      ? subject || t`Saved without a model call`
      : result ||
        (run.extract
          ? plural(run.extract.kept, { one: '# candidate fact', other: '# candidate facts' })
          : t`View run details`);
  const isConflict = failed && run.reason === 'memory_conflict';
  const conflictTarget = isConflict ? run.targets[0] : undefined;
  const expandedTargets =
    isConflict && run.targets.length === 1 ? [] : manual && failed ? [] : run.targets;
  const showExpandedReason = Boolean(reasonText && !failed);
  const showExpandedFailure = Boolean(failed && !knownReason && (detail || unknownReason));
  const hasExpandedLinks = Boolean(
    source || curator || expandedTargets.length || counts.pending,
  );
  const hasExpandedContent =
    !manual ||
    showExpandedReason ||
    showExpandedFailure ||
    hasExpandedLinks ||
    Boolean(run.source_session && !source);
  const state = run.reason === 'no_candidates' ? 'no_candidates' : run.state;
  const Icon = manual ? EditIcon : imported ? UploadIcon : MessageSquareIcon;
  const cost = compactRunCost(run);
  return (
    <div>
      <ItemRow
        icon={<Icon />}
        meta={
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className={failed ? 'min-w-0' : 'min-w-0 truncate'}>{summary}</span>
            {cost ? <span className="shrink-0 font-mono tabular-nums">{cost}</span> : null}
            <time className="shrink-0" dateTime={run.started_at}>
              {memoryTime(run.started_at)}
            </time>
          </span>
        }
        selected={hasExpandedContent && expanded}
        slot={
          isConflict ? (
            <Button asChild size="xs" variant="outline">
              <Link state={routeState} to={memoryHref(conflictTarget)}>
                {conflictTarget ? t`Open memory` : t`Open Memories`}
              </Link>
            </Button>
          ) : undefined
        }
        status={
          <StatusIndicator
            label={STATES[state] ?? state.replaceAll('_', ' ')}
            tone={TONES[state] ?? 'info'}
          />
        }
        title={
          hasExpandedContent ? (
            <ItemRowTrigger aria-expanded={expanded} onClick={onToggle}>
              {title}
            </ItemRowTrigger>
          ) : (
            title
          )
        }
        wrapMeta={failed}
      />
      {hasExpandedContent && expanded ? (
        <div className="grid min-w-0 gap-3 border-b border-border/70 py-3 pr-2 pl-10 text-menu">
          {showExpandedFailure ? (
            <div className="grid min-w-0 gap-1">
              {detail ? <p className="break-words text-destructive">{detail}</p> : null}
              {unknownReason ? (
                <p className="font-mono text-xs text-muted-foreground">{run.reason}</p>
              ) : null}
            </div>
          ) : null}
          {showExpandedReason ? <p className="text-muted-foreground">{reasonText}</p> : null}
          {!manual ? <KeyValueGrid className="max-w-md" items={runDetails(run)} /> : null}
          {hasExpandedLinks ? (
            <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
              {source ? (
                <Button asChild className="h-auto p-0 text-menu" variant="link">
                  <Link to={source}>{t`Source conversation`}</Link>
                </Button>
              ) : null}
              {curator ? (
                <Button asChild className="h-auto p-0 text-menu" variant="link">
                  <Link to={curator}>{t`Curator conversation`}</Link>
                </Button>
              ) : null}
              {expandedTargets.map((target) => (
                <Button asChild className="h-auto p-0 text-menu" key={target} variant="link">
                  <Link state={routeState} to={memoryHref(target)}>
                    {targetLabel(target)}
                  </Link>
                </Button>
              ))}
              {counts.pending ? (
                <Button asChild className="h-auto p-0 text-menu" variant="link">
                  <Link state={routeState} to="/settings/memory?view=review">
                    {t`Review proposed changes`}
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : null}
          {run.source_session && !source ? (
            <p className="min-w-0 truncate text-muted-foreground">
              <Trans>
                Source conversation is not loaded:{' '}
                <span className="font-mono">{run.source_session}</span>
              </Trans>
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Show recorded asynchronous memory attempts, including failures and empty extractions. */
export function MemoryCreationLog({
  sessionHref,
  sessionTitle,
  targetLabel,
  onSessionIds,
}: {
  sessionHref: (id: string) => string | undefined;
  sessionTitle: (id: string) => string;
  targetLabel: (name: string) => string;
  /** The sessions the shown runs name, so their titles and links can be resolved. */
  onSessionIds?: (sessionIds: readonly string[]) => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const location = useLocation();
  const scope = connectionScope(settings);
  const routeState = preservedSettingsRouteState(location, settings);
  const [open, setOpen] = useState<string>();
  const log = useInfiniteQuery({
    queryKey: memoryQueryKeys.creationRuns(scope),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => repository.memoryCreationRuns(pageParam, signal),
    getNextPageParam: (page) => page.next_cursor || undefined,
    refetchInterval: 10_000,
  });
  const runs = useMemo(() => log.data?.pages.flatMap((page) => page.runs) ?? [], [log.data]);
  useEffect(() => {
    onSessionIds?.(runs.flatMap((run) => [run.source_session, run.curator_session]));
  }, [onSessionIds, runs]);
  const background = log.data?.pages[0]?.background;
  const waiting = Object.entries(background?.skipped ?? {})
    .map(([reason, n]) => backgroundSkippedText(reason, n))
    .filter((entry): entry is string => Boolean(entry));
  return (
    <div className="grid min-w-0">
      <SettingsGroupLabel
        actions={
          <IconButton
            disabled={log.isFetching}
            icon={<RefreshIcon />}
            label={t`Refresh`}
            onClick={() => void log.refetch()}
            size="sm"
          />
        }
      >
        {t`Background memory`}
      </SettingsGroupLabel>
      {background ? (
        <div className="grid gap-1 pb-3 text-menu text-muted-foreground">
          <p>
            {background.off
              ? t`Background memory is off.`
              : background.last_tick
                ? t`Last checked ${ph({ time: memoryTime(background.last_tick) })}`
                : t`No background check recorded yet.`}
          </p>
          <BackgroundBlocked
            reason={background.skipped_reason}
            roles={background.roles}
            routeState={routeState}
          />
          {waiting.length ? <p>{waiting.join(', ')}</p> : null}
        </div>
      ) : null}
      <SettingsGroupLabel>{t`Runs`}</SettingsGroupLabel>
      {log.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {log.error ? (
        <MemoryErrorLine
          error={log.error}
          onRetry={() => void log.refetch()}
          what={t`Memory creation runs could not be loaded.`}
        />
      ) : null}
      {!log.isPending && !log.error && !runs.length ? (
        <StateView kind="empty" size="row" title={t`No memory creation runs recorded yet`} />
      ) : null}
      {runs.length ? (
        <ItemList label={t`Memory creation runs`}>
          {runs.map((run) => (
            <Run
              expanded={open === run.id}
              key={run.id}
              onToggle={() => setOpen((current) => (current === run.id ? undefined : run.id))}
              routeState={routeState}
              run={run}
              sessionHref={sessionHref}
              sessionTitle={sessionTitle}
              targetLabel={targetLabel}
            />
          ))}
        </ItemList>
      ) : null}
      {log.hasNextPage ? (
        <div className="pt-3">
          <Button
            disabled={log.isFetchingNextPage}
            onClick={() => void log.fetchNextPage()}
            size="sm"
            variant="outline"
          >
            {t`Load earlier runs`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
