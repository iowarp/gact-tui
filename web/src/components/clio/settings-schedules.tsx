import { workspaceName } from '@/lib/workspace-labels';
import type { CreateScheduledTurnInput, ScheduledTurn } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { isPrimarySession } from '@/lib/recent-sessions';
import { SettingsScopeContext } from '@/lib/settings-scope-context';
import { recentSessionsWith } from '@/lib/session-pages';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { defineShortcuts } from '@/lib/shortcuts/registry';
import { useConnectionSettings } from '@/providers/connection-provider';
import { openAutomationsTab } from '@/lib/automations-tab';
import { AddIcon } from '@/lib/icon-vocabulary';
import { Button } from '@/components/ui/button';
import { IconButton } from './primitives/icon-button';
import { ItemList } from './primitives/item-row';
import { StateView } from './primitives/state-view';
import { rowArrowKeyDown } from '@/lib/row-arrow-keys';
import { CodeJobSettings } from './settings-code-jobs';
import { ScheduleDialog } from './settings-schedule-dialog';
import { ScheduleSelect, type ScheduleSelectOption } from './settings-schedule-fields';
import { ScheduleRow } from './settings-schedule-row';
import { SettingsGroupLabel } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { ph, t } from '@lingui/core/macro';

const NEW_SCHEDULE_SHORTCUT = 'settings-new-scheduled-work';

type DialogState = { mode: 'new'; key: number } | { mode: 'edit'; schedule: ScheduledTurn };

/** Scheduled work: one session's upcoming instructions, added and edited in the shared dialog. */
export function ScheduleSettings({ initialSessionId }: { initialSessionId?: string }) {
  const navigate = useNavigate();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const pageScope = useContext(SettingsScopeContext);
  const [sessionId, setSessionId] = useState(initialSessionId ?? '');
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const sessions = useQuery({
    queryKey: queryKeys.key(
      'session-pages',
      settings.endpoint,
      'schedules',
      initialSessionId ?? '',
    ),
    queryFn: ({ signal }) => recentSessionsWith(repository, { ids: [initialSessionId] }, signal),
  });
  const workspaces = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
  });
  const availableSessions = useMemo(
    () => (sessions.data ?? []).filter((session) => !session.archived && isPrimarySession(session)),
    [sessions.data],
  );
  const workspaceNameById = useMemo(
    () => new Map((workspaces.data ?? []).map((item) => [item.id, workspaceName(item)])),
    [workspaces.data],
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
  const selectedSessionId = availableSessions.some((session) => session.id === sessionId)
    ? sessionId
    : (availableSessions[0]?.id ?? '');
  const selectedSession = availableSessions.find((session) => session.id === selectedSessionId);
  const place = selectedSession
    ? (selectedSession.title || workspaceNameById.get(selectedSession.workspace_id) || '')
    : '';

  const scheduleKey = ['scheduled-turns', settings.endpoint, selectedSessionId] as const;
  const scheduledTurns = useQuery({
    enabled: Boolean(selectedSessionId),
    queryKey: scheduleKey,
    queryFn: ({ signal }) => repository.scheduledTurns(selectedSessionId, signal),
  });
  const refresh = (targetSessionId = selectedSessionId) =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['scheduled-turns', settings.endpoint, targetSessionId],
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('all-scheduled-turns', settings.endpoint),
      }),
    ]);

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
      // The service has no in-place edit: the new schedule replaces the old one.
      if (replaces) {
        if (!replaces.enabled)
          await repository.setScheduleEnabled(targetSessionId, created.id, false);
        await repository.deleteScheduledTurn(replaces.id);
      }
      return created;
    },
    onSuccess: async (_created, { targetSessionId, replaces }) => {
      setDialog(null);
      await Promise.all([refresh(), refresh(targetSessionId)]);
      toast.success(replaces ? t`Automation updated` : t`Automation created`);
    },
    onError: () => toast.error(t`Automation was not saved`),
  });
  const toggle = useMutation({
    mutationFn: (schedule: ScheduledTurn) =>
      repository.setScheduleEnabled(
        schedule.session_id || selectedSessionId,
        schedule.id,
        !schedule.enabled,
      ),
    onSuccess: async (_result, schedule) => {
      await refresh();
      toast.success(schedule.enabled ? t`Automation paused` : t`Automation resumed`);
    },
    onError: () => toast.error(t`Automation was not changed`),
  });
  // After a delete, focus moves to the row that took its place, or the one above it when it was last.
  const deleted = useRef<{ id: string; index: number } | null>(null);
  const remove = useMutation({
    mutationFn: (schedule: ScheduledTurn) => repository.deleteScheduledTurn(schedule.id),
    onSuccess: async () => {
      await refresh();
      toast.success(t`Automation deleted`);
    },
    onError: () => {
      deleted.current = null;
      toast.error(t`Automation was not deleted`);
    },
  });
  useEffect(() => {
    const gone = deleted.current;
    const rows = scheduledTurns.data?.schedules;
    if (!gone || !rows || rows.some((row) => row.id === gone.id)) return;
    deleted.current = null;
    const root = rootRef.current;
    const items = root?.querySelectorAll<HTMLElement>('[data-slot="item-row"][role="group"]');
    const next = items?.[Math.min(gone.index, items.length - 1)];
    (next ?? root?.querySelector<HTMLElement>('[data-new-automation="true"]'))?.focus();
  }, [scheduledTurns.data]);

  const canAdd = Boolean(selectedSessionId);
  const openNew = () => {
    if (canAdd) setDialog({ mode: 'new', key: Date.now() });
  };
  useEffect(
    () =>
      defineShortcuts([
        { id: NEW_SCHEDULE_SHORTCUT, name: t`New automation`, group: 'tab', keys: ['N'] },
      ]),
    [],
  );
  useShortcut(NEW_SCHEDULE_SHORTCUT, openNew, {
    enabled: canAdd && !dialog,
    // The window's content pane holds focus when Settings opens on this page.
    region: {
      get current() {
        return rootRef.current?.closest('[data-window-content]') ?? rootRef.current;
      },
    },
  });

  const schedules = scheduledTurns.data?.schedules ?? [];
  const busy = toggle.isPending || remove.isPending || save.isPending;
  const serviceTimezone = scheduledTurns.data?.timezone ?? '';
  // The list holds one conversation's schedules, so the line names that scope, not the whole agent.
  const scope = useMemo(
    () =>
      pageScope && {
        ...pageScope,
        line: t`${ph({ place: pageScope.place })}, applies to the selected conversation`,
      },
    [pageScope],
  );

  return (
    <div className="min-w-0" data-row-keys="" onKeyDown={rowArrowKeyDown} ref={rootRef}>
      <SettingsScopeContext.Provider value={scope}>
        <SettingsSectionHeading
          actions={
            sessionOptions.length ? (
              <ScheduleSelect
                className="w-[clamp(10rem,32cqw,16rem)]"
                label={t`Conversation`}
                onChange={setSessionId}
                options={sessionOptions}
                value={selectedSessionId}
              />
            ) : null
          }
          info={t`Ask an existing conversation to continue once or on a repeating schedule. Each instruction runs in that conversation with its existing agent, model, context and access rules. The connected service owns timing and execution, so closing this app does not cancel it.`}
          title={t`Automations`}
        />
      </SettingsScopeContext.Provider>
      <SettingsGroupLabel
        actions={
          <div className="flex items-center gap-1.5">
            {selectedSessionId || initialSessionId ? (
              <Button
                className="h-7 cursor-pointer px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => {
                  const targetId = selectedSessionId || initialSessionId;
                  const targetSession = availableSessions.find((s) => s.id === targetId);
                  if (targetId && targetSession?.workspace_id) {
                    navigate(
                      `/workspaces/${encodeURIComponent(targetSession.workspace_id)}/sessions/${encodeURIComponent(targetId)}`,
                      {
                        state: {
                          globalSearchResource: {
                            scope: connectionScope(settings),
                            request: { kind: 'automations' },
                          },
                        },
                      },
                    );
                  } else {
                    openAutomationsTab();
                  }
                }}
                size="sm"
                variant="ghost"
              >
                {t`Open Automations tab`}
              </Button>
            ) : null}
            <IconButton
              data-new-automation="true"
              disabled={!canAdd}
              icon={<AddIcon />}
              label={t`New automation`}
              onClick={openNew}
              shortcut={NEW_SCHEDULE_SHORTCUT}
              size="sm"
            />
          </div>
        }
      >
        {t`Upcoming`}
      </SettingsGroupLabel>
      <ItemList label={t`Upcoming automations`}>
        {sessions.isPending || workspaces.isPending ? (
          <StateView kind="loading" size="row" title={t`Loading conversations…`} />
        ) : null}
        {sessions.error ? (
          <StateView
            action={{ label: t`Retry`, onClick: () => void sessions.refetch() }}
            kind="error"
            size="row"
            title={t`Conversations could not be loaded`}
          />
        ) : null}
        {sessions.data && !availableSessions.length ? (
          <StateView kind="empty" size="row" title={t`No conversations for automations yet`} />
        ) : null}
        {selectedSessionId && scheduledTurns.isPending ? (
          <StateView kind="loading" size="row" title={t`Loading automations…`} />
        ) : null}
        {scheduledTurns.error ? (
          <StateView
            action={{ label: t`Retry`, onClick: () => void scheduledTurns.refetch() }}
            kind="error"
            size="row"
            title={t`Automations could not be loaded`}
          />
        ) : null}
        {scheduledTurns.data && !schedules.length ? (
          <StateView
            kind="empty"
            size="row"
            title={t`Nothing is scheduled in ${ph({ title: selectedSession?.title || t`Untitled conversation` })}`}
          />
        ) : null}
        {schedules.map((schedule, index) => (
          <ScheduleRow
            busy={busy}
            key={schedule.id}
            onDelete={(item) => {
              deleted.current = { id: item.id, index };
              remove.mutate(item);
            }}
            onEdit={(item) => setDialog({ mode: 'edit', schedule: item })}
            onToggle={(item) => toggle.mutate(item)}
            place={place}
            schedule={schedule}
            serviceTimezone={serviceTimezone}
          />
        ))}
      </ItemList>
      <CodeJobSettings serviceTimezone={serviceTimezone} />
      {dialog ? (
        <ScheduleDialog
          key={dialog.mode === 'new' ? dialog.key : dialog.schedule.id}
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
          onSubmit={(targetSessionId, input) =>
            save.mutate({
              targetSessionId,
              input,
              replaces: dialog.mode === 'edit' ? dialog.schedule : undefined,
            })
          }
          open
          pending={save.isPending}
          schedule={dialog.mode === 'edit' ? dialog.schedule : undefined}
          serviceTimezone={scheduledTurns.data?.timezone}
          sessionId={selectedSessionId}
          sessions={sessionOptions}
        />
      ) : null}
    </div>
  );
}
