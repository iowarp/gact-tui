import type {
  Artifact,
  AsyncProcess,
  ExecutionProvenanceResult,
  Message,
  PendingInteraction,
  Run,
  Session,
  SessionDiff,
  SubagentRun,
  Task,
  ToolInvocation,
  WorkspaceResource,
} from '@clio/core/v3';
import { createContext, useContext, useDeferredValue, useMemo, type ReactNode } from 'react';
import { useLiveStore } from '@/store/live-store';
import { mergeSessionSubagents } from '@/lib/session-agent-tasks';
import type { TaskPageControls } from './async-task-list';
import { sessionSources } from './observability-evidence-sources';
import { filterEligibleHistoryProcesses, isDirectRootProcess } from './task-history';
import { useSessionWork } from './use-session-work';
import { activityItems, type ActivityItem } from './workbench-activity-model';

/** The session records Activity reads, handed down once by the workspace. */
export interface WorkbenchActivitySource {
  sessionId: string;
  session?: Session;
  hasEarlierMessages?: boolean;
  tools: readonly ToolInvocation[];
  processes: readonly AsyncProcess[];
  subagents: readonly SubagentRun[];
  runs: readonly Run[];
  tasks: readonly Task[];
  interactions: readonly PendingInteraction[];
  diffs: readonly SessionDiff[];
  artifacts: readonly Artifact[];
  resources: readonly WorkspaceResource[];
  executionProvenance?: ExecutionProvenanceResult;
  /** Finished tasks load on request; their rows join the list once shown. */
  workPages?: TaskPageControls;
  onCancelTask?: (task: AsyncProcess) => Promise<void>;
  onControlTask?: (task: AsyncProcess, action: 'pause' | 'resume' | 'restart') => Promise<void>;
  onOpenFlow?: (handle: string, title: string) => void;
  onOpenRun?: (handle: string, label?: string, sessionId?: string) => void;
}

const ActivitySourceContext = createContext<WorkbenchActivitySource | undefined>(undefined);

export function WorkbenchActivityProvider({
  source,
  children,
}: {
  source: WorkbenchActivitySource;
  children: ReactNode;
}) {
  const {
    sessionId,
    session,
    hasEarlierMessages,
    tools,
    processes,
    subagents,
    runs,
    tasks,
    interactions,
    diffs,
    artifacts,
    resources,
    executionProvenance,
    workPages,
    onCancelTask,
    onControlTask,
    onOpenFlow,
    onOpenRun,
  } = source;
  // One value per change of an actual record list, not per parent render.
  const value = useMemo(
    () => ({
      sessionId,
      session,
      hasEarlierMessages,
      tools,
      processes,
      subagents,
      runs,
      tasks,
      interactions,
      diffs,
      artifacts,
      resources,
      executionProvenance,
      workPages,
      onCancelTask,
      onControlTask,
      onOpenFlow,
      onOpenRun,
    }),
    [
      sessionId,
      session,
      hasEarlierMessages,
      tools,
      processes,
      subagents,
      runs,
      tasks,
      interactions,
      diffs,
      artifacts,
      resources,
      executionProvenance,
      workPages,
      onCancelTask,
      onControlTask,
      onOpenFlow,
      onOpenRun,
    ],
  );
  return <ActivitySourceContext.Provider value={value}>{children}</ActivitySourceContext.Provider>;
}

const NONE: readonly never[] = [];
const NO_MESSAGES: Record<string, Message> = {};

// oxlint-disable-next-line react/only-export-components
export function useWorkbenchActivitySource(): WorkbenchActivitySource | undefined {
  return useContext(ActivitySourceContext);
}

/** Active-branch finished history rows eligible to join the parent's Activity Events list. */
// oxlint-disable-next-line react/only-export-components
export function useEligibleHistoryProcesses(
  source: WorkbenchActivitySource | undefined,
): readonly AsyncProcess[] {
  const sessionId = source?.sessionId ?? '';
  const hasHistory = Boolean(source?.workPages?.history?.items.length);
  const messageMap = useLiveStore((state) =>
    hasHistory ? state.entities.messages : NO_MESSAGES,
  ) as Record<string, Message>;
  const deferredMessages = useDeferredValue(messageMap);
  const messages = useMemo(
    () =>
      hasHistory
        ? Object.values(deferredMessages).filter((message) => message.session_id === sessionId)
        : NONE,
    [deferredMessages, hasHistory, sessionId],
  );
  return useMemo(() => {
    if (!source || !source.workPages?.history?.items.length) return NONE;
    return filterEligibleHistoryProcesses(source.workPages.history.items, {
      sessionId: source.sessionId,
      session: source.session,
      hasEarlierMessages: source.hasEarlierMessages,
      messages,
      tools: source.tools,
      runs: source.runs,
      subagents: source.subagents,
      executionProvenance: source.executionProvenance,
      liveProcesses: source.processes,
    });
  }, [messages, source]);
}

/**
 * The Activity rows, derived only while a list or detail tab that shows them
 * is mounted. `sources` adds the cited sources, which read the transcript.
 */
// oxlint-disable-next-line react/only-export-components
export function useActivityItems(
  source: WorkbenchActivitySource,
  { sources: withSources = true }: { sources?: boolean } = {},
): readonly ActivityItem[] {
  const { sessionId } = source;
  const work = useSessionWork(sessionId);
  const needsMessages = withSources || Boolean(source.workPages?.history?.items.length);
  // Citations live in messages, which change on every streamed word; read them
  // at low priority so typing and scrolling never wait on this list.
  const messageMap = useLiveStore((state) =>
    needsMessages ? state.entities.messages : NO_MESSAGES,
  ) as Record<string, Message>;
  const deferredMessages = useDeferredValue(messageMap);
  const messages = useMemo(
    () =>
      needsMessages
        ? Object.values(deferredMessages).filter((message) => message.session_id === sessionId)
        : NONE,
    [deferredMessages, needsMessages, sessionId],
  );
  const liveProcesses = useMemo(
    () => source.processes.filter((process) => !isDirectRootProcess(process, sessionId)),
    [sessionId, source.processes],
  );
  const visibleHistory = useMemo(() => {
    const history = source.workPages?.history;
    if (!history?.visible || !history.items.length) return NONE;
    return filterEligibleHistoryProcesses(history.items, {
      sessionId,
      session: source.session,
      hasEarlierMessages: source.hasEarlierMessages,
      messages,
      tools: source.tools,
      runs: source.runs,
      subagents: source.subagents,
      executionProvenance: source.executionProvenance,
      liveProcesses,
    });
  }, [liveProcesses, messages, sessionId, source]);
  const processes = useMemo(
    () => (visibleHistory.length ? [...liveProcesses, ...visibleHistory] : liveProcesses),
    [liveProcesses, visibleHistory],
  );
  const subagents = useMemo(
    () =>
      visibleHistory.length
        ? mergeSessionSubagents(source.subagents, visibleHistory)
        : source.subagents,
    [source.subagents, visibleHistory],
  );
  const sources = useMemo(
    () =>
      withSources
        ? sessionSources(
            messages,
            processes,
            source.resources,
            source.executionProvenance,
            source.artifacts,
          )
        : NONE,
    [messages, processes, source, withSources],
  );
  return useMemo(
    () =>
      activityItems({
        tools: source.tools,
        processes,
        subagents,
        runs: source.runs,
        tasks: source.tasks,
        interactions: source.interactions,
        diffs: source.diffs,
        artifacts: source.artifacts,
        sources,
        work: work.data,
      }),
    [processes, source, sources, subagents, work.data],
  );
}

/** Without a workspace source (a bare workbench), the child agents it has still list. */
// oxlint-disable-next-line react/only-export-components
export function fallbackActivityItems(subagents: readonly SubagentRun[]): readonly ActivityItem[] {
  return activityItems({
    tools: NONE,
    processes: NONE,
    subagents: subagents.filter((subagent) => subagent.child_session_id),
    runs: NONE,
    tasks: NONE,
    interactions: NONE,
    diffs: NONE,
    artifacts: NONE,
  });
}
