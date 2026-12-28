import type { Message, SubagentRun, ToolInvocation } from '@clio/core/v3';
import { ActivityIcon, BracesIcon, GitForkIcon } from 'lucide-react';
import { lazy, Suspense, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDuration } from '@/lib/format';
import { mergeSessionSubagents } from '@/lib/session-agent-tasks';
import { withSubagentOrigins } from '@/lib/subagent-origins';
import { ClioContextCanvasPanel } from './context-canvas-panel';
import {
  artifactVersionByToolId,
  asyncProcessDetail,
  agentInteractionActivityItems,
  childProjectionActivityItems,
  ClioActivityTimeline,
  type ObservabilityActivityItem,
} from './observability-activity';
import { ClioActivityTimelineList } from './activity-timeline-list';
import { ActivityRecordFooter, ProvenanceSourceBar } from './observability-provenance';
import { WorkspaceFoldersBar } from './workspace-folders';
import { ClioStatus } from './status';
import { isQuestionWaitTool } from './question-tool-presentation';
import {
  asyncProcessHandle,
  filterActivityTimelineHistoryProcesses,
  isDelegatedChildProcess,
  isDirectRootProcess,
  processInvocationRef,
} from './task-history';
import { getToolStatus, getToolSummary } from './tool-presentation';
import { compactDuration, toolActivityName, toolTimingFact } from './workbench-activity-model';
import type { SubagentOpenTarget } from './subagent-card';

import type { ObservabilityView } from './observability-view-storage';
export type { ObservabilityView } from './observability-view-storage';
import {
  OBSERVABILITY_VIEWS,
  observabilityViewStorageKey,
  restoredObservabilityView,
} from './observability-view-storage';
import { ObservabilityViewControl } from './observability-view-control';

import type { ClioObservabilityDockProps } from './observability-dock-shell';
import { ResourceLoading } from './resource-states';
import { ph, t } from '@lingui/core/macro';
export { ClioObservabilityDock, type ClioObservabilityDockProps } from './observability-dock-shell';

// React Flow and its layout code load when the relationships view first opens.
const ConversationRelationships = lazy(() =>
  import('./conversation-relationships').then((module) => ({
    default: module.ConversationRelationships,
  })),
);

export function ClioObservabilityView({
  workspaceFolders,
  contextFiles,
  contextFrames,
  messages,
  processes,
  workPages,
  tools,
  runs,
  subagents,
  context,
  contextError,
  contextFilesError,
  contextFilesPending,
  contextFramesError,
  contextFramesPending,
  contextTargets,
  processesError,
  processesPending,
  selectedContextTargetId,
  compactContextPending,
  contextPreferencesPending,
  onCompactContext,
  onContextTargetChange,
  onUpdateContextPreferences,
  onOpenFile,
  onOpenResource,
  onOpenSubagent,
  onOpenFlow,
  onOpenRun,
  executionProvenance,
  provenanceProviders,
  artifactProvenanceProvider,
  provenanceProvider,
  provenancePending,
  provenanceEarlier,
  provenanceDegradation,
  onProvenanceProviderChange,
  resources,
  session,
  hasEarlierMessages,
  sessionId,
  sessions,
  onOpenArtifact,
  requestedView,
  views,
  interactions = [],
}: ClioObservabilityDockProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  // A host that owns the view switch (the workbench's Activity tab) names the view.
  const control = useContext(ObservabilityViewControl);
  const [chosenView, setActiveView] = useState<ObservabilityView>(
    () => requestedView?.view ?? restoredObservabilityView(sessionId),
  );
  // The selected conversation survives switching views, not switching sessions.
  const [selected, setSelected] = useState<{ sessionId?: string; id: string }>();
  const selectedId = selected?.sessionId === sessionId ? selected?.id : undefined;
  const offered = (view: ObservabilityView) => !views || views.includes(view);
  const activeView =
    control?.view ?? (views && !views.includes(chosenView) ? views[0] : chosenView);
  // Reset the restored view when the session identity itself changes, without
  // an effect: adjusting state from a prop change during render (rather than
  // in a post-commit effect) avoids the extra render-then-reset flash.
  const [viewedSessionId, setViewedSessionId] = useState(sessionId);
  const [viewedRequestKey, setViewedRequestKey] = useState(requestedView?.key);
  if (sessionId !== viewedSessionId) {
    setViewedSessionId(sessionId);
    setViewedRequestKey(requestedView?.key);
    setActiveView(requestedView?.view ?? restoredObservabilityView(sessionId));
  } else if (requestedView && requestedView.key !== viewedRequestKey) {
    setViewedRequestKey(requestedView.key);
    setActiveView(requestedView.view);
  }
  useLayoutEffect(() => {
    if (!requestedView) return;
    if (sessionId)
      window.localStorage.setItem(observabilityViewStorageKey(sessionId), requestedView.view);
  }, [requestedView, sessionId]);
  const toolTurnContext = useMemo(() => toolActivityContext(messages), [messages]);
  const subagentTurnContext = useMemo(() => subagentActivityContext(messages), [messages]);
  const waitTurnContext = useMemo(
    () => waitActivityContext(tools, toolTurnContext),
    [toolTurnContext, tools],
  );
  const currentSession = session ?? sessions?.find((item) => item.id === sessionId);
  const historyProcessItems = workPages?.history?.items;
  const eligibleHistoryProcesses = useMemo(
    () =>
      filterActivityTimelineHistoryProcesses(historyProcessItems ?? [], {
        sessionId,
        session: currentSession,
        hasEarlierMessages,
        messages,
        tools,
        runs,
        subagents,
        executionProvenance,
        liveProcesses: processes,
      }),
    [
      currentSession,
      executionProvenance,
      hasEarlierMessages,
      historyProcessItems,
      messages,
      processes,
      runs,
      sessionId,
      subagents,
      tools,
    ],
  );
  const timelineProcesses = useMemo(
    () => [
      ...processes.filter((process) => !isDirectRootProcess(process, sessionId)),
      ...eligibleHistoryProcesses,
    ],
    [eligibleHistoryProcesses, processes, sessionId],
  );
  const drillInSubagents = useMemo(
    () => withSubagentOrigins(mergeSessionSubagents(subagents, timelineProcesses), sessions ?? []),
    [sessions, subagents, timelineProcesses],
  );
  const activity = useMemo<ObservabilityActivityItem[]>(() => {
    const projected = executionProvenance?.session_lineage;
    const lineageBySession = new Map(projected?.map((owner) => [owner.session_id, owner]) ?? []);
    const processByOwner = new Map(
      timelineProcesses
        .filter(
          (process) =>
            process.kind === 'agent' && (process.owner_session_id || process.child_session_id),
        )
        .map((process) => [process.owner_session_id ?? process.child_session_id!, process]),
    );
    const knownToolIds = new Set(tools.map((tool) => tool.id));
    const artifactVersions = artifactVersionByToolId(executionProvenance, tools);
    const items: ObservabilityActivityItem[] = [
      ...runs.map(
        (run): ObservabilityActivityItem => ({
          id: run.id,
          kind: 'run',
          label: run.summary || t`Run ${ph({ id: run.id.slice(0, 8) })}`,
          detail:
            run.elapsed_ms === undefined
              ? t`Agent run`
              : t`${ph({ duration: formatDuration(run.elapsed_ms) })} elapsed`,
          fact: run.elapsed_ms === undefined ? undefined : compactDuration(run.elapsed_ms),
          state: run.state,
          at: run.completed_at ?? run.started_at,
          timing: run.completed_at || run.started_at ? 'event' : undefined,
        }),
      ),
      ...tools.flatMap((tool): ObservabilityActivityItem[] => {
        if (isQuestionWaitTool(tool, tools, interactions)) {
          return [];
        }
        const eventAt = tool.completed_at ?? tool.started_at;
        const turnContext = toolTurnContext.get(tool.id);
        const process = processByOwner.get(tool.session_id);
        const owner = lineageBySession.get(tool.session_id);
        // Delegation is already represented by the branch-open lifecycle nodes.
        // Keeping a timestamp-less spawn tool beside those nodes repeats the same
        // event and can sort it away from the delegation it caused.
        if (
          !turnContext &&
          (((tool.name === 'spawn_agent_task' || tool.name === 'spawn_agents_parallel') &&
            timelineProcesses.some((candidate) => candidate.kind === 'agent')) ||
            // A started flow is its process row, labelled as the flow's run.
            ((tool.name === 'run_flow' || tool.name === 'run_workflow') &&
              timelineProcesses.some((candidate) => candidate.flow)))
        ) {
          return [];
        }
        const timingFact = toolTimingFact(tool);
        const baseLabel = toolActivityName(tool);
        const artifactVersion = artifactVersions.get(tool.id);
        const label =
          artifactVersion && !new RegExp(`\\b${artifactVersion}\\b`, 'iu').test(baseLabel)
            ? `${baseLabel} ${artifactVersion}`
            : baseLabel;
        return [
          {
            id: tool.id,
            kind: 'tool',
            toolName: tool.name,
            label,
            detail: getToolSummary(tool),
            fact: timingFact,
            state: getToolStatus(tool),
            at: eventAt ?? turnContext?.at,
            groupId: turnContext?.turnId,
            timing: eventAt ? 'event' : turnContext ? 'turn' : undefined,
            transcriptMessageId: turnContext?.messageId,
            rootSessionId: executionProvenance?.root_session_id ?? executionProvenance?.session_id,
            ownerSessionId: tool.session_id,
            ownerLabel: owner?.label,
            parentSessionId: owner?.parent_session_id,
            taskId: process?.id ?? owner?.task_id,
            taskPath: process?.task_path ?? owner?.task_path,
            depth: owner?.depth ?? process?.task_path?.length,
            causalOrder: turnContext?.causalOrder,
            causalMessageId: turnContext?.messageId,
          },
        ];
      }),
      // An empty session_lineage ([]) is a legal "no children" answer, not a
      // missing read — it must still fall back to the plain processes list, or
      // every background process renders zero rows here.
      ...(projected && projected.length > 0
        ? childProjectionActivityItems(
            executionProvenance,
            timelineProcesses,
            knownToolIds,
            onOpenFile,
            tools,
          )
        : timelineProcesses.map((process): ObservabilityActivityItem => {
            const refId = processInvocationRef(process);
            const refTurn = refId ? toolTurnContext.get(refId) : undefined;
            const handle = asyncProcessHandle(process);
            const opened = process.created_at ? Date.parse(process.created_at) : Number.NaN;
            const closed = process.updated_at ? Date.parse(process.updated_at) : Number.NaN;
            const settled = ![
              'queued',
              'running',
              'pending',
              'waiting_permission',
              'waiting_user',
            ].includes(process.live_state);
            const durationFact =
              settled && !Number.isNaN(opened) && !Number.isNaN(closed) && closed >= opened
                ? compactDuration(closed - opened)
                : undefined;
            const flowHandle = process.flow ? handle : undefined;
            const onActivate =
              flowHandle && onOpenFlow
                ? () => onOpenFlow(flowHandle, process.title)
                : !isDelegatedChildProcess(process, sessionId) && onOpenRun
                  ? () =>
                      onOpenRun(
                        handle,
                        process.title,
                        process.owner?.session_id ?? process.owner_session_id ?? sessionId,
                      )
                  : undefined;
            return {
              id: process.id,
              kind: 'process',
              label: process.title,
              detail: asyncProcessDetail(process),
              fact: durationFact,
              state: process.live_state,
              at: process.updated_at ?? process.created_at,
              groupId:
                refTurn?.turnId ??
                process.parent_turn_id ??
                (process.kind === 'mcp-task' ? `mcp-task:${process.id}` : undefined),
              timing: process.updated_at || process.created_at ? 'event' : undefined,
              rootSessionId: process.root_session_id ?? sessionId,
              ownerSessionId: process.child_session_id ?? process.owner_session_id,
              ownerLabel: process.title,
              parentSessionId: process.parent_session_id ?? sessionId,
              taskId: process.id,
              taskPath: process.task_path,
              depth: process.depth ?? process.task_path?.length,
              onActivate,
            };
          })),
      ...agentInteractionActivityItems(
        interactions.filter((interaction) => {
          // A native ask_user question already has its own Ask row in `tools`.
          if (
            interaction.source.protocol === 'native' &&
            interaction.source.tool_name === 'ask_user' &&
            ((interaction.source.invocation_id &&
              knownToolIds.has(interaction.source.invocation_id)) ||
              tools.some((tool) => tool.name === 'ask_user' || tool.name === 'ask_question'))
          ) {
            return false;
          }
          return true;
        }),
        timelineProcesses,
        executionProvenance?.root_session_id ?? executionProvenance?.session_id,
      ),
    ];
    return items
      .map((item) => {
        const lifecycleContext =
          item.taskId && item.lifecycle && item.lifecycle !== 'event'
            ? subagentTurnContext.get(`${item.taskId}:${item.lifecycle}`)
            : undefined;
        const waitContext =
          item.taskId && item.lifecycle === 'close' ? waitTurnContext.get(item.taskId) : undefined;
        const orderedItem = waitContext
          ? {
              ...item,
              causalOrder: waitContext.causalOrder - 0.5,
              causalMessageId: waitContext.messageId,
              transcriptMessageId: item.transcriptMessageId ?? waitContext.messageId,
            }
          : lifecycleContext
            ? {
                ...item,
                causalOrder: lifecycleContext.causalOrder,
                causalMessageId: lifecycleContext.messageId,
                transcriptMessageId: item.transcriptMessageId ?? lifecycleContext.messageId,
              }
            : item;
        const subagent = findSubagent(drillInSubagents, item.taskId, item.ownerSessionId);
        return subagent && onOpenSubagent
          ? {
              ...orderedItem,
              onOpen: (target: SubagentOpenTarget) => onOpenSubagent(subagent, target),
            }
          : orderedItem;
      })
      .sort((left, right) => {
        const byTime = (right.at ?? '').localeCompare(left.at ?? '');
        return byTime;
      });
  }, [
    drillInSubagents,
    executionProvenance,
    interactions,
    onOpenFile,
    onOpenFlow,
    onOpenRun,
    onOpenSubagent,
    runs,
    sessionId,
    subagentTurnContext,
    timelineProcesses,
    toolTurnContext,
    tools,
    waitTurnContext,
  ]);

  const turnStartedAt = useMemo(() => {
    const latestRun = runs.reduce<string | undefined>(
      (latest, run) =>
        run.started_at && (!latest || run.started_at > latest) ? run.started_at : latest,
      undefined,
    );
    const latestUserMessage = messages.reduce<string | undefined>(
      (latest, message) =>
        message.role === 'user' && message.created_at && (!latest || message.created_at > latest)
          ? message.created_at
          : latest,
      undefined,
    );
    if (!latestRun) return latestUserMessage;
    if (!latestUserMessage) return latestRun;
    return latestUserMessage > latestRun ? latestUserMessage : latestRun;
  }, [messages, runs]);
  const selectView = (value: string) => {
    if (!OBSERVABILITY_VIEWS.has(value as ObservabilityView)) return;
    const next = value as ObservabilityView;
    setActiveView(next);
    if (sessionId) {
      window.localStorage.setItem(observabilityViewStorageKey(sessionId), next);
    }
  };
  const provenanceBar = (
    <>
      <ProvenanceSourceBar
        execution={executionProvenance}
        artifactProvider={artifactProvenanceProvider}
        degradation={provenanceDegradation}
        earlier={provenanceEarlier}
        onProviderChange={onProvenanceProviderChange}
        pending={provenancePending}
        provider={provenanceProvider}
        providers={provenanceProviders}
      />
      <WorkspaceFoldersBar folders={workspaceFolders} />
    </>
  );
  const relationshipsView = (
    <Suspense fallback={<ResourceLoading label={t`Loading relationships`} />}>
      <ConversationRelationships
        sessions={sessions ?? []}
        sessionId={sessionId ?? ''}
        onOpenArtifact={onOpenArtifact}
        selectedId={selectedId}
        onSelect={(id) => setSelected({ sessionId, id })}
      />
    </Suspense>
  );
  const contextView = (
    <>
      <SectionState error={contextFilesError} section="attached" pending={contextFilesPending} />
      <SectionState error={contextFramesError} section="frames" pending={contextFramesPending} />
      <ClioContextCanvasPanel
        compactPending={compactContextPending}
        context={context}
        error={contextError}
        files={contextFiles}
        frames={contextFrames}
        resources={resources}
        onOpenResource={onOpenResource}
        tools={tools}
        messages={messages}
        onCompact={onCompactContext}
        onOpenFile={onOpenFile}
        onTargetChange={onContextTargetChange}
        onUpdatePreferences={onUpdateContextPreferences}
        preferencesPending={contextPreferencesPending}
        selectedTargetId={selectedContextTargetId}
        targets={contextTargets}
      />
    </>
  );
  // The workbench's Activity tab: its own header, then the view, with no second row of tabs.
  if (control?.renderHeader) {
    const renderHeader = control.renderHeader;
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col" ref={surfaceRef}>
        {activeView === 'activity' ? (
          <ClioActivityTimelineList
            footer={
              <ActivityRecordFooter
                artifactProvider={artifactProvenanceProvider}
                degradation={provenanceDegradation}
                earlier={provenanceEarlier}
                execution={executionProvenance}
                folders={workspaceFolders}
                onProviderChange={onProvenanceProviderChange}
                pending={provenancePending}
                provider={provenanceProvider}
                providers={provenanceProviders}
              />
            }
            items={activity}
            messages={messages}
            tools={tools}
            notice={
              processesError || processesPending ? (
                <div className="border-b px-3 py-1.5">
                  <SectionState
                    error={processesError}
                    section="background"
                    pending={processesPending}
                  />
                </div>
              ) : null
            }
            renderHeader={renderHeader}
            turnStartedAt={turnStartedAt}
            workPages={workPages}
          />
        ) : (
          <>
            {renderHeader(null)}
            <ScrollArea className="min-h-0 min-w-0 flex-1">
              {activeView === 'relationships' ? (
                <div className="min-w-0">{relationshipsView}</div>
              ) : (
                <div className="grid gap-4 p-4">{contextView}</div>
              )}
            </ScrollArea>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="@container/obs h-full min-h-0 min-w-0" ref={surfaceRef}>
      <Tabs className="h-full min-h-0 gap-0" onValueChange={selectView} value={activeView}>
        {control ? null : (
          <TabsList
            aria-label={t`Observability view`}
            variant="line"
            className="no-scrollbar h-9 w-full shrink-0 justify-start gap-0 overflow-x-auto overflow-y-hidden rounded-none border-b px-1.5 py-0 group-data-horizontal/tabs:h-9"
          >
            {offered('activity') ? (
              <ObservabilityTab
                icon={<ActivityIcon className="size-3.5" />}
                label={t`Timeline`}
                value="activity"
              />
            ) : null}
            {offered('relationships') ? (
              <ObservabilityTab
                icon={<GitForkIcon className="size-3.5" />}
                label={t`Relationships`}
                value="relationships"
              />
            ) : null}
            {offered('context') ? (
              <ObservabilityTab
                icon={<BracesIcon className="size-3.5" />}
                label={t`Context`}
                value="context"
              />
            ) : null}
          </TabsList>
        )}
        <ScrollArea className="min-h-0 min-w-0 flex-1">
          <TabsContent className="m-0 grid gap-2 p-4" value="activity">
            {provenanceBar}
            <SectionState error={processesError} section="background" pending={processesPending} />
            <ClioActivityTimeline items={activity} messages={messages} />
          </TabsContent>
          <TabsContent className="m-0 min-w-0" value="relationships">
            {relationshipsView}
          </TabsContent>
          <TabsContent className="m-0 grid gap-4 p-4" value="context">
            {contextView}
          </TabsContent>
        </ScrollArea>
      </Tabs>
    </div>
  );
}

/** Each section's states as whole messages. */
const SECTION_COPY = {
  attached: { unavailable: t`Attached context unavailable`, loading: t`Loading attached context` },
  frames: { unavailable: t`Context frames unavailable`, loading: t`Loading context frames` },
  background: { unavailable: t`Background work unavailable`, loading: t`Loading background work` },
};

/** States an observability section the service could not deliver, or has not delivered yet. */
function SectionState({
  error,
  section,
  pending,
}: {
  error?: string;
  section: keyof typeof SECTION_COPY;
  pending?: boolean;
}) {
  const copy = SECTION_COPY[section];
  if (error) return <ClioStatus detail={error} label={copy.unavailable} value="unavailable" />;
  if (pending) return <ClioStatus label={copy.loading} value="connecting" />;
  return null;
}

function ObservabilityTab({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <TabsTrigger
      aria-label={label}
      className="h-full min-w-max flex-none shrink-0 gap-1 px-2 text-xs focus-visible:ring-inset group-data-horizontal/tabs:after:bottom-0"
      value={value}
    >
      {icon}
      {/* A narrow pocket keeps only the selected view's name; the rest show their icon. */}
      <span className="hidden @[20rem]/obs:inline [[data-state=active]>&]:inline">{label}</span>
    </TabsTrigger>
  );
}

interface TranscriptActivityContext {
  at: string;
  causalOrder: number;
  messageId: string;
  turnId?: string;
}

function orderedMessageBlocks(message: Message) {
  return message.blocks
    .map((block, index) => ({ block, index }))
    .sort((left, right) => {
      const leftSequence = left.block.sequence ?? left.index;
      const rightSequence = right.block.sequence ?? right.index;
      return leftSequence - rightSequence || left.index - right.index;
    });
}

function toolActivityContext(messages: readonly Message[]): Map<string, TranscriptActivityContext> {
  const context = new Map<string, TranscriptActivityContext>();
  let turnId: string | undefined;
  let causalOrder = 0;
  for (const message of [...messages].sort((left, right) =>
    left.created_at.localeCompare(right.created_at),
  )) {
    if (message.role === 'user') turnId = message.id;
    for (const { block } of orderedMessageBlocks(message)) {
      causalOrder += 1;
      if (block.type === 'tool')
        context.set(block.tool_id, {
          at: message.created_at,
          causalOrder,
          messageId: message.id,
          turnId,
        });
    }
  }
  return context;
}

function subagentActivityContext(
  messages: readonly Message[],
): Map<string, TranscriptActivityContext> {
  const context = new Map<string, TranscriptActivityContext>();
  let turnId: string | undefined;
  let causalOrder = 0;
  for (const message of [...messages].sort((left, right) =>
    left.created_at.localeCompare(right.created_at),
  )) {
    if (message.role === 'user') turnId = message.id;
    for (const { block } of orderedMessageBlocks(message)) {
      causalOrder += 1;
      if (block.type !== 'subagent') continue;
      const lifecycle = block.stage === 'delegate.started' ? 'open' : 'close';
      context.set(`${block.subagent_id}:${lifecycle}`, {
        at: message.created_at,
        causalOrder,
        messageId: message.id,
        turnId,
      });
    }
  }
  return context;
}

function waitActivityContext(
  tools: readonly ToolInvocation[],
  toolContext: ReadonlyMap<string, TranscriptActivityContext>,
): Map<string, TranscriptActivityContext> {
  const context = new Map<string, TranscriptActivityContext>();
  for (const tool of tools) {
    if (tool.name !== 'wait_agent_tasks') continue;
    const waitContext = toolContext.get(tool.id);
    if (!waitContext || !tool.input || typeof tool.input !== 'object') continue;
    const taskIds = Reflect.get(tool.input, 'task_ids');
    if (!Array.isArray(taskIds)) continue;
    for (const taskId of taskIds) {
      if (typeof taskId === 'string') context.set(taskId, waitContext);
    }
  }
  return context;
}

function findSubagent(
  subagents: readonly SubagentRun[],
  taskId?: string,
  ownerSessionId?: string,
): SubagentRun | undefined {
  return subagents.find(
    (candidate) =>
      Boolean(taskId && candidate.id === taskId) ||
      Boolean(ownerSessionId && candidate.child_session_id === ownerSessionId),
  );
}
