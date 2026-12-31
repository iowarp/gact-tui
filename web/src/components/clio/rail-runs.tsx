import type { AsyncProcess, Session, SubagentRun } from '@clio/core/v3';
import { CircleStopIcon } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@clio/view-kit/react/button';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { TaskPageContinuation } from './async-task-list';
import type { SessionEvidenceActions } from './session-evidence-types';
import { RunListRow } from './run-list-row';
import { railRuns, type RailRun } from './rail-run-rows';
import { showCompletedWork, type TaskPageControls } from './task-history';
import { asyncProcessCancelKey } from '@/hooks/use-task-cancellation';
import { formatTaskCancellationError } from '@/lib/friendly-error';
import { mergeSessionSubagents } from '@/lib/session-agent-tasks';
import { withSubagentOrigins } from '@/lib/subagent-origins';
import { t, ph } from '@lingui/core/macro';

/** Running lists what is running now; every run, finished ones too, is in Runs in the left bar. */
const RAIL_RUN_LIMIT = 8;

export type RailRunsProps = Pick<
  SessionEvidenceActions,
  'onOpenSubagent' | 'onOpenFlow' | 'onOpenRun' | 'onCancelTask'
> & {
  processes: readonly AsyncProcess[];
  subagents: readonly SubagentRun[];
  history?: TaskPageControls['history'];
  historyProcesses?: readonly AsyncProcess[];
  sessions?: readonly Session[];
  sessionId?: string;
};

/**
 * What this conversation is running, in the Runs page row. Enter opens the run's
 * record as a tab (Shift opens a delegated run's conversation) and Delete stops it
 * after asking. A failed run leaves Running; its record in Runs offers Retry.
 */
export function RailRuns({
  processes,
  subagents,
  history,
  historyProcesses = [],
  sessions,
  sessionId,
  onOpenSubagent,
  onOpenFlow,
  onOpenRun,
  onCancelTask,
}: RailRunsProps) {
  const shown = railRuns(processes, subagents)
    .filter((run) => run.active)
    .slice(0, RAIL_RUN_LIMIT);
  const finishedRuns = useMemo(() => {
    if (!history?.visible || !historyProcesses.length) return [];
    const historySubagents = withSubagentOrigins(
      mergeSessionSubagents(subagents, historyProcesses),
      sessions ?? [],
    );
    return railRuns(historyProcesses, historySubagents).filter((run) => !run.active);
  }, [history?.visible, historyProcesses, sessions, subagents]);
  const hasFinishedDisclosure = Boolean(
    history && showCompletedWork(history, [], historyProcesses, sessionId),
  );
  const [stopping, setStopping] = useState<RailRun>();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const submitting = useRef(new Set<string>());
  const [error, setError] = useState('');

  const stop = async (run: RailRun) => {
    const task = run.entry.process;
    if (!task) return;
    const cancelKey = asyncProcessCancelKey(task);
    if (submitting.current.has(cancelKey)) return;
    submitting.current.add(cancelKey);
    setPending((previous) => new Set(previous).add(cancelKey));
    setError('');
    try {
      await onCancelTask?.(task);
    } catch (reason) {
      const label = run.row.label;
      const message = formatTaskCancellationError(reason);
      setError(t`Could not stop ${label}: ${message}`);
    } finally {
      submitting.current.delete(cancelKey);
      setPending((previous) => {
        const next = new Set(previous);
        next.delete(cancelKey);
        return next;
      });
    }
  };
  const canStop = (run: RailRun) =>
    run.row.cancellable && !run.row.cancelRequested && Boolean(run.entry.process && onCancelTask);
  const open = (run: RailRun, target: 'canvas' | 'conversation' = 'canvas') => {
    const { process, subagent } = run.entry;
    if (run.row.flowHandle && onOpenFlow) return onOpenFlow(run.row.flowHandle, run.row.label);
    const conversation =
      subagent ?? (process ? mergeSessionSubagents([], [process])[0] : undefined);
    const opensConversation = target === 'conversation' || !process || !onOpenRun;
    if (conversation?.child_session_id && opensConversation)
      return onOpenSubagent?.(conversation, target);
    if (process && onOpenRun)
      onOpenRun(
        run.entry.key,
        run.row.label,
        process.owner?.session_id ?? process.owner_session_id,
      );
  };
  const keys = (run: RailRun) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Delete' && canStop(run)) {
      event.preventDefault();
      setStopping(run);
    }
  };

  return (
    <div
      className="@container/runs min-w-0"
      aria-label={t`Running in this conversation`}
      data-run-list=""
    >
      {shown.map((run) => (
        <RunListRow
          key={run.row.taskId}
          row={run.row}
          cancelRequested={run.row.cancelRequested ?? false}
          showWorkspace={false}
          density="rail"
          onOpen={(event) => open(run, event.shiftKey ? 'conversation' : 'canvas')}
          onTitleKeyDown={keys(run)}
          actions={
            canStop(run) ? (
              <IconButton
                size="sm"
                label={t`Stop ${ph({ label: run.row.label })}`}
                icon={<CircleStopIcon aria-hidden="true" />}
                className="hover:text-destructive"
                disabled={
                  run.entry.process
                    ? pending.has(asyncProcessCancelKey(run.entry.process))
                    : false
                }
                onClick={() => setStopping(run)}
              />
            ) : undefined
          }
        />
      ))}
      {shown.length ? null : (
        <p className="flex h-7 items-center px-2 text-ui text-muted-foreground">{t`Nothing is running`}</p>
      )}
      {hasFinishedDisclosure && history ? (
        <div className="mt-1 grid gap-1 border-t border-border/60 pt-1">
          <Button
            aria-expanded={history.visible}
            className="h-7 justify-start px-2 text-caption text-muted-foreground hover:text-foreground"
            onClick={history.toggle}
            size="sm"
            variant="ghost"
          >
            {history.visible ? t`Hide finished work` : t`Show finished work`}
          </Button>
          {history.visible ? (
            <>
              {finishedRuns.map((run) => (
                <RunListRow
                  key={run.row.taskId}
                  row={run.row}
                  cancelRequested={false}
                  showWorkspace={false}
                  density="rail"
                  onOpen={(event) => open(run, event.shiftKey ? 'conversation' : 'canvas')}
                />
              ))}
              {history.error ? (
                <p role="alert" className="px-2 py-1 text-xs text-destructive">
                  {history.error}
                </p>
              ) : null}
              <TaskPageContinuation
                label={t`Load more finished work`}
                pagination={{
                  hasMore: history.hasMore,
                  pending: history.pending,
                  loadMore: history.loadMore,
                }}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <AlertDialog
        open={Boolean(stopping)}
        onOpenChange={(next) => {
          if (!next) setStopping(undefined);
        }}
      >
        <AlertDialogContent layer="task-confirmation">
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Stop this run?`}</AlertDialogTitle>
            <p className="text-sm font-medium [overflow-wrap:anywhere]">{stopping?.row.label}</p>
            <AlertDialogDescription>
              {stopping?.row.source === 'agent_task'
                ? t`This also stops its descendant agents, downloads and shell processes.`
                : t`Stopping is requested from its owner and may take time to finish.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t`Keep running`}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (stopping) void stop(stopping);
              }}
            >
              {t`Stop run`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
