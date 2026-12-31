import type { Artifact, AsyncProcess, RunState, SubagentRun } from '@clio/core/v3';
import { notifyManager, type QueryClient, useQueryClient } from '@tanstack/react-query';
import { ArrowUpLeftIcon, WorkflowIcon } from 'lucide-react';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Alert, AlertDescription, AlertTitle } from '@clio/view-kit/react/alert';
import { Button } from '@clio/view-kit/react/button';
import { useActiveModelOptions } from '@/hooks/use-active-model-options';
import {
  knownParentSessionId,
  useFlowRun,
  useFlowTaskRecord,
  useParentFlowRefresh,
} from '@/hooks/use-flow-run';
import { useLiveSessionTranscript } from '@/hooks/use-live-session-transcript';
import { useNow } from '@/hooks/use-now';
import { useWorkspaceCapabilities } from '@/hooks/use-workspace-capabilities';
import { connectionScope } from '@/lib/connection-scope';
import { sessionExternalAgentMeta } from '@/lib/external-agents';
import { formatDuration } from '@clio/view-kit/react/format';
import { queryKeys } from '@/lib/query-keys';
import { agentTaskToSubagent, classifyProcessFlow } from '@/lib/session-agent-tasks';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { ClioConversation } from './conversation';
import { FlowRunCard } from './flow-run-card';
import { flowLabel } from './flow-tool-presentation';
import { SubagentModel } from './subagent-model';
import { clioStatusLabel } from '@clio/view-kit/react/status';
import type { SubagentOpenTarget } from './subagent-card';
import { ChildSessionComposer } from './child-session-composer';
import { PresentationNavigation } from './presentation-navigation';
import { FrameBar, FrameCrumbs } from '@clio/view-kit/react/frame-bar';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { StateView } from '@clio/view-kit/react/state-view';
import { ph, t } from '@lingui/core/macro';

/** The child transcript's connection, as the lower-case word beside the crumbs. */
function streamWord(stream: Parameters<typeof clioStatusLabel>[0]): string {
  switch (stream) {
    case 'connecting':
      return t({ message: 'connecting', context: 'transcript connection state' });
    case 'reconnecting':
      return t({ message: 'reconnecting', context: 'transcript connection state' });
    case 'gapped':
      return t({ message: 'stream gap', context: 'transcript connection state' });
    case 'offline':
      return t({ message: 'offline', context: 'transcript connection state' });
    default:
      return clioStatusLabel(stream);
  }
}

export interface ClioSubagentCanvasViewProps {
  activeSessionId: string;
  workspaceId: string;
  subagent: SubagentRun;
  onOpenArtifact: (artifact: Artifact) => void;
  onOpenFile: (path: string) => void;
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
  onOpenConversation: (subagent: SubagentRun) => void;
}

/**
 * The bar above a child's transcript: parent conversation › child name, its
 * state and elapsed time with the agent and model, and Make central.
 */
function SubagentFrame({
  subagent,
  what,
  actions,
  children,
}: {
  subagent: SubagentRun;
  what?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const parentTitle = useLiveStore((state) => state.entities.sessions[subagent.session_id]?.title);
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <FrameBar
        actions={actions}
        label={t`Conversation actions`}
        what={what}
        where={
          <FrameCrumbs
            parts={
              parentTitle
                ? [{ label: parentTitle }, { label: subagent.title }]
                : [{ label: subagent.title }]
            }
          />
        }
      />
      {children}
    </div>
  );
}

const SETTLED_RUN_STATES: ReadonlySet<RunState> = new Set([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'stopped',
  'yielded',
]);

function isWaitingRunState(state: RunState | undefined): boolean {
  return state === 'waiting_permission' || state === 'waiting_user';
}

function resolveSubagentState(
  storeState: RunState,
  taskState: RunState | undefined,
  childSessionState: RunState | undefined,
  childRunning: boolean,
): RunState {
  if (taskState && SETTLED_RUN_STATES.has(taskState)) return taskState;
  if (SETTLED_RUN_STATES.has(storeState)) return storeState;
  if (taskState) return taskState;
  if (childRunning && !isWaitingRunState(childSessionState)) return 'running';
  if (childSessionState && SETTLED_RUN_STATES.has(childSessionState)) return childSessionState;
  return storeState;
}

/** "running 2m", "completed 14m": the child's state in words and how long it ran. */
function stateFact(
  subagent: SubagentRun,
  startedAt: string | undefined,
  endedAt: string | undefined,
  now: number,
): string {
  const word = subagent.state.replaceAll('_', ' ');
  const started = startedAt ? Date.parse(startedAt) : Number.NaN;
  const ended = endedAt ? Date.parse(endedAt) : Number.NaN;
  const span =
    subagent.state === 'running' && Number.isFinite(started)
      ? now - started
      : (subagent.duration_ms ??
        (SETTLED_RUN_STATES.has(subagent.state) &&
        Number.isFinite(started) &&
        Number.isFinite(ended) &&
        ended >= started
          ? ended - started
          : undefined));
  return span === undefined || span < 0 ? word : `${word} ${formatDuration(span, 'compact')}`;
}

function cachedProcessFlowClassification(
  queryClient: QueryClient,
  scope: string,
  ownerSessionId: string | undefined,
  handle: string | undefined,
  childSessionId: string | undefined,
): 'flow' | 'non-flow' | 'ambiguous' {
  if (!scope || !ownerSessionId || (!handle && !childSessionId)) return 'ambiguous';
  const queries = queryClient.getQueriesData<{ pages?: Array<{ items?: AsyncProcess[] }> }>({
    queryKey: queryKeys.sessionObservabilityDetail(scope, ownerSessionId, 'processes'),
  });
  let sawNonFlow = false;
  for (const [, data] of queries) {
    const pages = data?.pages;
    if (!pages) continue;
    for (const page of pages) {
      for (const item of page.items ?? []) {
        const matchesHandle =
          Boolean(handle) &&
          (item.handle === handle || item.handle_id === handle || item.id === handle);
        const matchesChild = Boolean(childSessionId) && item.child_session_id === childSessionId;
        if (!matchesHandle && !matchesChild) continue;
        const classification = classifyProcessFlow(item);
        if (classification === 'flow') return 'flow';
        if (classification === 'non-flow') sawNonFlow = true;
      }
    }
  }
  return sawNonFlow ? 'non-flow' : 'ambiguous';
}

function useCachedProcessFlowClassification(
  queryClient: QueryClient,
  scope: string,
  ownerSessionId: string | undefined,
  handle: string | undefined,
  childSessionId: string | undefined,
): 'flow' | 'non-flow' | 'ambiguous' {
  const prefix = useMemo(
    () =>
      scope && ownerSessionId
        ? queryKeys.sessionObservabilityDetail(scope, ownerSessionId, 'processes')
        : undefined,
    [ownerSessionId, scope],
  );
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!prefix) return () => {};
      const onStoreChange = notifyManager.batchCalls(notify);
      return queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'added' && event.type !== 'updated' && event.type !== 'removed') return;
        const key = event.query.queryKey;
        if (key.length < prefix.length) return;
        for (let index = 0; index < prefix.length; index += 1) {
          if (key[index] !== prefix[index]) return;
        }
        onStoreChange();
      });
    },
    [prefix, queryClient],
  );
  const getSnapshot = useCallback(
    () =>
      cachedProcessFlowClassification(queryClient, scope, ownerSessionId, handle, childSessionId),
    [childSessionId, handle, ownerSessionId, queryClient, scope],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function shouldProbeSubagentFlow(
  hasSessionAndHandle: boolean,
  subagentHasFlow: boolean | undefined,
  processFlowClass: 'flow' | 'non-flow' | 'ambiguous',
  isExternalAgent: boolean,
): boolean {
  if (!hasSessionAndHandle) return false;
  if (processFlowClass === 'flow') return true;
  if (processFlowClass === 'non-flow' || isExternalAgent) return false;
  if (subagentHasFlow === true) return true;
  if (subagentHasFlow === false) return false;
  return true;
}

export function ClioSubagentCanvasView({
  activeSessionId,
  workspaceId,
  subagent,
  onOpenArtifact,
  onOpenFile,
  onOpenSubagent,
  onOpenConversation,
}: ClioSubagentCanvasViewProps) {
  const navigation = useContext(PresentationNavigation);
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const liveSubagent = useLiveStore((state) =>
    subagent.id ? state.entities.subagents[subagent.id] : undefined,
  );
  const storeSubagent = useMemo(() => {
    if (!liveSubagent) return subagent;
    const hasFlow =
      liveSubagent.has_flow === true
        ? true
        : liveSubagent.has_flow === false
          ? false
          : subagent.has_flow;
    return {
      ...subagent,
      ...liveSubagent,
      ...(hasFlow !== undefined ? { has_flow: hasFlow } : {}),
    };
  }, [liveSubagent, subagent]);
  const storeParentForInitialChild = useLiveStore((state) =>
    storeSubagent.child_session_id
      ? state.entities.sessions[storeSubagent.child_session_id]?.parent_session_id
      : undefined,
  );
  const taskSessionId =
    storeSubagent.session_id ||
    storeParentForInitialChild ||
    (activeSessionId && activeSessionId !== storeSubagent.child_session_id ? activeSessionId : '');
  const canReadTask =
    Boolean(taskSessionId && storeSubagent.id) && !SETTLED_RUN_STATES.has(storeSubagent.state);
  const taskQuery = useFlowTaskRecord(taskSessionId, storeSubagent.id, canReadTask);
  const taskSubagent = useMemo(
    () => (taskQuery.data ? agentTaskToSubagent(taskQuery.data) : undefined),
    [taskQuery.data],
  );
  const taskSettled = Boolean(taskSubagent && SETTLED_RUN_STATES.has(taskSubagent.state));
  const childSessionId = taskSubagent?.child_session_id || storeSubagent.child_session_id;
  const displayedFlowSessionId = taskSubagent?.session_id || storeSubagent.session_id || undefined;
  const displayedFlowHandle = taskSubagent?.id || storeSubagent.id || undefined;
  const storeChildSession = useLiveStore((state) =>
    childSessionId ? state.entities.sessions[childSessionId] : undefined,
  );
  const storeParentSessionId = storeChildSession?.parent_session_id;
  const knownParent =
    storeParentSessionId ||
    (childSessionId
      ? knownParentSessionId(queryClient, settings.endpoint, childSessionId, false)
      : undefined);
  const parentSessionId =
    knownParent ||
    displayedFlowSessionId ||
    (activeSessionId && activeSessionId !== childSessionId ? activeSessionId : undefined);
  const processFlowClass = useCachedProcessFlowClassification(
    queryClient,
    scope,
    displayedFlowSessionId || parentSessionId,
    displayedFlowHandle,
    childSessionId,
  );
  const canProbeDisplayedFlow = shouldProbeSubagentFlow(
    Boolean(displayedFlowSessionId && displayedFlowHandle),
    storeSubagent.has_flow,
    processFlowClass,
    Boolean(sessionExternalAgentMeta(storeChildSession?.metadata)),
  );
  const parentFlow = useParentFlowRefresh(
    parentSessionId,
    undefined,
    childSessionId,
    displayedFlowHandle,
    {
      exactFlow:
        canProbeDisplayedFlow && displayedFlowSessionId && displayedFlowHandle
          ? { sessionId: displayedFlowSessionId, handle: displayedFlowHandle }
          : undefined,
      includeSelf: true,
    },
  );
  const {
    entities,
    messages,
    transcript,
    earlier,
    history,
    isReloading: isTranscriptReloading,
    reload,
  } = useLiveSessionTranscript(workspaceId, childSessionId, 'canvas', {
    onAuthoritativeRestore: parentFlow.refresh,
  });
  const handleReload = () => {
    reload({ refreshParent: false });
    parentFlow.refresh();
  };
  const isReloading = isTranscriptReloading || parentFlow.isRefreshing;
  // The child's live turn, as the main conversation knows its own: the running
  // activity stays open step by step and folds once the answer begins.
  const activeTurnId = childSessionId ? entities.active_turns[childSessionId] : undefined;
  const childSession = childSessionId ? entities.sessions[childSessionId] : undefined;
  const childRunning = childSession?.state === 'running' || Boolean(activeTurnId);
  const wasChildRunningRef = useRef(childRunning);
  const refetchTask = taskQuery.refetch;
  useEffect(() => {
    const wasRunning = wasChildRunningRef.current;
    wasChildRunningRef.current = childRunning;
    if (wasRunning && !childRunning && canReadTask && !taskSettled) {
      void refetchTask();
    }
  }, [canReadTask, childRunning, refetchTask, taskSettled]);
  const currentSubagent = useMemo<SubagentRun>(
    () => ({
      ...storeSubagent,
      ...(taskSubagent ?? {}),
      session_id: taskSubagent?.session_id || storeSubagent.session_id,
      ...(taskSubagent?.child_session_id || storeSubagent.child_session_id
        ? { child_session_id: taskSubagent?.child_session_id || storeSubagent.child_session_id }
        : {}),
      title: storeSubagent.title || taskSubagent?.title || subagent.title,
      ...(storeSubagent.duration_ms !== undefined ? { duration_ms: storeSubagent.duration_ms } : {}),
      ...(storeSubagent.model_choice ? { model_choice: storeSubagent.model_choice } : {}),
      state: resolveSubagentState(
        storeSubagent.state,
        taskSubagent?.state,
        childSession?.state,
        childRunning,
      ),
    }),
    [childRunning, childSession?.state, storeSubagent, subagent.title, taskSubagent],
  );
  const preparation = {
    sessionState:
      childSession?.state ??
      (currentSubagent.state === 'running' ? ('running' as const) : undefined),
    activeTurnId,
    activeTurnResponded: Boolean(
      activeTurnId && childSessionId && entities.responded_turns[childSessionId] === activeTurnId,
    ),
  };

  const now = useNow(currentSubagent.state === 'running');
  const workspaceCapabilities = useWorkspaceCapabilities();
  const modelState = useActiveModelOptions({
    ...workspaceCapabilities,
    messages,
    session: childSession,
  });
  const canProbeCurrentFlow = shouldProbeSubagentFlow(
    Boolean(currentSubagent.session_id && currentSubagent.id),
    currentSubagent.has_flow,
    processFlowClass,
    Boolean(sessionExternalAgentMeta((childSession ?? storeChildSession)?.metadata)),
  );
  const flowRun = useFlowRun(
    currentSubagent.session_id,
    currentSubagent.id,
    canProbeCurrentFlow,
  );
  const flowData = flowRun.data ?? undefined;

  if (!childSessionId) {
    return (
      <SubagentFrame subagent={currentSubagent}>
        <StateView
          className="min-h-0 flex-1"
          detail={t`The service did not provide a child-session destination.`}
          kind="unavailable"
          size="viewer"
          title={t`Child conversation unavailable`}
        />
      </SubagentFrame>
    );
  }

  return (
    <SubagentFrame
      actions={
        <>
          {flowData && navigation?.onOpenFlow ? (
            <IconButton
              icon={<WorkflowIcon />}
              label={t`Open flow view`}
              onClick={() => navigation.onOpenFlow?.(currentSubagent.id, currentSubagent.title)}
              size="sm"
            />
          ) : null}
          {childSessionId === activeSessionId ? (
            <span className="px-1 text-caption text-muted-foreground">{t`In the central column`}</span>
          ) : (
            <IconButton
              icon={<ArrowUpLeftIcon />}
              label={t`Make central`}
              onClick={() => onOpenConversation(currentSubagent)}
              size="sm"
            />
          )}
        </>
      }
      subagent={currentSubagent}
      what={
        <>
          <span className="tabular-nums" data-frame-position="">
            {stateFact(
              currentSubagent,
              taskQuery.data?.created_at || childSession?.created_at,
              taskQuery.data?.updated_at || childSession?.updated_at,
              now,
            )}
          </span>
          {currentSubagent.agent_id ? <span>{currentSubagent.agent_id}</span> : null}
          {currentSubagent.model_choice ? (
            <span className="flex min-w-0 [&_[data-slot=subagent-model]]:border-0 [&_[data-slot=subagent-model]]:p-0 [&_[data-slot=subagent-model]]:text-caption">
              <SubagentModel choice={currentSubagent.model_choice} />
            </span>
          ) : null}
          {entities.stream === 'live' ? null : (
            <span data-hint={t`Child transcript connection`}>{streamWord(entities.stream)}</span>
          )}
        </>
      }
    >
      {(() => {
        const gapError =
          history.status === 'partial' && history.reason === 'gap' ? history.error : undefined;
        const transcriptError = transcript.error?.message ?? gapError;
        const flowFailureMessage = parentFlow.failed
          ? parentFlow.error
          : flowRun.isError
            ? flowRun.error instanceof Error
              ? flowRun.error.message
              : String(flowRun.error)
            : undefined;
        const flowFailed = parentFlow.failed || flowRun.isError;
        const flowError = flowFailed
          ? flowFailureMessage
            ? t`Could not refresh flow details: ${ph({ error: flowFailureMessage })}`
            : t`Could not refresh flow details. Reload to try again.`
          : undefined;
        const showTranscriptError = Boolean(
          transcriptError && (messages.length > 0 || gapError),
        );
        if (!showTranscriptError && !flowError) return null;
        return (
          <Alert className="m-3 mb-0" variant="destructive">
            {showTranscriptError ? (
              <AlertTitle>{t`Child transcript unavailable`}</AlertTitle>
            ) : null}
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span className="grid min-w-0 gap-1">
                {showTranscriptError ? <span>{transcriptError}</span> : null}
                {flowError ? <span>{flowError}</span> : null}
              </span>
              <Button
                size="xs"
                variant="outline"
                disabled={isReloading}
                onClick={showTranscriptError ? handleReload : parentFlow.refresh}
              >
                {isReloading ? t`Reloading…` : t`Reload`}
              </Button>
            </AlertDescription>
          </Alert>
        );
      })()}
      {flowData ? (
        <div className="shrink-0 border-b px-3 py-2">
          <FlowRunCard
            flow={{
              flow: flowData.flow,
              label: flowLabel(flowData.flow),
              handle: currentSubagent.id,
            }}
            sessionId={currentSubagent.session_id}
          />
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <ClioConversation
          agentName={currentSubagent.title}
          sessionId={childSessionId}
          actionLifecycles={entities.a2ui_action_lifecycles}
          artifacts={entities.artifacts}
          authoritativeActiveSurfaces={transcript.data?.scope === 'active'}
          earlier={earlier}
          error={transcript.error?.message}
          loading={transcript.isPending}
          messages={messages}
          onOpenArtifact={onOpenArtifact}
          onOpenFile={onOpenFile}
          onOpenFileReference={navigation?.onOpenFileReference}
          onOpenSubagent={onOpenSubagent}
          onReload={handleReload}
          preparation={preparation}
          subagents={entities.subagents}
          surfaces={entities.surfaces}
          tasks={entities.tasks}
          tools={entities.tools}
          workspaceId={workspaceId}
        />
      </div>
      <div className="shrink-0 border-t border-border/60 bg-background px-3 py-2.5">
        <ChildSessionComposer
          effort={modelState.activeEffort}
          model={currentSubagent.model_choice?.ran.model_id ?? modelState.activeModel}
          modelOptions={modelState.modelOptions}
          parentSessionId={currentSubagent.session_id}
          provider={currentSubagent.model_choice?.ran.provider_id ?? modelState.activeProvider}
          sessionId={childSessionId}
          state={childSession?.state ?? (currentSubagent.state === 'running' ? 'running' : 'completed')}
          variant="welcome"
          workspaceId={workspaceId}
        />
      </div>
    </SubagentFrame>
  );
}
