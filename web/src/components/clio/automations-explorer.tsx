import type {
  CreateScheduledTurnInput,
  ScheduleRun,
  ScheduleRunOutcome,
  ScheduledTurn,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  Clock3Icon,
  MessageSquareIcon,
  PlayIcon,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { Switch } from '@/components/ui/switch';
import { useRepository } from '@/hooks/use-repository';
import { AddIcon, DeleteIcon, EditIcon } from '@clio/view-kit/react/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { isPrimarySession } from '@/lib/recent-sessions';
import { rowArrowKeyDown } from '@/lib/row-arrow-keys';
import { recentSessionsWith } from '@/lib/session-pages';
import { cn } from '@clio/view-kit/react/cn';
import { workspaceName } from '@/lib/workspace-labels';
import { useConnectionSettings } from '@/providers/connection-provider';
import { IconButton, NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ItemList } from './primitives/item-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator, type StatusTone } from '@clio/view-kit/react/status-indicator';
import { Tag } from './primitives/tag';
import { ProviderConnectCard } from './a2ui-connect-card';
import { ScheduleDialog } from './settings-schedule-dialog';
import { ScheduleWords, type ScheduleSelectOption } from './settings-schedule-fields';
import { ScheduleRow } from './settings-schedule-row';
import { formatDateTime, scheduleStatus } from './settings-schedule-time';
import { GroupLabel } from './workbench-list-rows';
import { ph, t } from '@lingui/core/macro';

type DialogState = { mode: 'new'; key: number } | { mode: 'edit'; schedule: ScheduledTurn };

function runOutcomePresentation(outcome: ScheduleRunOutcome): { tone: StatusTone; label: string } {
  switch (outcome) {
    case 'completed':
      return { tone: 'success', label: t`Completed` };
    case 'failed':
      return { tone: 'error', label: t`Failed` };
    case 'stopped':
      return { tone: 'stopped', label: t`Stopped` };
    case 'running':
      return { tone: 'running', label: t`Running` };
    case 'queued':
      return { tone: 'waiting', label: t`Queued` };
    default:
      return { tone: 'idle', label: t`Queued` };
  }
}

function scrollToMessageIfPresent(messageId?: string) {
  if (!messageId) return false;
  const target = document.querySelector<HTMLElement>(
    `[data-message-id="${CSS.escape(messageId)}"]`,
  );
  if (!target) return false;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return true;
}

/**
 * Automations workbench tab: shows this conversation's schedules first, an
 * "All conversations" section collapsed by default below, and a detail view
 * with Instructions, Trigger, "Runs in", Run now, and Run history.
 */
export function AutomationsExplorer({
  workspaceId,
  sessionId,
  selectedId,
  onSelectedChange,
}: {
  workspaceId: string;
  sessionId: string;
  selectedId?: string;
  onSelectedChange: (scheduleId: string | undefined) => void;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const [globalOpen, setGlobalOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);

  const allSchedulesQuery = useQuery({
    queryKey: queryKeys.key('all-scheduled-turns', settings.endpoint),
    queryFn: ({ signal }) => repository.allScheduledTurns(signal),
  });
  const sessionSchedulesQuery = useQuery({
    enabled: Boolean(sessionId),
    queryKey: queryKeys.key('scheduled-turns', settings.endpoint, sessionId),
    queryFn: ({ signal }) => repository.scheduledTurns(sessionId, signal),
  });
  const sessionsQuery = useQuery({
    queryKey: queryKeys.key('session-pages', settings.endpoint, 'schedules', sessionId),
    queryFn: ({ signal }) => recentSessionsWith(repository, { ids: [sessionId] }, signal),
  });
  const workspacesQuery = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
  });

  const availableSessions = useMemo(
    () =>
      (sessionsQuery.data ?? []).filter((session) => !session.archived && isPrimarySession(session)),
    [sessionsQuery.data],
  );
  const sessionById = useMemo(
    () => new Map((sessionsQuery.data ?? []).map((item) => [item.id, item])),
    [sessionsQuery.data],
  );
  const workspaceNameById = useMemo(
    () => new Map((workspacesQuery.data ?? []).map((item) => [item.id, workspaceName(item)])),
    [workspacesQuery.data],
  );
  const sessionOptions = useMemo<ScheduleSelectOption[]>(
    () =>
      availableSessions.map((session) => ({
        value: session.id,
        label: session.title || t`Untitled conversation`,
        hint: workspaceNameById.get(session.workspace_id),
      })),
    [availableSessions, workspaceNameById],
  );

  const serviceTimezone =
    allSchedulesQuery.data?.timezone || sessionSchedulesQuery.data?.timezone || '';

  const globalSchedules = useMemo(
    () => allSchedulesQuery.data?.schedules ?? [],
    [allSchedulesQuery.data?.schedules],
  );
  const sessionSchedulesData = sessionSchedulesQuery.data?.schedules;
  const sessionSchedules = useMemo(() => {
    if (sessionSchedulesData) return sessionSchedulesData;
    return globalSchedules.filter((item) => item.session_id === sessionId);
  }, [globalSchedules, sessionId, sessionSchedulesData]);

  const selectedSchedule = useMemo(() => {
    if (!selectedId) return undefined;
    return (
      sessionSchedules.find((item) => item.id === selectedId) ??
      globalSchedules.find((item) => item.id === selectedId)
    );
  }, [globalSchedules, selectedId, sessionSchedules]);

  const conversationLabel = useCallback(
    (schedule: ScheduledTurn) => {
      if (schedule.session_title) return schedule.session_title;
      const matched = sessionById.get(schedule.session_id);
      return matched?.title || t`Untitled conversation`;
    },
    [sessionById],
  );

  const conversationWorkspaceId = useCallback(
    (schedule: ScheduledTurn) => {
      if (schedule.workspace_id) return schedule.workspace_id;
      return sessionById.get(schedule.session_id)?.workspace_id ?? workspaceId;
    },
    [sessionById, workspaceId],
  );

  const invalidateSchedules = useCallback(
    async (targetSessionId?: string, scheduleId?: string) => {
      const tasks: Promise<unknown>[] = [
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('all-scheduled-turns', settings.endpoint),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('scheduled-turns', settings.endpoint, sessionId),
        }),
      ];
      if (targetSessionId && targetSessionId !== sessionId) {
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('scheduled-turns', settings.endpoint, targetSessionId),
          }),
        );
      }
      if (scheduleId) {
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('schedule-runs', settings.endpoint, scheduleId),
          }),
        );
      }
      await Promise.all(tasks);
    },
    [queryClient, sessionId, settings.endpoint],
  );

  const save = useMutation({
    mutationFn: async ({
      targetSessionId,
      input,
      replaces,
    }: {
      targetSessionId: string;
      input: CreateScheduledTurnInput;
      replaces?: ScheduledTurn;
    }) => {
      const created = await repository.createScheduledTurn(targetSessionId, input);
      if (replaces) {
        if (!replaces.enabled)
          await repository.setScheduleEnabled(targetSessionId, created.id, false);
        await repository.deleteScheduledTurn(replaces.id);
      }
      return created;
    },
    onSuccess: async (created, { targetSessionId, replaces }) => {
      setDialog(null);
      if (replaces && selectedId === replaces.id) onSelectedChange(created.id);
      await invalidateSchedules(targetSessionId, created.id);
      toast.success(replaces ? t`Automation updated` : t`Automation created`);
    },
    onError: () => toast.error(t`Automation was not saved`),
  });

  const toggle = useMutation({
    mutationFn: (schedule: ScheduledTurn) =>
      repository.setScheduleEnabled(
        schedule.session_id || sessionId,
        schedule.id,
        !schedule.enabled,
      ),
    onSuccess: async (_result, schedule) => {
      await invalidateSchedules(schedule.session_id, schedule.id);
      toast.success(schedule.enabled ? t`Automation paused` : t`Automation resumed`);
    },
    onError: () => toast.error(t`Automation was not changed`),
  });

  const remove = useMutation({
    mutationFn: (schedule: ScheduledTurn) => repository.deleteScheduledTurn(schedule.id),
    onSuccess: async (_result, schedule) => {
      if (selectedId === schedule.id) onSelectedChange(undefined);
      await invalidateSchedules(schedule.session_id, schedule.id);
      toast.success(t`Automation deleted`);
    },
    onError: () => toast.error(t`Automation was not deleted`),
  });

  const runNow = useMutation({
    mutationFn: (schedule: ScheduledTurn) => repository.runScheduleNow(schedule.id),
    onSuccess: async (_result, schedule) => {
      await invalidateSchedules(schedule.session_id, schedule.id);
      toast.success(t`Automation started`);
    },
    onError: () => toast.error(t`Automation could not be started`),
  });

  const busy = save.isPending || toggle.isPending || remove.isPending || runNow.isPending;
  const canAdd = Boolean(sessionId || availableSessions.length);

  const openConversation = useCallback(
    (schedule: ScheduledTurn, messageId?: string) => {
      if (schedule.session_id === sessionId) {
        if (messageId) scrollToMessageIfPresent(messageId);
        return;
      }
      const wsId = conversationWorkspaceId(schedule);
      void navigate(
        `/workspaces/${encodeURIComponent(wsId)}/sessions/${encodeURIComponent(schedule.session_id)}`,
      );
    },
    [conversationWorkspaceId, navigate, sessionId],
  );

  const dialogNode = (
    <ScheduleDialog
      key={dialog ? (dialog.mode === 'new' ? `new-${dialog.key}` : dialog.schedule.id) : 'closed'}
      onOpenChange={(open) => {
        if (!open) setDialog(null);
      }}
      onSubmit={(targetSessionId, input) =>
        save.mutate({
          targetSessionId,
          input,
          replaces: dialog?.mode === 'edit' ? dialog.schedule : undefined,
        })
      }
      open={dialog !== null}
      pending={save.isPending}
      schedule={dialog?.mode === 'edit' ? dialog.schedule : undefined}
      serviceTimezone={serviceTimezone}
      sessionId={
        dialog?.mode === 'edit'
          ? dialog.schedule.session_id
          : sessionId || (availableSessions[0]?.id ?? '')
      }
      sessions={sessionOptions}
    />
  );

  if (selectedSchedule) {
    return (
      <>
        <AutomationDetail
          busy={busy}
          conversationTitle={conversationLabel(selectedSchedule)}
          isCurrentConversation={selectedSchedule.session_id === sessionId}
          onBack={() => onSelectedChange(undefined)}
          onDelete={() => remove.mutate(selectedSchedule)}
          onEdit={() => setDialog({ mode: 'edit', schedule: selectedSchedule })}
          onOpenConversation={(messageId) => openConversation(selectedSchedule, messageId)}
          onRunNow={() => runNow.mutate(selectedSchedule)}
          onToggle={() => toggle.mutate(selectedSchedule)}
          runningNow={runNow.isPending}
          schedule={selectedSchedule}
          serviceTimezone={serviceTimezone}
          workspaceLabel={workspaceNameById.get(conversationWorkspaceId(selectedSchedule))}
        />
        {dialogNode}
      </>
    );
  }

  const loadingList =
    (sessionSchedulesQuery.isPending && !sessionSchedulesQuery.data) ||
    (allSchedulesQuery.isPending && !allSchedulesQuery.data);
  const listError = sessionSchedulesQuery.error && allSchedulesQuery.error;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
        <span className="min-w-0 truncate text-xs font-medium text-foreground">
          {t`Automations`}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            disabled={!canAdd}
            icon={<AddIcon />}
            label={t`New automation`}
            onClick={() => setDialog({ mode: 'new', key: Date.now() })}
            size="sm"
            tooltipSide="bottom"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" data-row-keys="" onKeyDown={rowArrowKeyDown}>
        {loadingList ? (
          <StateView kind="loading" size="row" title={t`Loading automations…`} />
        ) : listError ? (
          <StateView
            action={{
              label: t`Retry`,
              onClick: () => {
                void sessionSchedulesQuery.refetch();
                void allSchedulesQuery.refetch();
              },
            }}
            kind="error"
            size="row"
            title={t`Automations could not be loaded`}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <section aria-label={t`This conversation`}>
              <div className="flex items-center justify-between gap-2 pr-2">
                <GroupLabel>{t`This conversation`}</GroupLabel>
                <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                  {sessionSchedules.length}
                </span>
              </div>
              {sessionSchedules.length === 0 ? (
                <div className="px-1 py-2">
                  <StateView
                    action={
                      canAdd
                        ? {
                            label: t`New automation`,
                            onClick: () => setDialog({ mode: 'new', key: Date.now() }),
                          }
                        : undefined
                    }
                    kind="empty"
                    size="row"
                    title={t`No automations in this conversation`}
                  />
                </div>
              ) : (
                <ItemList label={t`This conversation`}>
                  {sessionSchedules.map((schedule) => (
                    <ScheduleRow
                      busy={busy}
                      compact
                      key={schedule.id}
                      onDelete={(item) => remove.mutate(item)}
                      onEdit={(item) => setDialog({ mode: 'edit', schedule: item })}
                      onRunNow={(item) => runNow.mutate(item)}
                      onSelect={(item) => onSelectedChange(item.id)}
                      onToggle={(item) => toggle.mutate(item)}
                      place=""
                      schedule={schedule}
                      serviceTimezone={serviceTimezone}
                    />
                  ))}
                </ItemList>
              )}
            </section>

            <section aria-label={t`All conversations`} className="border-t border-border/50 pt-2">
              <button
                aria-expanded={globalOpen}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                onClick={() => setGlobalOpen((open) => !open)}
                type="button"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <ChevronRightIcon
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 shrink-0 transition-transform',
                      globalOpen && 'rotate-90',
                    )}
                  />
                  <span className="truncate">{t`All conversations`}</span>
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                  {globalSchedules.length}
                </span>
              </button>

              {globalOpen ? (
                allSchedulesQuery.error ? (
                  <div className="px-1 py-2">
                    <StateView
                      action={{
                        label: t`Retry`,
                        onClick: () => void allSchedulesQuery.refetch(),
                      }}
                      kind="error"
                      size="row"
                      title={t`All conversations could not be loaded`}
                    />
                  </div>
                ) : globalSchedules.length === 0 ? (
                  <div className="px-1 py-2">
                    <StateView
                      kind="empty"
                      size="row"
                      title={t`No automations in any conversation`}
                    />
                  </div>
                ) : (
                  <div className="mt-1">
                    <ItemList label={t`All conversations`}>
                      {globalSchedules.map((schedule) => (
                        <ScheduleRow
                          busy={busy}
                          compact
                          key={schedule.id}
                          onDelete={(item) => remove.mutate(item)}
                          onEdit={(item) => setDialog({ mode: 'edit', schedule: item })}
                          onRunNow={(item) => runNow.mutate(item)}
                          onSelect={(item) => onSelectedChange(item.id)}
                          onToggle={(item) => toggle.mutate(item)}
                          place={conversationLabel(schedule)}
                          schedule={schedule}
                          serviceTimezone={serviceTimezone}
                        />
                      ))}
                    </ItemList>
                  </div>
                )
              ) : null}
            </section>
          </div>
        )}
      </div>

      {dialogNode}
    </div>
  );
}

function AutomationDetail({
  schedule,
  serviceTimezone,
  conversationTitle,
  workspaceLabel,
  isCurrentConversation,
  busy,
  runningNow,
  onBack,
  onToggle,
  onEdit,
  onDelete,
  onRunNow,
  onOpenConversation,
}: {
  schedule: ScheduledTurn;
  serviceTimezone: string;
  conversationTitle: string;
  workspaceLabel?: string;
  isCurrentConversation: boolean;
  busy: boolean;
  runningNow: boolean;
  onBack: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onRunNow: () => void;
  onOpenConversation: (messageId?: string) => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const runsQuery = useQuery({
    queryKey: queryKeys.key('schedule-runs', settings.endpoint, schedule.id),
    queryFn: ({ signal }) => repository.scheduleRuns(schedule.id, signal),
    refetchInterval: (query) => {
      const runs = query.state.data?.runs;
      return runs?.some((run) => run.outcome === 'running' || run.outcome === 'queued')
        ? 3000
        : false;
    },
  });

  const status = scheduleStatus(schedule);
  const timezone = schedule.timezone || serviceTimezone;
  const nextFire = schedule.enabled ? schedule.next_fire_at || schedule.run_at : undefined;
  const pauseLabel = schedule.enabled ? t`Pause` : t`Resume`;
  const runs = runsQuery.data?.runs ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-border/60 px-2">
        <div className="flex min-w-0 items-center gap-1">
          <IconButton
            icon={<ArrowLeftIcon />}
            label={t`Back to automations`}
            onClick={onBack}
            size="sm"
            tooltipSide="bottom"
          />
          <span className="min-w-0 truncate text-xs font-medium text-foreground">
            {t`Automation`}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <NamedTooltip label={pauseLabel}>
            <span className="inline-flex items-center px-1">
              <Switch
                aria-label={pauseLabel}
                checked={schedule.enabled}
                className="cursor-pointer"
                disabled={busy}
                onCheckedChange={onToggle}
                size="sm"
              />
            </span>
          </NamedTooltip>
          <IconButton
            icon={<EditIcon />}
            label={t`Edit`}
            onClick={onEdit}
            size="sm"
            tooltipSide="bottom"
          />
          <IconButton
            icon={<DeleteIcon />}
            label={t`Delete`}
            onClick={() => setConfirmDelete((value) => !value)}
            size="sm"
            tooltipSide="bottom"
          />
        </div>
      </div>

      {confirmDelete ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/5 px-3 py-2"
          role="alert"
        >
          <span className="text-xs text-destructive">{t`Delete this automation?`}</span>
          <div className="flex items-center gap-1.5">
            <Button
              className="h-6 cursor-pointer px-2 text-xs"
              onClick={() => setConfirmDelete(false)}
              size="sm"
              variant="ghost"
            >
              {t`Keep`}
            </Button>
            <Button
              className="h-6 cursor-pointer px-2 text-xs"
              disabled={busy}
              onClick={onDelete}
              size="sm"
              variant="destructive"
            >
              {t`Delete`}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusIndicator label={status.label} tone={status.tone} />
            <Button
              className="h-7 cursor-pointer gap-1.5 px-2.5 text-xs"
              disabled={busy}
              onClick={onRunNow}
              size="sm"
              variant="default"
            >
              <PlayIcon aria-hidden="true" className="size-3.5" />
              {runningNow ? t`Starting…` : t`Run now`}
            </Button>
          </div>

          {status.detail ? (
            <p className="rounded-md border border-border/70 bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
              {status.detail}
            </p>
          ) : null}

          <section className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {t`Instructions`}
            </h3>
            <div className="rounded-md border border-border/70 bg-muted/25 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground">
              {schedule.question}
            </div>
          </section>

          <section className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {t`Trigger`}
            </h3>
            <div className="flex flex-col gap-1.5 rounded-md border border-border/70 bg-muted/25 px-3 py-2 text-xs">
              <div className="flex items-start gap-2 text-foreground">
                <Clock3Icon
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 break-words font-medium">
                  <ScheduleWords schedule={schedule} />
                </span>
              </div>
              <div className="text-muted-foreground">
                {nextFire
                  ? t`Next run ${ph({ time: formatDateTime(nextFire, timezone) })}`
                  : schedule.enabled
                    ? t`Next run not scheduled`
                    : t`Paused`}
              </div>
              {timezone ? (
                <div className="text-muted-foreground">
                  {t`Time zone ${ph({ timezone })}`}
                </div>
              ) : null}
              {schedule.recurring && schedule.cron ? (
                <div className="flex flex-wrap items-baseline gap-1.5 text-muted-foreground">
                  <span>{t`Cron`}</span>
                  <span className="font-mono text-[11px]">{schedule.cron}</span>
                </div>
              ) : null}
              <div className="text-muted-foreground">
                {schedule.overlap_policy === 'skip'
                  ? t`Skips a run while the last is still going`
                  : t`Queues a run while the last is still going`}
              </div>
            </div>
          </section>

          <section className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {t`Runs in`}
            </h3>
            <button
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/25 px-3 py-2 text-left transition-colors hover:bg-muted/60"
              onClick={() => onOpenConversation()}
              type="button"
            >
              <span className="flex min-w-0 items-center gap-2">
                <MessageSquareIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-xs font-medium text-foreground">
                    {conversationTitle}
                  </span>
                  {workspaceLabel ? (
                    <span className="truncate text-[11px] text-muted-foreground">
                      {workspaceLabel}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {isCurrentConversation ? (
                  <Tag width="auto">{t`This conversation`}</Tag>
                ) : (
                  <ArrowUpRightIcon
                    aria-hidden="true"
                    className="size-3.5 text-muted-foreground"
                  />
                )}
              </span>
            </button>
          </section>

          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                {t`Run history`}
              </h3>
              {runs.length ? (
                <span className="tabular-nums text-[11px] text-muted-foreground">
                  {runs.length}
                </span>
              ) : null}
            </div>
            {runsQuery.isPending ? (
              <StateView kind="loading" size="row" title={t`Loading run history…`} />
            ) : runsQuery.error ? (
              <StateView
                action={{ label: t`Retry`, onClick: () => void runsQuery.refetch() }}
                kind="error"
                size="row"
                title={t`Run history could not be loaded`}
              />
            ) : runs.length === 0 ? (
              <StateView kind="empty" size="row" title={t`No runs yet`} />
            ) : (
              <div className="flex flex-col gap-1">
                {runs.map((run) => (
                  <ScheduleRunRow
                    key={run.id}
                    onOpen={() => onOpenConversation(run.reply_message_id || run.message_id)}
                    onRunNow={onRunNow}
                    run={run}
                    timezone={timezone}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function formatRunDuration(firedAt: string, completedAt?: string): string {
  if (!firedAt || !completedAt) return '';
  const start = Date.parse(firedAt);
  const end = Date.parse(completedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return '';
  const seconds = Math.round((end - start) / 1000);
  if (seconds < 1) return t`< 1s`;
  if (seconds < 60) return t`${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remSeconds = seconds % 60;
  if (minutes < 60) {
    return remSeconds ? t`${minutes}m ${remSeconds}s` : t`${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes ? t`${hours}h ${remMinutes}m` : t`${hours}h`;
}

function scheduleRunAuthRequirement(
  run: ScheduleRun,
): { providerId: string; providerLabel?: string; message: string } | undefined {
  const errorInfo = run.error_info;
  const details =
    errorInfo && typeof errorInfo.details === 'object' && errorInfo.details !== null
      ? (errorInfo.details as Record<string, unknown>)
      : undefined;
  if (details && details.reason === 'provider_auth_required') {
    const providerId = typeof details.provider_id === 'string' ? details.provider_id : '';
    if (providerId) {
      return {
        providerId,
        providerLabel:
          typeof details.provider_label === 'string' && details.provider_label
            ? details.provider_label
            : undefined,
        message:
          (typeof errorInfo?.message === 'string' && errorInfo.message) || run.error || '',
      };
    }
  }
  return undefined;
}

function ScheduleRunRow({
  run,
  timezone,
  onOpen,
  onRunNow,
}: {
  run: ScheduleRun;
  timezone: string;
  onOpen: () => void;
  onRunNow: () => void;
}) {
  const outcome = runOutcomePresentation(run.outcome);
  const when = run.fired_at ? formatDateTime(run.fired_at, timezone) : '';
  const duration = formatRunDuration(run.fired_at, run.completed_at);
  const hasTurnLink = Boolean(run.reply_message_id || run.message_id);
  const authRequirement = scheduleRunAuthRequirement(run);
  const body = authRequirement?.message || run.error || run.summary;

  return (
    <div className="flex w-full flex-col gap-2 rounded-md border border-border/60 bg-background px-2.5 py-2">
      <button
        className="flex w-full cursor-pointer flex-col gap-1 text-left transition-colors hover:opacity-85"
        onClick={onOpen}
        data-hint={hasTurnLink ? t`Open run in conversation` : undefined}
        type="button"
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <StatusIndicator label={outcome.label} tone={outcome.tone} />
            {run.manual ? <Tag width="auto">{t`Manual`}</Tag> : null}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
            {duration ? <span>{duration}</span> : null}
            {when ? <span>{when}</span> : null}
            {hasTurnLink ? (
              <ArrowUpRightIcon aria-hidden="true" className="size-3 shrink-0" />
            ) : null}
          </div>
        </div>
        {body ? (
          <p
            className={cn(
              'line-clamp-3 text-xs break-words',
              run.outcome === 'failed' ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {body}
          </p>
        ) : null}
      </button>
      {authRequirement ? (
        <ProviderConnectCard
          providers={[
            {
              id: authRequirement.providerId,
              label: authRequirement.providerLabel,
              onConnectedAction: onRunNow,
              connectedActionLabel: t`Run now`,
            },
          ]}
        />
      ) : null}
    </div>
  );
}
