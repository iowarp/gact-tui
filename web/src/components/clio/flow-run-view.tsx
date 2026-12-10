import type { FlowRun, SubagentRun } from '@clio/core/v3';
import { Maximize2Icon, MessagesSquareIcon, Minimize2Icon, NetworkIcon, WorkflowIcon } from 'lucide-react';
import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import {
  useFlowQuestions,
  useFlowRun,
  useFlowTaskRecord,
  useOpenTaskHandle,
} from '@/hooks/use-flow-run';
import {
  rowDuration,
  useFlowPresentation,
  useFlowToolArgs,
  useSessionAgentRef,
  type FlowPresentation,
} from '@/hooks/use-flow-presentation';
import { formatDuration } from '@/lib/format';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { ContentMarkdown } from './content-markdown';
import type { FlowQuestion } from './flow-run-edits';
import { FlowEdits } from './flow-run-edit-list';
import {
  FlowApprovals,
  FlowScript,
  FlowStall,
  FlowVerdictView,
  WorkflowBounds,
} from './flow-run-parts';
import {
  flowRunStatus,
  flowTaskHistoryUnavailable,
  settledTaskStatus,
  stepTally,
  flowRowCount,
} from './flow-run-presentation';
import { flowLabel, flowRunTitle } from './flow-tool-presentation';
import { FlowTrack } from './flow-track';
import { FlowUsageSummary } from './flow-run-usage';
import { FrameBar, FrameCrumbs, type FrameCrumb } from './primitives/frame-bar';
import { IconButton } from './primitives/icon-button';
import { StateView } from './primitives/state-view';
import { ClioStatus } from './status';
import type { SubagentOpenTarget } from './subagent-card';
import { t, ph } from '@lingui/core/macro';

const FlowCommunicationView = lazy(() =>
  import('./flow-communication-graph').then((module) => ({
    default: module.FlowCommunicationView,
  })),
);

/**
 * A flow run drawn from the task layer: the live workflow, council or arena as a
 * Pele railroad coloured by state, whose nodes open their instructions or
 * answers, and any typed stall. Each task handle opens its conversation; Full
 * screen shows the same run large, for following (or recording) it as it
 * changes. Given `crumbs`, it brings its own frame bar (where it ran, its state,
 * elapsed time and counts, Full screen and See conversation) and the body
 * drops the matching header.
 */
export function FlowRunView({
  sessionId,
  handle,
  label,
  crumbs,
  onOpenSubagent,
}: {
  sessionId: string;
  handle: string;
  label?: string;
  crumbs?: readonly FrameCrumb[];
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
}) {
  const run = useFlowRun(sessionId, handle);
  const open = useOpenTaskHandle(onOpenSubagent);
  const openHandle = useCallback(
    (target: string, how: SubagentOpenTarget = 'canvas') =>
      open.mutate({ handle: target, target: how }),
    [open],
  );
  const args = useFlowToolArgs(handle);
  const agentRef = useSessionAgentRef(sessionId);
  const presentation = useFlowPresentation(run.data, agentRef, args, sessionId);
  const [fullScreen, setFullScreen] = useState(false);
  const questions = useFlowQuestions(sessionId, run.data);
  const task = useFlowTaskRecord(handle, run.data === null);
  const ended = run.data === null && task.data ? settledTaskStatus(task.data) : undefined;
  const framed = (body: ReactNode, what?: ReactNode, actions?: ReactNode) =>
    crumbs ? (
      <div className="flex h-full min-h-0 flex-col bg-background">
        <FrameBar
          actions={actions}
          label={t`Flow run actions`}
          what={what}
          where={<FrameCrumbs parts={crumbs} />}
        />
        {body}
      </div>
    ) : (
      body
    );
  const stateSize = crumbs ? 'viewer' : 'panel';
  if (run.isPending) {
    return framed(
      <StateView
        className="min-h-0 flex-1"
        kind="loading"
        size={stateSize}
        title={t`Loading the flow run`}
      />,
    );
  }
  if (run.error) {
    return framed(
      <StateView
        action={{
          label: t`Retry`,
          icon: <RetryIcon />,
          onClick: () => void run.refetch(),
        }}
        className="min-h-0 flex-1"
        detail={run.error.message}
        kind="error"
        size={stateSize}
        title={t`Flow run unavailable`}
      />,
    );
  }
  if (!run.data && ended) {
    return framed(
      <div className="grid content-start gap-2 p-4 text-sm">
        <ClioStatus className="justify-self-start" label={ended.label} value={ended.value} />
        <p className="text-muted-foreground">
          {task.data?.error_reason
            ? t`The task ended before its flow run was recorded:`
            : t`The task ended before its flow run was recorded.`}
        </p>
        {task.data?.error_reason ? (
          <p className="[overflow-wrap:anywhere]">{task.data.error_reason}</p>
        ) : null}
      </div>,
      <span data-frame-position="">{ended.label.toLowerCase()}</span>,
    );
  }
  if (!run.data) {
    return framed(
      <StateView
        className="min-h-0 flex-1"
        detail={t`It appears once the flow starts.`}
        kind="empty"
        size={stateSize}
        title={t`No flow run is recorded for this task yet.`}
      />,
    );
  }
  const data = run.data;
  const details = (layout: 'panel' | 'wide') => (
    <FlowRunDetails
      args={args}
      framed={Boolean(crumbs) && layout === 'panel'}
      handle={handle}
      label={label}
      layout={layout}
      onFullScreen={layout === 'panel' ? () => setFullScreen(true) : undefined}
      onOpenHandle={(target, how) => {
        if (layout === 'wide') setFullScreen(false);
        openHandle(target, how);
      }}
      openError={open.error?.message}
      presentation={presentation}
      sessionId={sessionId}
      questions={questions}
      run={data}
    />
  );
  const facts = flowRunFacts(data, presentation);
  return (
    <>
      {crumbs ? (
        framed(
          <div className="clio-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
            {details('panel')}
          </div>,
          <>
            <span className="tabular-nums" data-frame-position="">
              {facts.state}
            </span>
            {[facts.count, facts.tally, facts.depth].filter(Boolean).map((fact) => (
              <span className="tabular-nums" key={fact}>
                {fact}
              </span>
            ))}
            <FlowUsageSummary inline usage={data.usage} />
          </>,
          <>
            <IconButton
              icon={<MessagesSquareIcon />}
              label={t`See conversation`}
              onClick={() => openHandle(handle)}
              size="sm"
            />
          </>,
        )
      ) : (
        <div className="h-full min-h-0 overflow-y-auto p-3 sm:p-4">{details('panel')}</div>
      )}
      <FlowRunFullScreen
        onOpenChange={setFullScreen}
        open={fullScreen}
        run={data}
        title={label || flowRunTitle(data.flow)}
      >
        {details('wide')}
      </FlowRunFullScreen>
    </>
  );
}

/** The whole viewport for one run, closed with Exit full screen or Escape. */
export function FlowRunFullScreen({
  open,
  onOpenChange,
  title,
  run,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  run: FlowRun;
  children: ReactNode;
}) {
  const status = flowRunStatus(run);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        aria-describedby={undefined}
        className="grid h-dvh w-screen max-w-none grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 sm:max-w-none"
        showCloseButton={false}
      >
        <div className="flex min-w-0 items-center gap-3 border-b px-4 py-2">
          <WorkflowIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <DialogTitle className="min-w-0 truncate text-sm font-medium">{title}</DialogTitle>
          <ClioStatus label={status.label} value={status.value} />
          <Button className="ml-auto" onClick={() => onOpenChange(false)} size="sm" variant="ghost">
            <Minimize2Icon aria-hidden="true" /> {t`Exit full screen`}
          </Button>
        </div>
        <div className="min-h-0 overflow-auto p-3 sm:p-5">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

const TABLE_DELIMITER_RE = /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/u;

function isTableStart(lines: readonly string[], index: number): boolean {
  const line = lines[index]?.trim() ?? '';
  if (!line) return false;
  if (line.startsWith('|')) return true;
  const next = lines[index + 1]?.trim() ?? '';
  return line.includes('|') && TABLE_DELIMITER_RE.test(next);
}

/**
 * Leading prose of a synthesis for the compact Outcome preview. Stops before
 * any table or code block so non-prose blocks are never cropped mid-frame;
 * returns undefined when the synthesis opens with a non-prose block so the
 * Outcome box shows the member tally and "Full synthesis" cleanly.
 */
function openingProseMarkdown(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  const lines = raw.split(/\r?\n/u);
  const kept: string[] = [];
  let hasProse = false;
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (kept.length > 0) kept.push('');
      continue;
    }
    if (
      isTableStart(lines, i) ||
      /^(?:`{3,}|~{3,})/u.test(trimmed) ||
      /^(?: {4}|\t)/u.test(rawLine) ||
      /^<(?:table|pre|div|details|svg)\b/iu.test(trimmed)
    ) {
      break;
    }
    if (/^(?:[-*_]\s*){3,}$/u.test(trimmed)) {
      if (hasProse) break;
      continue;
    }
    kept.push(rawLine);
    if (!/^#{1,6}\s/u.test(trimmed)) {
      hasProse = true;
    }
  }
  if (!hasProse) return undefined;
  while (kept.length > 0) {
    const last = kept[kept.length - 1]?.trim() ?? '';
    if (!last || /^#{1,6}\s/u.test(last)) {
      kept.pop();
    } else {
      break;
    }
  }
  const result = kept.join('\n').trim();
  return result || undefined;
}

/**
 * What a run is in words: its state with how long it has run ("running 2m 5s"),
 * then its kind, size, tally and nesting. The frame bar and the panel header
 * read the same facts.
 */
function flowRunFacts(run: FlowRun, presentation: FlowPresentation) {
  const { steps, members, runElapsed } = presentation;
  const stepwise = Boolean(run.view || run.execution?.length);
  const status = flowRunStatus(run, stepwise ? steps : members);
  const historyUnavailable = flowTaskHistoryUnavailable(
    run,
    stepwise ? steps.length : members.length,
  );
  const tally = historyUnavailable
    ? ''
    : stepTally((stepwise ? steps : members).map((row) => row.status));
  const count = historyUnavailable
    ? t`Task history not recorded`
    : stepwise
      ? flowRowCount(steps.length, true, run.flow)
      : flowRowCount(members.length, false, run.flow);
  const elapsed = runElapsed === undefined ? '' : formatDuration(runElapsed, 'short');
  return {
    status,
    historyUnavailable,
    state: [status.label.toLowerCase(), elapsed].filter(Boolean).join(' '),
    kind: flowLabel(run.flow),
    count,
    tally,
    depth: run.depth > 1 ? t`nested ${ph({ depth: run.depth })} flows deep` : '',
  };
}

/** The run's header, outcome, track, script and result, shared by the panel and full screen. */
export function FlowRunDetails({
  run,
  handle,
  label,
  args,
  presentation,
  layout,
  initialView = 'communication',
  framed = false,
  onOpenHandle,
  onFullScreen,
  openError,
  questions = [],
  sessionId,
}: {
  run: FlowRun;
  /** The conversation that started the run: a selected step's input is read from it. */
  sessionId?: string;
  /** A frame bar above already names the run, its facts, Full screen and its conversation. */
  framed?: boolean;
  /** Which visualization opens first: the step track or the communication graph. */
  initialView?: 'steps' | 'communication';
  /** The approval questions the run asked, with the answers. */
  questions?: readonly FlowQuestion[];
  handle: string;
  label?: string;
  args?: Record<string, unknown>;
  presentation: FlowPresentation;
  layout: 'panel' | 'wide';
  onOpenHandle: (handle: string, how?: SubagentOpenTarget) => void;
  onFullScreen?: () => void;
  openError?: string;
}) {
  const facts = flowRunFacts(run, presentation);
  const { status, historyUnavailable } = facts;
  const { steps, verdict, closing, runElapsed } = presentation;
  const workflow = run.view;
  const wide = layout === 'wide';
  const [viewMode, setViewMode] = useState<'steps' | 'communication'>(
    workflow ? initialView : 'communication',
  );
  const header =
    framed && !workflow && !openError ? null : (
      <header className="grid min-w-0 gap-1">
        {/* Full screen names the run and its state in its own title bar. */}
        {wide || framed ? null : (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold tracking-tight">
              <WorkflowIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
              <span className="truncate">{label || flowRunTitle(run.flow)}</span>
            </h2>
            <ClioStatus label={status.label} value={status.value} />
          </div>
        )}
        {framed ? null : (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <p className="min-w-0 text-xs text-muted-foreground">
              {[facts.kind, facts.count, facts.tally, rowDuration(runElapsed), facts.depth]
                .filter(Boolean)
                .join(', ')}
            </p>
            <FlowUsageSummary inline usage={run.usage} />
            <div className="ml-auto flex items-center gap-1">
              {onFullScreen ? (
                <Button onClick={onFullScreen} size="xs" variant="ghost">
                  <Maximize2Icon aria-hidden="true" /> {t`Full screen`}
                </Button>
              ) : null}
              <Button onClick={() => onOpenHandle(handle)} size="xs" variant="ghost">
                {t`See conversation`}
              </Button>
            </div>
          </div>
        )}
        {workflow ? <WorkflowBounds view={workflow} /> : null}
        {openError ? (
          <p className="text-sm text-destructive" role="alert">
            {openError}
          </p>
        ) : null}
      </header>
    );
  // Councils/arenas keep their compact railroad on the inline card and use the
  // unified Explorer here; only scripted workflows keep the separate Steps DAG tab.
  const viewSwitcher = workflow ? (
    <div
      aria-label={t`Flow visualization`}
      className="flex items-center gap-1"
      role="group"
      data-slot="flow-view-switcher"
    >
      <Button
        aria-pressed={viewMode === 'communication'}
        className="cursor-pointer"
        onClick={() => setViewMode('communication')}
        size="xs"
        variant={viewMode === 'communication' ? 'secondary' : 'ghost'}
      >
        <NetworkIcon aria-hidden="true" className="size-3.5" />
        {t`Explorer`}
      </Button>
      <Button
        aria-pressed={viewMode === 'steps'}
        className="cursor-pointer"
        onClick={() => setViewMode('steps')}
        size="xs"
        variant={viewMode === 'steps' ? 'secondary' : 'ghost'}
      >
        <WorkflowIcon aria-hidden="true" className="size-3.5" />
        {t`Steps`}
      </Button>
    </div>
  ) : null;
  const topOutcomeVerdict =
    !workflow && closing && run.status === 'completed'
      ? verdict.verdict?.trim() || undefined
      : undefined;
  const topOutcomeMarkdown =
    !workflow && closing && run.status === 'completed' && !topOutcomeVerdict
      ? openingProseMarkdown(
          run.flow === 'arena'
            ? verdict.rationale?.trim() || verdict.answer?.trim()
            : verdict.answer?.trim() || verdict.rationale?.trim(),
        )
      : undefined;
  const topOutcome =
    !workflow && closing && run.status === 'completed' && verdict ? (
      <details
        className="group rounded-lg border bg-card/40 px-3 py-2 text-xs"
        data-slot="flow-outcome-summary"
      >
        <summary className="flex cursor-pointer list-none items-start justify-between gap-2 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-semibold text-foreground">{t`Outcome`}</span>
              {facts.tally ? (
                <span className="text-[11px] text-muted-foreground">{facts.tally}</span>
              ) : null}
            </div>
            {topOutcomeVerdict ? (
              <p className="mt-1.5 text-xs leading-5 text-muted-foreground group-open:hidden">
                {topOutcomeVerdict}
              </p>
            ) : topOutcomeMarkdown ? (
              <div className="relative mt-1.5 max-h-[5.5rem] overflow-hidden text-xs leading-5 text-muted-foreground group-open:hidden">
                <ContentMarkdown
                  className="text-xs leading-5 [&_h1]:text-xs [&_h1]:font-semibold [&_h2]:text-xs [&_h2]:font-semibold [&_h3]:text-xs [&_h3]:font-semibold [&_h4]:text-xs [&_h4]:font-semibold [&_ol]:my-0.5 [&_p]:my-0.5 [&_ul]:my-0.5"
                  controls={false}
                >
                  {topOutcomeMarkdown}
                </ContentMarkdown>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-card/95 to-transparent"
                />
              </div>
            ) : null}
          </div>
          <span className="shrink-0 text-[11px] font-medium text-primary group-open:hidden">
            {t`Full synthesis`}
          </span>
          <span className="hidden shrink-0 text-[11px] font-medium text-primary group-open:inline">
            {t`Hide synthesis`}
          </span>
        </summary>
        <div className="mt-2.5 border-t pt-2.5">
          <FlowVerdictView flow={run.flow} verdict={verdict} />
        </div>
      </details>
    ) : null;
  const track =
    viewMode === 'communication' ? (
      <Suspense
        fallback={<StateView kind="loading" size="panel" title={t`Loading flow explorer`} />}
      >
        <FlowCommunicationView
          handle={handle}
          label={label}
          layout={layout}
          onOpenHandle={onOpenHandle}
          presentation={presentation}
          run={run}
          sessionId={sessionId}
        />
      </Suspense>
    ) : (
      <FlowTrack
        className={cn('rounded-md border bg-background/60 p-2', wide && 'p-4 sm:p-6 [&_svg]:mx-auto')}
        flow={run.flow}
        fontSize={wide ? 14 : 12}
        onOpenHandle={onOpenHandle}
        presentation={presentation}
        questions={questions}
        scale={wide ? 1.5 : 1}
        sessionId={sessionId}
        usage={run.usage}
        historyUnavailable={historyUnavailable}
      />
    );
  const after = (
    <>
      {!workflow && !closing && run.status === 'completed' && run.result !== undefined ? (
        <FlowResult result={run.result} />
      ) : null}
      {workflow && run.status === 'completed' && run.result !== undefined && run.result !== null ? (
        <FlowResult result={run.result} />
      ) : null}
      <FlowScript args={args} run={run} steps={steps} />
      {run.events.length ? (
        <details className="rounded-md border px-2 py-1.5 text-xs">
          <summary className="cursor-pointer font-medium">
            {t`What happened, in order (${ph({ count: run.events.length })})`}
          </summary>
          <ol className="mt-2 grid gap-1">
            {run.events.map((event, index) => (
              <li
                className="flex flex-wrap gap-x-2"
                key={`${event.event}:${event.step ?? ''}:${index}`}
              >
                <span className="font-medium">{event.event.replaceAll('_', ' ')}</span>
                {event.step ? <span className="text-muted-foreground">{event.step}</span> : null}
                {typeof event.by === 'string' && event.by ? (
                  <span className="text-muted-foreground">{t`by ${ph({ by: event.by })}`}</span>
                ) : null}
                {typeof event.message === 'string' ? (
                  <span className="text-muted-foreground">{event.message}</span>
                ) : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </>
  );
  return (
    <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {header}
      {topOutcome}
      {viewSwitcher}
      {run.outcome ? (
        <FlowStall
          cancelled={run.status === 'cancelled'}
          details
          onOpenHandle={onOpenHandle}
          outcome={run.outcome}
        />
      ) : null}
      {workflow ? (
        <FlowApprovals
          onOpenQuestions={() => onOpenHandle(handle, 'conversation')}
          questions={run.questions.length}
          view={workflow}
        />
      ) : null}
      <FlowEdits
        onOpenHandle={onOpenHandle}
        questions={questions}
        run={run}
        showAwaiting={false}
        steps={steps}
      />
      {/* Full screen gives the diagram the whole width, to follow (or record) the run. */}
      {track}
      {after}
    </div>
  );
}

function FlowResult({ result }: { result: unknown }) {
  const finals = workflowFinalAnswers(result);
  const answer =
    result && typeof result === 'object' && 'answer' in result
      ? (result as { answer: unknown }).answer
      : result;
  return (
    <section aria-label={t`Flow result`} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{t`Result`}</h3>
      {finals ? (
        // A workflow's result is its final steps' answers; each earlier step's answer is
        // on that step in the diagram, not repeated here.
        finals.map(([step, text]) => (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1" key={step}>
            {finals.length > 1 ? <p className="text-xs font-medium">{step}</p> : null}
            <ContentMarkdown className="text-sm leading-6">{text}</ContentMarkdown>
          </div>
        ))
      ) : typeof answer === 'string' ? (
        // The answer is the model's Markdown, rendered as the conversation renders it.
        <ContentMarkdown className="text-sm leading-6">{answer}</ContentMarkdown>
      ) : (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 font-mono text-xs">
          {JSON.stringify(answer, null, 2)}
        </pre>
      )}
    </section>
  );
}

/** A completed workflow's final steps (none waits on them) with their answers, in order. */
function workflowFinalAnswers(result: unknown): Array<[string, string]> | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const { results, workflow } = result as {
    results?: Record<string, unknown>;
    workflow?: { steps?: Array<{ id?: unknown; after?: unknown }> };
  };
  const steps = workflow?.steps;
  if (!results || typeof results !== 'object' || !Array.isArray(steps)) return undefined;
  const waitedOn = new Set(
    steps.flatMap((step) => (Array.isArray(step.after) ? step.after.map(String) : [])),
  );
  const finals = steps
    .map((step) => String(step.id ?? ''))
    .filter((id) => id && !waitedOn.has(id) && typeof results[id] === 'string')
    .map((id): [string, string] => [id, String(results[id])]);
  return finals.length ? finals : undefined;
}
