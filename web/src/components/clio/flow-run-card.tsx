import { flowRunActive } from '@clio/core/v3';
import { useNearViewport } from '@clio/view-kit/react/use-near-viewport';
import { PanelRightOpenIcon } from 'lucide-react';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Artifact } from '@/components/ai-elements/artifact';
import { Button } from '@clio/view-kit/react/button';
import {
  useFlowQuestions,
  useFlowRun,
  useFlowTaskRecord,
  useOpenTaskHandle,
} from '@/hooks/use-flow-run';
import {
  rowDuration,
  useFlowPresentation,
  useSessionAgentRef,
} from '@/hooks/use-flow-presentation';
import { FlowDetailBand } from './flow-detail-band';
import { FlowPayloadSection } from './flow-payload-section';
import { FlowEdits } from './flow-run-edit-list';
import {
  flowRowCount,
  flowRunInput,
  flowRunStatus,
  flowTaskHistoryUnavailable,
  settledTaskStatus,
} from './flow-run-presentation';
import { FlowUsageSummary } from './flow-run-usage';
import { FlowModeSwitch, FlowRunDetails, FlowRunFullScreen, type FlowViewMode } from './flow-run-view';
import { FlowTimeline } from './flow-timeline';
import { flowPresentationPicks } from './flow-presentation-picks';
import { FlowTrack } from './flow-track';
import { flowRunTitle, type FlowToolDescriptor } from './flow-tool-presentation';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { PresentationNavigation } from './presentation-navigation';
import { ClioStatus } from '@clio/view-kit/react/status';
import type { SubagentOpenTarget } from './subagent-card';
import { plural, t } from '@lingui/core/macro';

/**
 * The flow an agent started, rendered inline in the conversation:
 * - Header: status pill, flow title, step summary (no middle dots), duration;
 *   right side: `Flow map | Timeline` switch and icon-only `Open in panel`.
 * - Flow `Input` (`<FlowPayloadSection>`).
 * - Middle visualization (`<FlowTrack>` railroad / auto-vertical stage track, or `<FlowTimeline>`).
 * - Bottom neutral `<FlowDetailBand>`: `Flow result` by default, swapping in place
 *   to `<FlowStepInlineBand>` when a step is selected.
 */
export function FlowRunCard({
  flow,
  sessionId,
  suppressSynthesis = false,
}: {
  flow: FlowToolDescriptor & { handle: string };
  sessionId: string;
  /** Retained for caller compatibility; Flow result always lives inside the card's bottom band. */
  suppressSynthesis?: boolean;
}) {
  return (
    <FlowRunCardBody flow={flow} sessionId={sessionId} suppressSynthesis={suppressSynthesis} />
  );
}

interface RestartLink {
  onShowStopped: () => void;
}

function FlowRunCardBody({
  flow,
  sessionId,
  restartOf,
}: {
  flow: FlowToolDescriptor & { handle: string };
  sessionId: string;
  restartOf?: RestartLink;
  suppressSynthesis?: boolean;
}) {
  const [showStopped, setShowStopped] = useState(false);
  const [viewMode, setViewMode] = useState<FlowViewMode>('map');
  const [selectedKey, setSelectedKey] = useState<string>();
  const [openInPanelKey, setOpenInPanelKey] = useState<string>();
  const [fullScreen, setFullScreen] = useState(false);

  const viewport = useRef<HTMLDivElement>(null);
  const near = useNearViewport(viewport);
  const navigation = useContext(PresentationNavigation);
  const run = useFlowRun(sessionId, flow.handle, near, { keepWhileRunning: true });
  const onOpenSubagent = navigation?.onOpenSubagent;
  const open = useOpenTaskHandle(
    useCallback((subagent, target) => onOpenSubagent?.(subagent, target), [onOpenSubagent]),
  );
  const openHandle = useCallback(
    (handle: string, how: SubagentOpenTarget = 'canvas') => open.mutate({ handle, target: how }),
    [open],
  );

  const agentRef = useSessionAgentRef(sessionId);
  const presentation = useFlowPresentation(run.data, agentRef, flow.args, sessionId, near);
  const title = flowRunTitle(flow.flow, Boolean(restartOf));
  const data = run.data;
  const activeRun = Boolean(data && flowRunActive(data));
  const questions = useFlowQuestions(sessionId, data, near || fullScreen || activeRun);
  const task = useFlowTaskRecord(sessionId, flow.handle, near && data === null);
  const ended = data === null && task.data ? settledTaskStatus(task.data) : undefined;
  const awaitingCheckpoint = data === null && Boolean(task.data) && !ended;
  const refetchRun = run.refetch;
  useEffect(() => {
    if (awaitingCheckpoint) void refetchRun();
  }, [awaitingCheckpoint, task.dataUpdatedAt, refetchRun]);

  const { steps, members, runElapsed } = presentation;
  const stepwise = Boolean(data?.view || data?.execution?.length);
  const rows = stepwise ? steps : members;
  const status = data ? flowRunStatus(data, rows) : ended;
  const historyUnavailable = data ? flowTaskHistoryUnavailable(data, rows.length) : false;

  const stepSummary = data
    ? historyUnavailable
      ? t`Task history not recorded`
      : flowRowCount(rows.length, stepwise, data.flow)
    : run.isPending
      ? t`Loading the run…`
      : run.error
        ? t`The run could not be loaded`
        : ended
          ? task.data?.error_reason || t`Ended before its run was recorded`
          : t`Not started yet`;

  const duration = data ? rowDuration(runElapsed) : undefined;
  const inputPayload = useMemo(
    () => (data ? flowRunInput(data, flow.args) : undefined),
    [data, flow.args],
  );
  const picks = useMemo(
    () => (data ? flowPresentationPicks(data.flow, presentation) : new Map()),
    [data, presentation],
  );
  const selectedPick = selectedKey ? picks.get(selectedKey)?.pick : undefined;

  const handleSelectStep = useCallback((key: string) => {
    setSelectedKey((prev) => (prev === key ? undefined : key));
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedKey(undefined);
  }, []);

  const handleOpenStepTranscript = useCallback(
    (targetHandle: string) => {
      // Mark the step as open in the side panel and restore Flow result in the card.
      if (selectedKey) setOpenInPanelKey(selectedKey);
      setSelectedKey(undefined);
      openHandle(targetHandle, 'canvas');
    },
    [openHandle, selectedKey],
  );

  const openPanel = navigation?.onOpenFlow
    ? () => navigation.onOpenFlow?.(flow.handle, title)
    : undefined;

  const successor = data?.restarted_as;
  if (successor && !showStopped) {
    return (
      <div className="min-w-0" ref={viewport}>
        <FlowRunCardBody
          flow={{ ...flow, handle: successor }}
          restartOf={{ onShowStopped: () => setShowStopped(true) }}
          sessionId={sessionId}
        />
      </div>
    );
  }

  const restartNote = restartOf ? (
    <RestartNotice
      action={t`Show the stopped run`}
      message={t`This run continues one that was stopped. Steps that finished were kept; only unfinished steps run again.`}
      onAction={restartOf.onShowStopped}
    />
  ) : successor ? (
    <RestartNotice
      action={t`Show the restarted run`}
      message={t`This run was stopped and later restarted.`}
      onAction={() => setShowStopped(false)}
    />
  ) : null;

  return (
    <div className="min-w-0" ref={viewport}>
      <Artifact
        className="w-full min-w-0 overflow-hidden shadow-none"
        data-slot="flow-run-card"
      >
        <header className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-border/70 bg-card/50 px-3.5 py-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
            {status ? (
              <ClioStatus
                className="shrink-0 px-1.5 py-0 text-caption"
                label={status.label}
                value={status.value}
              />
            ) : null}
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</span>
            {stepSummary ? (
              <span className="min-w-0 text-xs text-muted-foreground">{stepSummary}</span>
            ) : null}
            {duration ? (
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {duration}
              </span>
            ) : null}
          </div>

          {data ? (
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <FlowModeSwitch onChange={setViewMode} value={viewMode} />
              <IconButton
                icon={<PanelRightOpenIcon />}
                label={t`Open in panel`}
                onClick={openPanel ?? (() => setFullScreen(true))}
                size="sm"
              />
            </div>
          ) : null}
        </header>

        {data ? (
          <>
            <div className="grid min-w-0 gap-3 px-3.5 py-3">
              {restartNote}

              {inputPayload !== undefined ? (
                <FlowPayloadSection
                  dialogTitle={t`${title}: Input`}
                  label={t`Input`}
                  previewLines={3}
                  raw={inputPayload}
                />
              ) : null}

              {viewMode === 'map' ? (
                <FlowTrack
                  active={near || fullScreen}
                  flow={data.flow}
                  flowHandle={flow.handle}
                  fontSize={12}
                  historyUnavailable={historyUnavailable}
                  onClearSelection={handleClearSelection}
                  onOpenHandle={handleOpenStepTranscript}
                  onSelect={handleSelectStep}
                  openInPanel={openInPanelKey}
                  presentation={presentation}
                  questions={questions}
                  renderInlineDetails={false}
                  selected={selectedKey}
                  sessionId={sessionId}
                  usage={data.usage}
                />
              ) : (
                <FlowTimeline
                  onSelect={handleSelectStep}
                  openInPanel={openInPanelKey}
                  presentation={presentation}
                  selected={selectedKey}
                />
              )}

              {data.view?.awaiting_approval.length ? (
                <p
                  className="rounded-md border border-warning/40 bg-warning/5 px-2.5 py-1.5 text-xs"
                  role="status"
                >
                  {plural(data.view.awaiting_approval.length, {
                    one: 'A proposed step is waiting for your approval.',
                    other: '# proposed steps are waiting for your approval.',
                  })}
                </p>
              ) : null}

              <FlowEdits
                onOpenHandle={openHandle}
                questions={questions}
                run={data}
                steps={steps}
              />

              <FlowUsageSummary usage={data.usage} />

              {open.error ? (
                <p className="text-xs text-destructive" role="alert">
                  {open.error.message}
                </p>
              ) : null}
            </div>

            <FlowDetailBand
              flowHandle={flow.handle}
              flowTitle={title}
              onClearSelection={handleClearSelection}
              onOpenHandle={handleOpenStepTranscript}
              presentation={presentation}
              questions={questions}
              run={data}
              selectedPick={selectedPick}
              sessionId={sessionId}
            />
          </>
        ) : run.error ? (
          <div className="p-3.5 text-xs text-destructive" role="alert">
            {run.error.message}
          </div>
        ) : null}

        {data ? (
          <FlowRunFullScreen
            onOpenChange={setFullScreen}
            open={fullScreen}
            run={data}
            title={title}
          >
            <FlowRunDetails
              args={flow.args}
              handle={flow.handle}
              label={title}
              layout="wide"
              onOpenHandle={(target, how) => {
                setFullScreen(false);
                openHandle(target, how);
              }}
              openError={open.error?.message}
              presentation={presentation}
              questions={questions}
              run={data}
              sessionId={sessionId}
            />
          </FlowRunFullScreen>
        ) : null}
      </Artifact>
    </div>
  );
}

function RestartNotice({
  message,
  action,
  onAction,
}: {
  message: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs"
      role="status"
    >
      <span className="min-w-[min(100%,14rem)] flex-1">{message}</span>
      <Button className="h-6 w-fit px-2 text-xs" onClick={onAction} size="xs" variant="outline">
        {action}
      </Button>
    </div>
  );
}
