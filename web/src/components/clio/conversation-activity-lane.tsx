import { Clock3Icon, WrenchIcon } from 'lucide-react';
import { memo, useContext, type ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import type { PendingInteraction, SubagentRun } from '@clio/core/v3';
import type { ConversationIteration } from './conversation-turn-model';
import { scheduleInjectionInstruction } from './injection-presentation';
import { subagentsForTool } from './subagent-tool-link';
import {
  permissionInteractionForTool,
  questionInteractionsForTool,
  splitWaitingQuestion,
  toolWaitsForYou,
  withPermissionDecision,
} from './agent-answer-domain';
import { WaitingForYou } from './agent-answer-activity';
import { transcriptRunSummary } from './transcript-activity-summary';
import { ActivityDisclosure, ActivityNest, ActivityRow } from './activity-row';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import {
  ActivityRunsFold,
  useActivityReveal,
  useTranscriptDisclosure,
} from './transcript-disclosure-context';
import { aggregateToolTiming, formatToolElapsed } from './use-tool-duration';
import { t, ph, plural } from '@lingui/core/macro';
import { formatList, listSeparator } from '@clio/view-kit/react/locale-format';

/** Rows a live step shows before the earlier ones fold behind "Show N earlier". */
const LANE_LIMIT = 6;
const LANE_TAIL = 4;

/** A turn that ended without finishing: it failed, the service cut it off, or the person stopped it. */
export type TurnEnd = 'failed' | 'interrupted' | 'stopped';

interface ActivityLaneProps {
  id: string;
  group: readonly ConversationIteration[];
  label: string;
  live: boolean;
  turnLive: boolean;
  /** How the turn ended when it didn't finish; its run row never reads "Done". */
  turnEnd?: TurnEnd;
  subagents: Record<string, SubagentRun>;
  interactions?: readonly PendingInteraction[];
  /** Everything `children` reads besides the step, subagents and interactions. */
  rowInputs: readonly unknown[];
  children: (item: ConversationIteration) => ReactNode;
}

function sameItems(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function sameFields(a: object, b: object): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key])
  );
}

/**
 * The parts of a step the lane reads. A streamed token rebuilds the step, but
 * its public text is read above the lane.
 */
function sameLaneSteps(
  a: readonly ConversationIteration[],
  b: readonly ConversationIteration[],
): boolean {
  return (
    a.length === b.length &&
    a.every((step, index) => {
      const other = b[index];
      return (
        step === other ||
        (step.id === other.id &&
          step.streaming === other.streaming &&
          step.interrupted === other.interrupted &&
          step.thinking.length === other.thinking.length &&
          step.thinking.every((thought, at) => sameFields(thought, other.thinking[at])) &&
          step.activity.length === other.activity.length &&
          step.activity.every((entry, at) => sameFields(entry, other.activity[at])))
      );
    })
  );
}

/**
 * A lane renders again only when its own steps or what its rows read change,
 * not for each token streamed elsewhere in the turn. `children` is rebuilt on
 * every parent render, so `rowInputs` stands for it.
 */
export const ActivityLane = memo(
  ActivityLaneView,
  // `children` is a fresh render prop each time; its closure is covered by rowInputs.
  (a, b) =>
    a.id === b.id &&
    a.label === b.label &&
    a.live === b.live &&
    a.turnLive === b.turnLive &&
    a.turnEnd === b.turnEnd &&
    a.subagents === b.subagents &&
    a.interactions === b.interactions &&
    sameLaneSteps(a.group, b.group) &&
    sameItems(a.rowInputs, b.rowInputs),
);

function laneRows(item: ConversationIteration): number {
  return item.thinking.length + item.activity.length;
}

/** The last `keep` rows of a group, cutting iterations at their row boundaries. */
function laneTail(group: readonly ConversationIteration[], keep: number): ConversationIteration[] {
  let drop = group.reduce((total, item) => total + laneRows(item), 0) - keep;
  return group.flatMap((item) => {
    if (drop <= 0) return [item];
    const thinking = Math.min(drop, item.thinking.length);
    drop -= thinking;
    const entries = Math.min(drop, item.activity.length);
    drop -= entries;
    if (thinking === item.thinking.length && entries === item.activity.length && laneRows(item))
      return [];
    const activity = item.activity.slice(entries);
    return [
      {
        ...item,
        thinking: item.thinking.slice(thinking),
        activity,
        tools: activity.flatMap((entry) => (entry.kind === 'tool' ? [entry.tool] : [])),
        tasks: activity.flatMap((entry) => (entry.kind === 'task' ? [entry.task] : [])),
      },
    ];
  });
}

/**
 * A step's activity as flat rows in the conversation: thoughts, calls,
 * delegates and tasks, one 28px row each, in the order they happened. A long
 * step shows its latest rows only once its turn has ended; while the turn runs,
 * every row stays in view. "Show N earlier" opens the rest and stays open.
 * Once the turn has ended, or a compaction has closed the run while the turn
 * works on, a run folds into one row that counts what it did,
 * "Called 3 tools, edited 2 files, delegated 1 task", and opens to all its rows.
 * A failed call the agent recovered from is marked on its own row, not the count.
 * The steps arrive without the thinking that is read above the lane.
 */
function ActivityLaneView({
  id,
  group,
  label,
  live,
  turnLive,
  turnEnd,
  subagents,
  interactions,
  children,
}: ActivityLaneProps) {
  const activityReveal = useActivityReveal();
  const containsReveal = Boolean(
    activityReveal &&
      group.some(
        (item) =>
          item.tools.some(
            (tool) =>
              activityReveal.ids.has(tool.id) ||
              subagentsForTool(tool, subagents).some(
                (sub) =>
                  activityReveal.ids.has(sub.id) ||
                  Boolean(sub.child_session_id && activityReveal.sessionIds.has(sub.child_session_id)),
              ),
          ) ||
          item.activity.some(
            (entry) =>
              activityReveal.ids.has(entry.id) ||
              (entry.kind === 'subagent' &&
                (activityReveal.ids.has(entry.block.subagent_id) ||
                  Boolean(
                    subagents[entry.block.subagent_id]?.child_session_id &&
                      activityReveal.sessionIds.has(
                        subagents[entry.block.subagent_id]!.child_session_id!,
                      ),
                  ))),
          ),
      ),
  );
  const [all, setAll] = useTranscriptDisclosure(`activity:${id}`, false, containsReveal);
  const [runOpen, setRunOpen] = useTranscriptDisclosure(`run:${id}`, false, containsReveal);
  const runsFold = useContext(ActivityRunsFold);
  const total = group.reduce((sum, item) => sum + laneRows(item), 0);
  // While the turn works, every step stays its own row as it happens; the run folds
  // into its counted row once the turn has ended or a compaction has closed it.
  const headCalls = group.reduce(
    (sum, item) => sum + item.activity.filter((entry) => entry.kind !== 'diff').length,
    0,
  );
  // Group only when there are multiple calls; a single tool call renders directly as its own row.
  const collapses =
    runsFold && !turnLive && headCalls > 1 && runSettled(group, interactions, turnLive);
  // A call that waits on the person says so on its own row; only while a turn is still
  // active (or a call is paused on permission) does a group wait instead of collapsing.
  const waiting =
    turnLive &&
    !collapses &&
    headCalls > 1 &&
    group.some((item) => item.tools.some((tool) => toolWaitsForYou(tool, interactions)));
  // A run row already counts its rows, so under it every one of them shows; a long
  // uncollapsed lane (including while live) keeps its latest rows behind "Show N earlier".
  const folded = !all && !collapses && !waiting && total > LANE_LIMIT;
  const shown = folded ? laneTail(group, LANE_TAIL) : group;
  const earlier = folded ? total - shown.reduce((sum, item) => sum + laneRows(item), 0) : 0;
  const showAll = folded ? (
    <Button
      variant="ghost"
      onClick={() => setAll(true)}
      className="mt-1 ml-[22px] h-6 rounded-[4px] px-2 text-label font-normal text-muted-foreground hover:bg-hover hover:text-foreground"
      data-slot="activity-show-all"
    >
      {t`Show ${earlier} earlier`}
    </Button>
  ) : null;
  const run =
    collapses || waiting
      ? transcriptRunSummary(
          group.map((item) => ({
            ...item,
            // A call the person refused is counted as denied, not failed.
            tools: item.tools.map((tool) => withPermissionDecision(tool, interactions)),
          })),
          (tool) => subagentsForTool(tool, subagents).map((subagent) => subagent.id),
          interactions,
        )
      : undefined;
  // One plural form each, for the row's text and its hover title alike.
  const deniedText = run?.denied ? plural(run.denied, { one: '# denied', other: '# denied' }) : '';
  const stoppedText = run?.interrupted
    ? plural(run.interrupted, { one: '# stopped', other: '# stopped' })
    : '';
  const groupTiming = run
    ? aggregateToolTiming(group.flatMap((item) => item.tools))
    : undefined;
  const groupElapsed =
    groupTiming && (groupTiming.waitMs > 0 || groupTiming.startupMs > 0)
      ? formatToolElapsed(groupTiming, false)
      : undefined;
  const scheduledInstructions = group.flatMap((item) =>
    item.activity.flatMap((entry) => {
      if (entry.kind !== 'injection' || entry.block.source !== 'schedule') return [];
      const instruction = scheduleInjectionInstruction(entry.block.text);
      return instruction ? [instruction] : [];
    }),
  );
  return (
    <div
      role="group"
      aria-label={t`Activity: ${ph({ label: collapses && run ? run.label : label })}`}
      aria-busy={live || undefined}
      // Top-level rows sit 4px apart (a 32px pitch); rows one step in stay at 28px.
      // The lane's -mt-1 takes back the first row's margin so text to row stays 8px.
      className="-mt-1 min-w-0 [&_[data-slot=activity-row]:not([data-slot=activity-nest]_*):not([data-slot=activity-body]_*)]:mt-1"
      data-row-run=""
      data-run-collapsed={collapses && !runOpen ? '' : undefined}
      data-run-waiting={waiting ? '' : undefined}
      data-slot="transcript-activity-timeline"
      // A reader who opens something in a run while it works keeps it open
      // when the run folds at the end of the turn.
      onClickCapture={collapses || runOpen ? undefined : () => setRunOpen(true)}
      onKeyDownCapture={
        collapses || runOpen
          ? undefined
          : (event) => {
              if (event.key === 'Enter' || event.key === ' ') setRunOpen(true);
            }
      }
    >
      {scheduledInstructions.length ? (
        <div
          className="mb-2 flex items-start gap-2 rounded-lg border border-border/70 bg-muted/35 px-3 py-2 text-sm text-foreground"
          data-slot="scheduled-work-prompt"
        >
          <Clock3Icon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-medium text-muted-foreground">{t`Automation ran`}</p>
            {scheduledInstructions.map((instruction, index) => (
              <p
                className="whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]"
                key={`${index}:${instruction}`}
              >
                {instruction}
              </p>
            ))}
          </div>
        </div>
      ) : null}
      {run && waiting ? (
        <ActivityRow
          data-run-summary=""
          icon={<WrenchIcon aria-hidden="true" />}
          name={run.label}
          outcome={<WaitingForYou />}
          outcomeTitle={t`waiting for you`}
          outcomeTone="muted"
          wrapName
          status={
            <StatusIndicator
              display="column"
              label={t`Waiting for you`}
              mark="glyph"
              tone="running"
            />
          }
        />
      ) : run ? (
        <ActivityRow
          aria-expanded={runOpen}
          data-run-summary=""
          disclosure={
            <ActivityDisclosure
              label={
                runOpen
                  ? t`Collapse ${ph({ label: run.label })}`
                  : t`Expand ${ph({ label: run.label })}`
              }
              open={runOpen}
              onClick={() => setRunOpen(!runOpen)}
            />
          }
          icon={<WrenchIcon aria-hidden="true" />}
          name={run.label}
          onOpenChange={setRunOpen}
          open={runOpen}
          wrapName
          outcome={
            // A failed call the agent recovered from is marked on its own row, not here.
            deniedText || stoppedText ? (
              <span>
                {[
                  deniedText ? (
                    <span key="denied" className="text-warning">
                      {deniedText}
                    </span>
                  ) : null,
                  stoppedText ? <span key="stopped">{stoppedText}</span> : null,
                ]
                  .filter(Boolean)
                  .flatMap((part, index) => (index ? [listSeparator(), part] : [part]))}
              </span>
            ) : undefined
          }
          outcomeTitle={formatList([deniedText, stoppedText].filter(Boolean)) || undefined}
          outcomeTone="muted"
          elapsed={
            groupElapsed ? (
              <span data-slot="group-duration">
                {groupElapsed}
              </span>
            ) : undefined
          }
          status={<StatusIndicator display="column" mark="glyph" {...runStatus(run, turnEnd)} />}
        />
      ) : null}
      {/* One parent in both shapes keeps each row's own state when the run folds. */}
      {collapses && !runOpen ? null : (
        <ActivityNest
          flat={!run}
          label={t`Calls: ${ph({ label: (collapses && run?.label) || label })}`}
        >
          {showAll}
          {shown.map(children)}
        </ActivityNest>
      )}
    </div>
  );
}

/**
 * The counted row's mark. A turn that didn't finish never reads "Done", even when
 * every call in the run succeeded; a turn that recovered from a failed call does.
 */
function runStatus(
  run: { denied: number; interrupted: number; warnings: number },
  turnEnd: TurnEnd | undefined,
): { label: string; tone: 'error' | 'stopped' | 'warning' | 'success' } {
  if (turnEnd === 'failed') return { label: t`Didn’t finish`, tone: 'error' };
  if (turnEnd === 'interrupted') return { label: t`Didn’t finish`, tone: 'stopped' };
  if (turnEnd === 'stopped') return { label: t`Stopped`, tone: 'stopped' };
  if (run.denied) return { label: t`Some calls were denied`, tone: 'warning' };
  if (run.warnings) return { label: t`Some calls need attention`, tone: 'warning' };
  if (run.interrupted) return { label: t`Stopped`, tone: 'stopped' };
  return { label: t`Done`, tone: 'success' };
}

/** Nothing in the run is still working or waiting, so it can fold. */
function runSettled(
  group: readonly ConversationIteration[],
  interactions: readonly PendingInteraction[] | undefined,
  turnLive: boolean,
): boolean {
  return group.every(
    (item) =>
      !item.streaming &&
      item.thinking.every((thought) => !thought.streaming) &&
      item.tools.every(
        (tool) =>
          !['pending', 'running'].includes(tool.state) &&
          !permissionInteractionForTool(interactions, tool) &&
          (!turnLive || !splitWaitingQuestion(questionInteractionsForTool(interactions, tool.id)).waiting),
      ) &&
      // A task waiting on the person is not settled: its row stays where they read.
      // Once the turn has finished, a background task still running in the session
      // does not hold the finished turn's tool group open.
      item.tasks.every((task) =>
        turnLive
          ? !['queued', 'running', 'waiting_permission', 'waiting_user'].includes(task.state)
          : !['waiting_permission', 'waiting_user'].includes(task.state),
      ),
  );
}
