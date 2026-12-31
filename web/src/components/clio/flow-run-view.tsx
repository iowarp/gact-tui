import type { FlowRun, SubagentRun } from '@clio/core/v3';
import { Maximize2Icon, MessagesSquareIcon, Minimize2Icon, WorkflowIcon } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Dialog, DialogContent, DialogTitle } from '@clio/view-kit/react/dialog';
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
import { formatDuration } from '@clio/view-kit/react/format';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { FlowDetailBand } from './flow-detail-band';
import { FlowPayloadSection } from './flow-payload-section';
import type { FlowQuestion } from './flow-run-edits';
import { FlowEdits } from './flow-run-edit-list';
import { FlowApprovals, FlowScript, WorkflowBounds } from './flow-run-parts';
import {
  flowRowCount,
  flowRunInput,
  flowRunStatus,
  flowTaskHistoryUnavailable,
  settledTaskStatus,
} from './flow-run-presentation';
import { FlowUsageSummary } from './flow-run-usage';
import { FlowTimeline } from './flow-timeline';
import { flowPresentationPicks } from './flow-presentation-picks';
import { FlowTrack } from './flow-track';
import { flowRunTitle } from './flow-tool-presentation';
import { FrameBar, FrameCrumbs, type FrameCrumb } from '@clio/view-kit/react/frame-bar';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { StateView } from '@clio/view-kit/react/state-view';
import { ClioStatus } from '@clio/view-kit/react/status';
import type { SubagentOpenTarget } from './subagent-card';
import { ph, t } from '@lingui/core/macro';

export type FlowViewMode = 'map' | 'timeline';

/** Segmented `Flow map | Timeline` switch shared between the inline card and side panel. */
export function FlowModeSwitch({
  value,
  onChange,
}: {
  value: FlowViewMode;
  onChange: (next: FlowViewMode) => void;
}) {
  return (
    <div
      aria-label={t`Flow visualization`}
      className="inline-flex items-center rounded-md border border-border bg-muted/50 p-0.5"
      data-slot="flow-mode-switch"
      role="group"
    >
      <button
        aria-pressed={value === 'map'}
        className={cn(
          'cursor-pointer rounded-sm px-2 py-0.5 text-xs font-medium transition-colors',
          value === 'map'
            ? 'bg-background text-foreground shadow-2xs'
            : 'text-muted-foreground hover:text-foreground',
        )}
        onClick={() => onChange('map')}
        type="button"
      >
        {t`Flow map`}
      </button>
      <button
        aria-pressed={value === 'timeline'}
        className={cn(
          'cursor-pointer rounded-sm px-2 py-0.5 text-xs font-medium transition-colors',
          value === 'timeline'
            ? 'bg-background text-foreground shadow-2xs'
            : 'text-muted-foreground hover:text-foreground',
        )}
        onClick={() => onChange('timeline')}
        type="button"
      >
        {t`Timeline`}
      </button>
    </div>
  );
}

/**
 * Panel and full-screen view of a flow run using the same Option B layout as
 * `FlowRunCard`: Flow Input, `Flow map | Timeline` (with automatic vertical
 * stage track at `<= 640px`), and `<FlowDetailBand>`.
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
  const task = useFlowTaskRecord(sessionId, handle, run.data === null);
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
  const facts = flowRunFacts(data, presentation);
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
      questions={questions}
      run={data}
      sessionId={sessionId}
    />
  );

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
            {facts.summary ? <span className="tabular-nums">{facts.summary}</span> : null}
            <FlowUsageSummary inline usage={data.usage} />
          </>,
          <>
            <IconButton
              icon={<Maximize2Icon />}
              label={t`Full screen`}
              onClick={() => setFullScreen(true)}
              size="sm"
            />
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

/** Full-viewport dialog for one run, closed with Exit full screen or Escape. */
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
        className="inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0 grid h-[calc(100dvh-var(--app-banner-offset,0px))] max-h-none w-screen max-w-none translate-x-0 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none p-0 sm:max-w-none"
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

function flowRunFacts(run: FlowRun, presentation: FlowPresentation) {
  const { steps, members, runElapsed } = presentation;
  const stepwise = Boolean(run.view || run.execution?.length);
  const rows = stepwise ? steps : members;
  const status = flowRunStatus(run, rows);
  const historyUnavailable = flowTaskHistoryUnavailable(run, rows.length);
  const summary = historyUnavailable
    ? t`Task history not recorded`
    : flowRowCount(rows.length, stepwise, run.flow);
  const elapsed = runElapsed === undefined ? '' : formatDuration(runElapsed, 'short');
  return {
    status,
    historyUnavailable,
    state: [status.label.toLowerCase(), elapsed].filter(Boolean).join(' '),
    summary,
    depth: run.depth > 1 ? t`nested ${ph({ depth: run.depth })} flows deep` : '',
  };
}

/** Shared panel & full-screen run view matching the Option B design. */
export function FlowRunDetails({
  run,
  handle,
  label,
  args,
  presentation,
  layout,
  framed = false,
  onOpenHandle,
  onFullScreen,
  openError,
  questions = [],
  sessionId,
}: {
  run: FlowRun;
  sessionId?: string;
  framed?: boolean;
  /** Retained for caller compatibility. */
  initialView?: 'steps' | 'communication' | FlowViewMode;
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
  const { steps, runElapsed } = presentation;
  const workflow = run.view;
  const wide = layout === 'wide';
  const title = label || flowRunTitle(run.flow);

  const [viewMode, setViewMode] = useState<FlowViewMode>('map');
  const [selectedKey, setSelectedKey] = useState<string>();
  const [openInPanelKey, setOpenInPanelKey] = useState<string>();

  const inputPayload = useMemo(() => flowRunInput(run, args), [run, args]);
  const picks = useMemo(() => flowPresentationPicks(run.flow, presentation), [run.flow, presentation]);
  const selectedPick = selectedKey ? picks.get(selectedKey)?.pick : undefined;

  const handleSelectStep = useCallback((key: string) => {
    setSelectedKey((prev) => (prev === key ? undefined : key));
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedKey(undefined);
  }, []);

  const handleOpenStepTranscript = useCallback(
    (targetHandle: string) => {
      if (selectedKey) setOpenInPanelKey(selectedKey);
      setSelectedKey(undefined);
      onOpenHandle(targetHandle, 'canvas');
    },
    [onOpenHandle, selectedKey],
  );

  return (
    <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <header className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {!wide && !framed ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
            <ClioStatus label={status.label} value={status.value} />
            <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</h2>
            {facts.summary ? (
              <span className="text-xs text-muted-foreground">{facts.summary}</span>
            ) : null}
            {rowDuration(runElapsed) ? (
              <span className="text-xs tabular-nums text-muted-foreground">
                {rowDuration(runElapsed)}
              </span>
            ) : null}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
            {facts.summary ? (
              <span className="text-xs text-muted-foreground">{facts.summary}</span>
            ) : null}
            {facts.depth ? (
              <span className="text-xs text-muted-foreground">{facts.depth}</span>
            ) : null}
          </div>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <FlowModeSwitch onChange={setViewMode} value={viewMode} />
          {!framed && onFullScreen ? (
            <IconButton
              icon={<Maximize2Icon />}
              label={t`Full screen`}
              onClick={onFullScreen}
              size="sm"
            />
          ) : null}
          {!framed ? (
            <IconButton
              icon={<MessagesSquareIcon />}
              label={t`See conversation`}
              onClick={() => onOpenHandle(handle)}
              size="sm"
            />
          ) : null}
        </div>
      </header>

      {workflow ? <WorkflowBounds view={workflow} /> : null}
      {openError ? (
        <p className="text-sm text-destructive" role="alert">
          {openError}
        </p>
      ) : null}

      {inputPayload !== undefined ? (
        <FlowPayloadSection
          dialogTitle={t`${title}: Input`}
          label={t`Input`}
          previewLines={3}
          raw={inputPayload}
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

      {viewMode === 'map' ? (
        <FlowTrack
          className={cn(wide && 'p-4 sm:p-6 [&_svg]:mx-auto')}
          flow={run.flow}
          flowHandle={handle}
          fontSize={wide ? 14 : 12}
          historyUnavailable={historyUnavailable}
          onClearSelection={handleClearSelection}
          onOpenHandle={handleOpenStepTranscript}
          onSelect={handleSelectStep}
          openInPanel={openInPanelKey}
          presentation={presentation}
          questions={questions}
          renderInlineDetails={false}
          scale={wide ? 1.5 : 1}
          selected={selectedKey}
          sessionId={sessionId}
          usage={run.usage}
        />
      ) : (
        <FlowTimeline
          onSelect={handleSelectStep}
          openInPanel={openInPanelKey}
          presentation={presentation}
          selected={selectedKey}
        />
      )}

      <FlowDetailBand
        className="rounded-lg border border-border/70"
        flowHandle={handle}
        flowTitle={title}
        onClearSelection={handleClearSelection}
        onOpenHandle={handleOpenStepTranscript}
        presentation={presentation}
        questions={questions}
        run={run}
        selectedPick={selectedPick}
        sessionId={sessionId}
      />

      {workflow ? <FlowScript args={args} run={run} steps={steps} /> : null}

      {run.events.length ? (
        <details className="rounded-md border px-2.5 py-1.5 text-xs">
          <summary className="cursor-pointer font-medium">
            {t`What happened, in order (${ph({ count: run.events.length })})`}
          </summary>
          <ol className="mt-2 grid gap-1">
            {run.events.map((event, index) => {
              const isStateReplaced = event.event === 'workflow_state_conflict';
              const eventLabel = isStateReplaced
                ? t`state value replaced`
                : event.event.replaceAll('_', ' ');
              const stateKey =
                isStateReplaced && typeof event.key === 'string' && event.key ? event.key : '';
              const earlierStep =
                isStateReplaced && typeof event.earlier_step === 'string' ? event.earlier_step : '';
              const laterStep =
                isStateReplaced && typeof event.later_step === 'string' ? event.later_step : '';
              return (
                <li
                  className="flex flex-wrap gap-x-2"
                  key={`${event.event}:${event.step ?? stateKey}:${index}`}
                >
                  <span className="font-medium">{eventLabel}</span>
                  {stateKey ? (
                    <code className="font-mono text-muted-foreground">{stateKey}</code>
                  ) : null}
                  {earlierStep && laterStep ? (
                    <span className="text-muted-foreground">
                      {earlierStep} → {laterStep}
                    </span>
                  ) : null}
                  {event.step ? <span className="text-muted-foreground">{event.step}</span> : null}
                  {typeof event.by === 'string' && event.by ? (
                    <span className="text-muted-foreground">{t`by ${ph({ by: event.by })}`}</span>
                  ) : null}
                  {typeof event.message === 'string' ? (
                    <span className="text-muted-foreground">{event.message}</span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </details>
      ) : null}
    </div>
  );
}
