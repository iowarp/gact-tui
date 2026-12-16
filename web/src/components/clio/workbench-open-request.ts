import type {
  Artifact as ArtifactEntity,
  SessionDiff,
  SubagentRun,
  WorkspaceResource,
} from '@clio/core/v3';
import type { CommandMenuScope } from '@/lib/command-menu-scopes';
import { artifactDisplayName } from '@/lib/dashboard-presentation';
import type { OpeningBrowserPageDetail } from '@/lib/html-in-browser';
import { planTabId } from '@/lib/plan-tab';
import { workspaceFilePath } from '@/lib/workspace-file-path';
import { useLiveStore } from '@/store/live-store';
import { resourceDisplayName } from './host-folder';
import type { ObservabilityView } from './observability-view-storage';
import { activityTab } from './workbench-activity-tab';
import { fileName, mcpAppTab, type McpAppTabTarget, type WorkbenchTab } from './workbench-shared';
import { ph, t } from '@lingui/core/macro';

export type CanvasResourceKind =
  | 'session'
  | 'work'
  | 'files'
  | 'resources'
  | 'artifacts'
  | 'agent'
  | 'science-log';

export type ClioWorkbenchOpenRequest =
  | { kind: 'knowledge'; sourceId: string; label: string }
  | {
      kind: 'workspace-file';
      path: string;
      workspaceId?: string;
      line?: number;
      find?: string;
      locator?: string;
      page?: number;
    }
  | { kind: 'workspace-folder'; path: string; workspaceId?: string }
  | { kind: 'diff'; diff: SessionDiff }
  | { kind: 'artifact'; artifact: ArtifactEntity }
  | {
      kind: 'resource';
      resource: WorkspaceResource;
      relatedResources?: readonly WorkspaceResource[];
    }
  | { kind: 'subagent'; subagent: SubagentRun }
  /** A flow run (a workflow, a council, ...) recorded under the task `handle`. */
  | { kind: 'flow'; handle: string; label?: string }
  /** A conversation's plan document and todos, read only. */
  | { kind: 'plan'; sessionId?: string }
  /** A run's record (log, questions, job, conversation), by its task `handle`. */
  | { kind: 'run'; handle: string; label?: string; sessionId?: string }
  /** The Runs tab: every task the system ran; `run` shows that one's record in it. */
  | { kind: 'runs'; run?: string; sessionId?: string }
  /** The Automations tab: this conversation's schedules first, then all conversations. */
  | { kind: 'automations'; scheduleId?: string }
  | {
      kind: 'resources';
      section?: Exclude<CanvasResourceKind, 'session'>;
      /** Optional reply-scoped artifact IDs when opening the Artifacts list from "+N more". */
      artifactIds?: readonly string[];
    }
  /** `view` names the timeline tab's view; without one, Activity shows its list. */
  | { kind: 'session'; view?: ObservabilityView }
  /** The Science log tab, as `openView` opens a study view in it. */
  | { kind: 'science-log' }
  /** `codeSessionId` opens a linked Code thread's terminal instead of this conversation's. */
  | { kind: 'terminal'; cwd: string; codeSessionId?: string }
  /** A linked Code thread's Changes, opened beside the conversation that handed it off. */
  | { kind: 'changes'; codeSessionId: string }
  /** One page of the shared browser, labelled by its session (a subagent's by its task). */
  | {
      kind: 'browser';
      pageId: string;
      sessionId?: string;
      label?: string;
      /** Opened from a New page tab's address: that tab becomes the page. */
      fromNewPage?: boolean;
    }
  /** A link or file on its way to the shared browser; its page replaces this tab. */
  | { kind: 'browser-opening'; opening: OpeningBrowserPageDetail }
  /** One tool call's Activity detail, in the session that made it. */
  | { kind: 'tool-call'; callId: string; sessionId?: string; label: string }
  /** Ctrl K's results for a query, as a tab (Ctrl Enter on mixed results). */
  | { kind: 'search'; query: string; scope?: CommandMenuScope }
  /** An MCP App's view in a tab (its fullscreen display mode). */
  | { kind: 'mcp-app'; app: McpAppTabTarget }
  /** A variant run's tries as tabs, `tryIndex` in front. */
  | {
      kind: 'variant-try';
      variantsId: string;
      tryIndex: number;
      tries: readonly { tryIndex: number; label: string }[];
      sessionId?: string;
    };

/** The requests whose tab depends only on the request and the conversation. */
export type TabOpenRequest = Exclude<
  ClioWorkbenchOpenRequest,
  { kind: 'subagent' | 'resources' | 'session' | 'science-log' | 'runs' | 'automations' }
>;

/** The tab an open request makes, for the current conversation and workspace. */
export function tabForOpenRequest(
  request: TabOpenRequest,
  sessionId: string,
  workspaceId: string,
  requestedWorkspaceId: string = workspaceId,
): WorkbenchTab {
  switch (request.kind) {
    case 'workspace-folder': {
      const target = request.workspaceId ?? requestedWorkspaceId;
      return {
        id: target === workspaceId ? 'files' : `files:${target}`,
        kind: 'files',
        label: t`Files`,
        workspaceId: target,
        directory: request.path === '.' ? '' : request.path,
      };
    }
    case 'knowledge':
      return {
        id: `knowledge:${request.sourceId}`,
        kind: 'knowledge',
        sourceId: request.sourceId,
        label: request.label,
        workspaceId,
      };
    case 'workspace-file': {
      const target = request.workspaceId ?? requestedWorkspaceId;
      const root = useLiveStore.getState().entities.workspaces[target]?.path;
      const path = workspaceFilePath(request.path, root);
      return {
        id: `workspace-file:${target === workspaceId ? '' : `${target}:`}${path}`,
        kind: 'workspace-file',
        label: fileName(path),
        path,
        workspaceId: target,
        line: request.line,
        find: request.find,
        locator: request.locator,
        page: request.page,
      };
    }
    case 'diff':
      return {
        id: `diff:${sessionId}:${request.diff.path}`,
        kind: 'diff',
        label: fileName(request.diff.path),
        diff: request.diff,
        sessionId,
        workspaceId,
      };
    case 'artifact':
      return {
        id: `artifact:${request.artifact.id}`,
        kind: 'artifact',
        label: artifactDisplayName(request.artifact),
        artifact: request.artifact,
        workspaceId: request.artifact.workspace_id ?? workspaceId,
      };
    case 'resource':
      return {
        id: `resource:${request.resource.id}`,
        kind: 'resource',
        label: resourceDisplayName(request.resource),
        relatedResources: request.relatedResources ?? [request.resource],
        resource: request.resource,
        workspaceId: request.resource.workspace_id || workspaceId,
      };
    case 'flow':
      return {
        id: `flow:${request.handle}`,
        kind: 'flow',
        label: request.label ?? t`Flow run`,
        handle: request.handle,
        sessionId,
        workspaceId,
      };
    case 'plan': {
      const owner = request.sessionId ?? sessionId;
      return {
        id: planTabId(owner),
        kind: 'plan',
        label: t`Plan`,
        sessionId: owner,
        workspaceId,
      };
    }
    case 'run':
      return {
        id: `run:${request.handle}`,
        kind: 'run',
        label: request.label ?? t`Run`,
        handle: request.handle,
        sessionId: request.sessionId ?? sessionId,
        workspaceId,
      };
    case 'terminal':
      return request.codeSessionId
        ? {
            id: `terminal:${request.codeSessionId}`,
            kind: 'terminal',
            label: t`Code terminal`,
            cwd: request.cwd,
            sessionId: request.codeSessionId,
            workspaceId,
          }
        : {
            id: `terminal:${sessionId}`,
            kind: 'terminal',
            label: t`Terminal`,
            cwd: request.cwd,
            sessionId,
            workspaceId,
          };
    case 'changes':
      return {
        id: `changes:${request.codeSessionId}`,
        kind: 'changes',
        label: t`Code changes`,
        sessionId: request.codeSessionId,
      };
    case 'browser':
      return {
        id: `browser:${request.pageId}`,
        kind: 'browser',
        label: request.label || t`Browser`,
        pageId: request.pageId,
        sessionId: request.sessionId ?? sessionId,
        workspaceId,
      };
    case 'browser-opening':
      return {
        id: browserOpeningTabId(request.opening.sessionId),
        kind: 'browser-opening',
        label: browserOpeningLabel(request.opening),
        opening: request.opening,
        sessionId: request.opening.sessionId,
        workspaceId,
      };
    case 'search':
      return {
        id: `search:${request.query}`,
        kind: 'search',
        label: request.query,
        query: request.query,
        scope: request.scope,
      };
    case 'tool-call':
      return activityTab(
        { id: `tool:${request.callId}`, kind: 'tool', name: request.label },
        request.sessionId ?? sessionId,
        workspaceId,
      );
    case 'variant-try':
      return variantTryTab(request, request.tryIndex, sessionId, workspaceId);
    case 'mcp-app':
      return mcpAppTab(request.app);
  }
}

/** One try's tab of a `variant-try` request. */
export function variantTryTab(
  request: Extract<ClioWorkbenchOpenRequest, { kind: 'variant-try' }>,
  tryIndex: number,
  sessionId: string,
  workspaceId: string,
): WorkbenchTab {
  return {
    id: `variant-try:${request.variantsId}:${tryIndex}`,
    kind: 'variant-try',
    label:
      request.tries.find((item) => item.tryIndex === tryIndex)?.label ??
      t`Try ${ph({ number: tryIndex + 1 })}`,
    variantsId: request.variantsId,
    tryIndex,
    sessionId: request.sessionId ?? sessionId,
    workspaceId,
  };
}

/** One opening tab per conversation: a newer open takes its place. */
export function browserOpeningTabId(sessionId: string): string {
  return `browser-opening:${sessionId}`;
}

/** A link's host, or the opening file's name. */
function browserOpeningLabel(opening: OpeningBrowserPageDetail): string {
  if (opening.file) return opening.file.label;
  try {
    return new URL(opening.url).host || opening.url;
  } catch {
    return opening.url;
  }
}
