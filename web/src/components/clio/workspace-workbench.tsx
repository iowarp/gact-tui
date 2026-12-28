import type { WorkspaceSourceFolder } from '@clio/core/v3';
import { useMemo } from 'react';
import type { useObservabilityNavigation } from '@/hooks/use-observability-navigation';
import type { useSessionDiffActions } from '@/hooks/use-session-diff-actions';
import type { useWorkbenchNavigation } from '@/hooks/use-workbench-navigation';
import type { useWorkspaceData } from '@/hooks/use-workspace-data';
import type { useWorkspaceTerminalActions } from '@/hooks/use-workspace-terminal-actions';
import { useSubagentControl } from '@/hooks/use-subagent-control';
import { useTaskCancellation } from '@/hooks/use-task-cancellation';
import { isDocumentPreview } from '@/lib/artifact-presentation';
import { useQueryFetching } from '@/lib/query-notify';
import { ClioWorkbench } from './workbench';
import {
  WorkbenchActivityProvider,
  type WorkbenchActivitySource,
} from './workbench-activity-source';
import {
  type ObservabilityData,
  type ObservabilityNavigation,
  WorkspaceObservabilityView,
} from './workspace-observability';

type WorkspaceData = ReturnType<typeof useWorkspaceData>;

const NO_DIFFS: readonly never[] = [];
const NO_RESOURCES: readonly never[] = [];
/** The Activity tab leads with the causal timeline, then conversation relationships and context. */
const TIMELINE_VIEWS = ['activity', 'relationships', 'context'] as const;

/**
 * The side workbench: files, resources, artifacts, diffs and subagents; the
 * session's records feed its Activity list, and the causal timeline and context
 * views its Activity tab.
 */
export function WorkspaceWorkbench({
  data,
  navigation,
  sessionId,
  workspaceId,
  fileWorkspaceId,
  codeChangesEnabled,
  codeChangesCount,
  endpoint,
  inStudy,
  diffActions,
  terminalActions,
  terminalUnavailableDetail,
  requestedView,
  contextTargetId,
  onContextTargetChange,
  onFilesViewActiveChange,
  workspaceFolders,
}: {
  data: ObservabilityData &
    Pick<WorkspaceData, 'sessionArtifacts' | 'workspaceFiles' | 'workspaceFilesKey'>;
  navigation: ObservabilityNavigation & Pick<ReturnType<typeof useWorkbenchNavigation>, 'requests'>;
  sessionId: string;
  workspaceId: string;
  /** Optional isolated file workspace scope (e.g. `session:<sid>` for Code worktrees). */
  fileWorkspaceId?: string;
  /** Enable the Code worktree Changes tab and strip item. */
  codeChangesEnabled?: boolean;
  /** Badge count of changed files shown on the Changes strip icon. */
  codeChangesCount?: number;
  /** The connected service; a new one starts a fresh workbench. */
  endpoint: string;
  inStudy: boolean | undefined;
  /** Folders the session may write besides the workspace (Evidence lists them). */
  workspaceFolders?: readonly WorkspaceSourceFolder[];
  diffActions: ReturnType<typeof useSessionDiffActions>;
  terminalActions: ReturnType<typeof useWorkspaceTerminalActions>;
  /** Optional Desktop-only explanation when new terminal launches are blocked. */
  terminalUnavailableDetail?: string;
  requestedView: ReturnType<typeof useObservabilityNavigation>['requestedView'];
  contextTargetId: string;
  onContextTargetChange: (targetId: string) => void;
  onFilesViewActiveChange: (active: boolean) => void;
}) {
  const { sessionArtifacts, workspaceFiles, workspaceResources } = data;
  const filesFetching = useQueryFetching(data.workspaceFilesKey);
  const onCancelTask = useTaskCancellation(sessionId);
  const onControlTask = useSubagentControl(sessionId);
  const diffs = data.sessionObservability.diffs.data;
  const activity = useMemo(
    (): WorkbenchActivitySource => ({
      sessionId,
      tools: data.tools,
      processes: data.processes,
      subagents: data.subagents,
      runs: data.runs,
      tasks: data.tasks,
      interactions: data.interactions,
      diffs: diffs ?? NO_DIFFS,
      // Activity keeps every retained record the old Evidence view listed.
      artifacts: data.artifactEvidence,
      resources: workspaceResources.data ?? NO_RESOURCES,
      executionProvenance: data.executionProvenance.execution.data,
      workPages: data.workPages,
      onCancelTask,
      onControlTask,
      onOpenFlow: navigation.openFlow,
      onOpenRun: navigation.openRun,
    }),
    [
      sessionId,
      data.tools,
      data.processes,
      data.subagents,
      data.runs,
      data.tasks,
      data.interactions,
      diffs,
      data.artifactEvidence,
      workspaceResources.data,
      data.executionProvenance.execution.data,
      data.workPages,
      onCancelTask,
      onControlTask,
      navigation.openFlow,
      navigation.openRun,
    ],
  );
  // The Artifacts list keeps every retained version and review file; previews stay in lineage.
  const artifacts = useMemo(
    () => data.artifactEvidence.filter((artifact) => !isDocumentPreview(artifact)),
    [data.artifactEvidence],
  );
  return (
    <WorkbenchActivityProvider source={activity}>
      <ClioWorkbench
        artifacts={artifacts}
        artifactsError={sessionArtifacts.error?.message}
        artifactsPending={sessionArtifacts.isPending}
        artifactsTruncated={sessionArtifacts.data?.truncated}
        diffActionError={diffActions.undoError?.message}
        diffActionPending={diffActions.undoPending}
        diffs={data.sessionObservability.diffs.data ?? []}
        files={workspaceFiles.data?.entries ?? []}
        filesError={workspaceFiles.error?.message}
        filesFetching={filesFetching}
        filesPending={workspaceFiles.isPending}
        filesTruncated={workspaceFiles.data?.truncated ?? false}
        filesNextOffset={workspaceFiles.data?.next_offset}
        onFilesViewActiveChange={onFilesViewActiveChange}
        onRefreshFiles={() => void workspaceFiles.refetch()}
        resources={workspaceResources.data ?? []}
        resourcesError={workspaceResources.error?.message}
        resourcesPending={workspaceResources.isPending}
        onOpenTerminal={terminalActions.onOpenTerminal}
        terminalUnavailableDetail={terminalUnavailableDetail}
        onOpenSubagent={navigation.openSubagent}
        subagents={data.subagents}
        finishedWorkHidden={Boolean(data.workPages?.hasMore || data.workPages?.history)}
        inStudy={inStudy}
        onUndoDiff={(targetSessionId, targetWorkspaceId, changeId) =>
          diffActions.undo.mutateAsync({
            sessionId: targetSessionId,
            workspaceId: targetWorkspaceId,
            changeId,
          })
        }
        key={`${endpoint}:${fileWorkspaceId ?? workspaceId}`}
        codeChangesCount={codeChangesCount}
        codeChangesEnabled={codeChangesEnabled}
        requests={navigation.requests}
        sessionId={sessionId}
        sessionView={
          <WorkspaceObservabilityView
            data={data}
            navigation={navigation}
            sessionId={sessionId}
            requestedView={requestedView}
            contextTargetId={contextTargetId}
            onContextTargetChange={onContextTargetChange}
            workspaceFolders={workspaceFolders}
            views={TIMELINE_VIEWS}
          />
        }
        workspaceId={fileWorkspaceId ?? workspaceId}
      />
    </WorkbenchActivityProvider>
  );
}
