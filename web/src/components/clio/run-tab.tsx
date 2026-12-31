import type { SubagentRun } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftIcon, CircleStopIcon, ClockIcon, ExternalLinkIcon } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { ProviderConnectCard } from '@/components/clio/a2ui-connect-card';
import { FrameBackContext } from '@/components/clio/primitives/frame-back';
import { FrameBar, FrameCrumbs, FrameTab } from '@/components/clio/primitives/frame-bar';
import { IconButton, NamedTooltip } from '@/components/clio/primitives/icon-button';
import { StateView } from '@/components/clio/primitives/state-view';
import {
  replyFailureCode,
  replyFailureNeedsProviderInstall,
  replyFailureProviderLabel,
  replyFailureReason,
} from '@/components/clio/reply-failure';
import { turnSignInProvider } from '@/lib/turn-sign-in-provider';
import { RunSourceIcon, RunStateWord, RunStatusMark } from '@/components/clio/run-list-row';
import {
  RUNNING_STATES,
  elapsedSince,
  runConversationHref,
} from '@/components/clio/run-presentation';
import { taskProgressLabel } from '@/components/clio/task-progress-label';
import { RunRecord } from '@/components/clio/run-record';
import { RunRetry } from '@/components/clio/run-retry';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useRepository } from '@/hooks/use-repository';
import { useRunDuration } from '@/hooks/use-run-duration';
import { useRunQuestions } from '@/hooks/use-run-questions';
import { useCountedTaskProgress } from '@/hooks/use-count-up';
import { formatLocale } from '@/lib/locale-format';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  isScheduledTask,
  readableFailureReason,
  runFailureReason,
  sameFailureReason,
  type RunRow,
} from '@/routes/runs-rows';
import { plural, t, ph } from '@lingui/core/macro';

const FlowRunView = lazy(() =>
  import('@/components/clio/flow-run-view').then((module) => ({ default: module.FlowRunView })),
);

/**
 * A producer's status line as a person reads it. "relay operation is running:
 * step 0 of 2; resolving: pvserver" repeats the state and packs a counter; it
 * reads "Resolving pvserver" with "0 of 2 steps" beside it.
 */
function readableProgress(raw: string): { text?: string; steps?: string } {
  let steps: string | undefined;
  const parts = raw
    .trim()
    .replace(/^[\p{L}\p{N}_ .-]+? (?:is )?running:\s*/iu, '')
    .split(/\s*;\s*/u)
    .filter((part) => {
      const counted = /^step (\d+) of (\d+)$/iu.exec(part);
      if (!counted) return Boolean(part);
      const done = Number(counted[1]);
      const total = Number(counted[2]);
      steps = plural(total, { one: `${done} of # step`, other: `${done} of # steps` });
      return false;
    })
    .map((part) => part.replace(/^([\p{L} ]+):\s+/u, '$1 '));
  const text = parts.join(', ');
  return {
    text: text ? text.charAt(0).toLocaleUpperCase(formatLocale()) + text.slice(1) : undefined,
    steps,
  };
}
/** One `.tsk` line: the row's own status mark, the words and a faint fact. */
function RunLine({ row, text, meta }: { row: RunRow; text: string; meta?: string }) {
  const longMeta = Boolean(meta && meta.length > 36);
  return (
    <div className="flex min-h-[30px] min-w-0 items-start gap-2.5 py-1 text-menu text-foreground/90">
      <span className="mt-[3px] shrink-0">
        <RunStatusMark cancelRequested={Boolean(row.cancelRequested)} row={row} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline justify-between gap-2">
          <span className="min-w-0 break-words whitespace-normal">{text}</span>
          {meta && !longMeta ? (
            <span className="shrink-0 text-caption whitespace-nowrap text-faint tabular-nums">
              {meta}
            </span>
          ) : null}
        </div>
        {meta && longMeta ? (
          <p className="mt-0.5 break-words text-caption text-faint">{meta}</p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * An execution's body in the spec's four states: its current step while it
 * runs, what it waits on (with Stop) while queued, one red line when it failed,
 * and the Result when done. A run waiting on you links to where you answer.
 */
export function RunSummary({
  row,
  stateLabel,
  stop,
  duration,
}: {
  row: RunRow;
  stateLabel: string;
  stop?: { onStop: () => void; stopping: boolean };
  duration?: string;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const {
    scope: connectionOriginScope,
    captureOrigin,
    canApplyLiveUi,
  } = useConnectionActionOrigin();
  const shownProgress = useCountedTaskProgress(row.progress, row.taskId);
  const pendingQuestion = useRunQuestions(row, row.state === 'waiting_user').find(
    (question) => question.status === 'pending',
  );
  const failedSessionId =
    row.state === 'failed' ? (row.targetSessionId ?? row.ownerSessionId ?? '') : '';
  const failedTurnQuery = useQuery({
    enabled: Boolean(failedSessionId),
    queryKey: queryKeys.key(
      'run-turn',
      settings.endpoint,
      connectionOriginScope,
      failedSessionId,
      'failed-transcript',
    ),
    queryFn: async ({ signal }) => {
      const result = await repository.transcript(failedSessionId, signal, { limit: 20 });
      return result.messages;
    },
  });
  const latestFailedMessageEntry = Array.isArray(failedTurnQuery.data)
    ? [...failedTurnQuery.data].reverse().find((item) => item.error_info)
    : undefined;
  const latestFailedError = latestFailedMessageEntry?.error_info;
  const scheduled = isScheduledTask(row.task);
  const failedMeta = latestFailedMessageEntry?.metadata as Record<string, unknown> | undefined;
  const taskScheduleId =
    typeof (row.task as { schedule_id?: unknown } | undefined)?.schedule_id === 'string'
      ? String((row.task as { schedule_id?: unknown }).schedule_id)
      : typeof failedMeta?.schedule_id === 'string'
        ? failedMeta.schedule_id
        : '';
  const runAutomationAgain = useMutation({
    onMutate: captureOrigin,
    mutationFn: () => repository.runScheduleNow(taskScheduleId),
    onSuccess: async (_result, _variables, origin) => {
      const targetScope = origin?.scope ?? connectionOriginScope;
      const targetEndpoint = origin?.endpoint ?? settings.endpoint;
      if (canApplyLiveUi(origin)) {
        toast.success(t`Automation started`);
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionObservability(targetScope, failedSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('tasks', targetEndpoint, targetScope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('run-snapshot', targetEndpoint, targetScope),
        }),
      ]);
    },
    onError: (error: Error, _variables, origin) => {
      if (canApplyLiveUi(origin)) {
        toast.error(t`Couldn’t start automation`, { description: error.message });
      }
    },
  });
  const canRunAutomationAgain = Boolean(scheduled && failedSessionId && taskScheduleId);
  const signInProvider = turnSignInProvider(latestFailedError);
  const authProviderId = signInProvider?.id ?? '';
  const authProviderLabel = signInProvider?.label;
  const needsProviderInstall = replyFailureNeedsProviderInstall(latestFailedError);
  const latestFailedMessage = latestFailedError
    ? replyFailureReason(
        replyFailureCode(latestFailedError),
        typeof latestFailedError.message === 'string' ? latestFailedError.message : undefined,
        {
          providerLabel: signInProvider?.label ?? replyFailureProviderLabel(latestFailedError),
          scheduled,
        },
      )
    : undefined;
  const progress = taskProgressLabel(shownProgress, row.taskKind, row.statusDetail);
  // A lost or failed run's last message is its reported issue, kept once under Details and
  // as written; only a live run's status line is tidied.
  const raw =
    typeof row.progress?.message === 'string' && row.progress.message.trim()
      ? row.progress.message.trim()
      : undefined;
  const live = row.state === 'running' || row.state === 'waiting_user' || row.state === 'queued';
  const reported: ReturnType<typeof readableProgress> | undefined = raw
    ? live
      ? readableProgress(raw)
      : { text: readableFailureReason(raw) ?? raw }
    : undefined;
  const message = reported?.text;
  const failureReason = runFailureReason(row);
  const reason =
    failureReason && row.state !== 'task_state_uncertain' ? failureReason : undefined;
  if (row.state === 'queued') {
    const host = row.source === 'flow' ? '' : row.host;
    return (
      <div className="grid gap-4 p-3.5">
        <StateView
          action={
            stop
              ? {
                  label: stop.stopping ? t`Stopping` : t`Stop`,
                  onClick: stop.onStop,
                  disabled: stop.stopping,
                }
              : undefined
          }
          detail={host ? t`Waiting on ${host}.` : t`Waiting for a free slot.`}
          icon={ClockIcon}
          kind="marker"
          title={t`Not started yet`}
        />
        <RunRecord row={row} />
      </div>
    );
  }
  if (row.state === 'completed') {
    const end = row.terminalAt ? Date.parse(row.terminalAt) : Number.NaN;
    const time = duration ?? (Number.isNaN(end) ? undefined : elapsedSince(row.createdAt, end));
    const finishedText =
      row.jobOutcome === 'needs_decision'
        ? time
          ? t`Finished in ${time}. Awaiting your decision.`
          : t`Finished. Awaiting your decision.`
        : time
          ? t`Finished in ${time}.`
          : t`Finished.`;
    // The progress message is the last in-flight status ("Working"), not a result.
    return (
      <div className="grid gap-4 px-4 py-3.5">
        <section className="grid text-menu">
          <h3 className="mb-1.5 font-heading text-h3 font-semibold text-foreground">{t`Result`}</h3>
          <RunLine meta={row.isRelayJobChild ? undefined : progress} row={row} text={finishedText} />
        </section>
        <RunRecord row={row} />
      </div>
    );
  }
  const settled = row.state === 'cancelled' || row.state === 'stopped' || row.state === 'paused';
  // A run waiting on you leads with what it asked, not the producer's status line.
  const waitingQuestion =
    row.state === 'waiting_user'
      ? pendingQuestion?.prompt?.trim() ||
        pendingQuestion?.title?.trim() ||
        t`Waiting for your answer`
      : undefined;
  const headline = waitingQuestion
    ? waitingQuestion
    : row.state === 'failed'
      ? (latestFailedMessage ||
        failureReason ||
        message ||
        t`The run stopped with an error`)
      : settled
        ? stateLabel
        : (message ?? (RUNNING_STATES.includes(row.state) ? t`Working` : stateLabel));
  const secondaryReason =
    reason && !sameFailureReason(reason, headline) ? reason : undefined;
  const meta =
    progress && progress !== headline && progress !== row.progress?.message
      ? progress
      : reported?.steps;
  const answerHref =
    row.state === 'waiting_user' || row.state === 'waiting_permission'
      ? runConversationHref(row, false)
      : undefined;
  return (
    <div className="grid gap-4 px-3.5 py-2.5">
      <div className="grid gap-2">
        <RunLine meta={meta} row={row} text={headline} />
        {secondaryReason ? (
          <p className="-mt-1 mb-1 ml-6 break-words text-label text-destructive-text">
            {secondaryReason}
          </p>
        ) : null}
        {authProviderId ? (
          <div className="ml-6">
            <ProviderConnectCard
              providers={[
                {
                  id: authProviderId,
                  label: authProviderLabel,
                  connectedActionLabel: canRunAutomationAgain ? t`Run again` : undefined,
                  onConnectedAction: canRunAutomationAgain
                    ? () => runAutomationAgain.mutate()
                    : undefined,
                },
              ]}
            />
          </div>
        ) : needsProviderInstall ? (
          <Button asChild className="mt-1 ml-6 justify-self-start" size="compact" variant="outline">
            <Link to="/settings/providers">{t`Open Models`}</Link>
          </Button>
        ) : canRunAutomationAgain ? (
          <Button
            className="mt-1 ml-6 justify-self-start"
            disabled={runAutomationAgain.isPending}
            onClick={() => runAutomationAgain.mutate()}
            size="compact"
            variant="outline"
          >
            {runAutomationAgain.isPending ? t`Starting…` : t`Run again`}
          </Button>
        ) : (
          <RunRetry row={row} />
        )}
        {answerHref ? (
          <Button asChild className="mt-1 ml-6 justify-self-start" size="compact" variant="outline">
            <Link to={answerHref}>{row.state === 'waiting_user' ? t`Answer` : t`Review`}</Link>
          </Button>
        ) : null}
      </div>
      <RunRecord row={row} />
    </div>
  );
}

/**
 * The selected run as a tab beside the list: its name in the tab strip, Runs ›
 * name with what ran and when, then a flow's diagram and steps or an
 * execution's state, assignment and where it ran. Backend ids stay under
 * Technical details. Under 900px, where the workbench slides over the list,
 * the run takes the whole window with Back instead of leaving a strip of
 * clipped list rows beside it.
 */
export function RunTab({
  row,
  stateLabel,
  actions,
  onStop,
  stopping = false,
  onClose,
  embedded = false,
}: {
  row: RunRow;
  stateLabel: string;
  /** The run's menu (RunActions with `part="menu"`). */
  actions?: ReactNode;
  /** Stop the run; absent when it can't be stopped. */
  onStop?: () => void;
  /** Cancellation is requested or on its way. */
  stopping?: boolean;
  onClose: () => void;
  /** Inside the Runs tab: the workbench's tab row names it, and Back returns to the list. */
  embedded?: boolean;
}) {
  const navigate = useNavigate();
  const sheet = useMediaQuery('(max-width: 899px)') && !embedded;
  const href = runConversationHref(row, false);
  const flow = row.flowHandle && row.targetSessionId ? row.flowHandle : undefined;
  const stop = onStop ? { onStop, stopping } : undefined;
  const duration = useRunDuration(row, RUNNING_STATES.includes(row.state));
  // The spec draws Stop first, before the rule; a queued run's Stop sits in its body.
  const stopButton =
    stop && row.state !== 'queued' ? (
      <IconButton
        disabled={stopping}
        icon={<CircleStopIcon aria-hidden="true" />}
        label={stopping ? t`Stopping` : t`Stop`}
        onClick={stop.onStop}
        size="sm"
        tooltipSide="bottom"
      />
    ) : undefined;
  const openSubagent = (subagent: SubagentRun) => {
    if (!row.workspaceId) return;
    const session = subagent.child_session_id ?? subagent.session_id;
    void navigate(
      `/workspaces/${encodeURIComponent(row.workspaceId)}/sessions/${encodeURIComponent(session)}`,
    );
  };
  return (
    <aside
      aria-label={t`Run: ${ph({ label: row.label })}`}
      className="flex h-full min-h-0 flex-col bg-background"
      data-maximized={sheet || undefined}
    >
      {embedded ? null : (
        <div
          aria-label={t`Open runs`}
          className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-sidebar/60 px-2"
          role="tablist"
        >
          {sheet ? (
            <IconButton
              icon={<ArrowLeftIcon aria-hidden="true" />}
              label={t`Back to runs`}
              onClick={onClose}
              size="sm"
            />
          ) : null}
          <FrameTab
            active
            icon={<RunSourceIcon source={row.source} />}
            label={row.label}
            onClose={onClose}
            onSelect={() => undefined}
          />
        </div>
      )}
      <FrameBackContext.Provider value={embedded ? { label: t`Runs`, onBack: onClose } : undefined}>
        <FrameBar
          actions={
            <>
              {href ? (
                <NamedTooltip label={t`Open conversation`}>
                  <Button
                    asChild
                    className="text-muted-foreground hover:bg-hover hover:text-foreground"
                    size="icon-xs"
                    variant="ghost"
                  >
                    <Link aria-label={t`Open conversation`} to={href}>
                      <ExternalLinkIcon aria-hidden="true" />
                    </Link>
                  </Button>
                </NamedTooltip>
              ) : null}
              {actions}
            </>
          }
          label={t`Run actions`}
          format={stopButton}
          rule={Boolean(stopButton)}
          what={
            <span className="shrink-0" data-frame-position="">
              <RunStateWord duration={duration} row={row} stateLabel={stateLabel} />
            </span>
          }
          where={
            <FrameCrumbs
              parts={
                embedded
                  ? [{ label: row.label }]
                  : [{ label: t`Runs`, onSelect: onClose }, { label: row.label }]
              }
            />
          }
        />
      </FrameBackContext.Provider>
      <div className="clio-scrollbar min-h-0 flex-1 overflow-y-auto" role="tabpanel">
        {flow && row.targetSessionId ? (
          <Suspense fallback={<StateView kind="loading" title={t`Loading the flow run`} />}>
            <FlowRunView
              handle={flow}
              label={row.label}
              onOpenSubagent={openSubagent}
              sessionId={row.targetSessionId}
            />
          </Suspense>
        ) : (
          <RunSummary duration={duration} row={row} stateLabel={stateLabel} stop={stop} />
        )}
      </div>
    </aside>
  );
}
