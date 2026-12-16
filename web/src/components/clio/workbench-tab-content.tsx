import { artifactDisplayName } from '@/lib/dashboard-presentation';
import type {
  Artifact as ArtifactEntity,
  SessionDiff,
  SubagentRun,
  WorkspaceFileEntry,
  WorkspaceResource,
} from '@clio/core/v3';
import { Suspense, lazy, type ReactNode, type ComponentProps } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import { workspaceFilePath } from '@/lib/workspace-file-path';
import { useLiveStore } from '@/store/live-store';
import type { SubagentOpenTarget } from './subagent-card';
import { DiffCanvasView } from './diff-canvas-view';
import { WorkbenchActivityDetail } from './workbench-activity-detail';
import { activityTab } from './workbench-activity-tab';
import { SessionWorkView } from './session-work';
import { WorkspaceResourceBrowser } from './workspace-resource-browser';
import { resourceDisplayName } from './host-folder';
import { ClioSubagentCanvasView } from './subagent-canvas-view';
import { AgentCompositionView } from './agent-composition-view';
import { WorkbenchFlowTab } from './workbench-flow-tab';
import { WorkbenchPlanTab } from './workbench-plan-tab';
import { WorkbenchRunTab } from './workbench-run-tab';
import { WorkbenchVariantTryTab } from './workbench-variant-try-tab';
import { deferredComponent } from '@/lib/deferred-chunk';
import { ArtifactBrowser, FileBrowser } from './workbench-resource-browser';
import { SessionTerminalPane } from './session-terminal-pane';
import { WorkspaceTerminalPanel } from './workspace-terminal-panel';
const CodeDiffInspector = lazy(() =>
  import('./code/code-diff-inspector').then((module) => ({ default: module.CodeDiffInspector })),
);
const BrowserSurface = lazy(() =>
  import('./browser-surface').then((module) => ({ default: module.BrowserSurface })),
);
const McpAppTabPanel = lazy(() =>
  import('./mcp-app-reopen').then((module) => ({ default: module.McpAppRestoringTab })),
);
const SearchResultsTab = lazy(() =>
  import('./search-results-tab').then((module) => ({ default: module.SearchResultsTab })),
);
const KnowledgeSourceView = lazy(() =>
  import('./knowledge-source-view').then((module) => ({ default: module.KnowledgeSourceView })),
);
const NdpBrowserTab = lazy(() =>
  import('./ndp-browser-tab').then((module) => ({ default: module.NdpBrowserTab })),
);
const PluginTabView = lazy(() =>
  import('./plugin-tab-view').then((module) => ({ default: module.PluginTabView })),
);
import {
  assertNever,
  codeWorkbenchId,
  fileName,
  loadResourceViewers,
  usesServerTerminal,
  type WorkbenchTab,
} from './workbench-shared';
import type { WorkbenchTabListView } from './workbench-strip';
import { StateView } from './primitives/state-view';
import { BrowserOpeningState } from './browser-opening-state';
import { t } from '@lingui/core/macro';

const ArtifactView = lazy(() =>
  loadResourceViewers().then((module) => ({ default: module.ArtifactView })),
);
const WorkspaceResourceCarousel = lazy(() =>
  import('./workspace-resource-view').then((module) => ({
    default: module.WorkspaceResourceCarousel,
  })),
);

// The study graph brings its graph layout libraries; most visits never open it.
const ScienceLogTab = deferredComponent(() =>
  import('./science-log-tab').then((module) => module.ScienceLogTab),
);

function CanvasLoading({ label }: { label: string }) {
  return <StateView kind="loading" size="panel" title={label} />;
}

export interface WorkbenchTabContentProps {
  tab: WorkbenchTab;
  workspaceId: string;
  sessionId: string;
  files: readonly WorkspaceFileEntry[];
  filesPending?: boolean;
  filesFetching?: boolean;
  filesError?: string;
  filesTruncated?: boolean;
  filesNextOffset?: number | null;
  onRefreshFiles?: () => void;
  artifacts: readonly ArtifactEntity[];
  artifactsPending?: boolean;
  artifactsError?: string;
  artifactsTruncated?: 'page_cap_reached' | 'cursor_cycle_detected';
  resources: readonly WorkspaceResource[];
  resourcesPending?: boolean;
  resourcesError?: string;
  diffs: readonly SessionDiff[];
  diffActionError?: string;
  diffActionPending?: boolean;
  sessionView: ReactNode;
  /** The Agent tab before the conversation exists (a new conversation's draft agent). */
  agentView?: ReactNode;
  maximized: boolean;
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
  onUndoDiff: (sessionId: string, workspaceId: string, changeId: string) => Promise<unknown>;
  onOpenTab: (tab: WorkbenchTab) => void;
  /** Show a folder of this workspace in the Files list. */
  onShowFolder: (directory: string) => void;
  onReplaceTab: (tabId: string, replacement: WorkbenchTab) => void;
  onSelectFilesPath: (tabId: string, path: string) => void;
  onSelectWorkspaceFilePath: (tabId: string, path: string) => void;
  /** A strip list opened as a tab (Files, Sources, Artifacts, Activity, Terminal, Browser pages). */
  renderList: (view: WorkbenchTabListView, newPage?: boolean) => ReactNode;
}

// Extracted from ClioWorkbench (which still owns tab state and callbacks) so
// that god-component stays under the file-size cap. Every case below is the
// same markup ClioWorkbench used to render inline; only the closures over
// component state (setTabs/openTab/replaceTab) became explicit props.
export function WorkbenchTabContent({
  tab,
  workspaceId,
  sessionId,
  files,
  filesPending,
  filesFetching,
  filesError,
  filesTruncated,
  filesNextOffset,
  onRefreshFiles,
  artifacts,
  artifactsPending,
  artifactsError,
  artifactsTruncated,
  resources,
  resourcesPending,
  resourcesError,
  diffs,
  diffActionError,
  diffActionPending,
  sessionView,
  agentView,
  maximized,
  onOpenSubagent,
  onUndoDiff,
  onOpenTab,
  onShowFolder,
  onReplaceTab,
  onSelectFilesPath,
  onSelectWorkspaceFilePath,
  renderList,
}: WorkbenchTabContentProps): ReactNode {
  switch (tab.kind) {
    case 'work':
      return sessionId ? <SessionWorkView key={sessionId} sessionId={sessionId} /> : sessionView;
    case 'knowledge':
      return (
        <Suspense fallback={<CanvasLoading label={t`Loading knowledge`} />}>
          <KnowledgeSourceView workspaceId={workspaceId} sourceId={tab.sourceId} />
        </Suspense>
      );
    case 'activity':
      return (
        <WorkbenchActivityDetail
          key={tab.id}
          onOpenSubagent={onOpenSubagent}
          onOpenTab={onOpenTab}
          tab={tab}
        />
      );
    case 'changes':
      return (
        <Suspense fallback={<CanvasLoading label={t`Loading changes`} />}>
          <CodeDiffInspector
            onOpenFile={(path) => {
              const scope = codeWorkbenchId(tab.sessionId ?? sessionId);
              onOpenTab({
                id: `workspace-file:${scope}:${path}`,
                kind: 'workspace-file',
                label: fileName(path),
                path,
                workspaceId: scope,
              });
            }}
            sessionId={tab.sessionId ?? sessionId}
          />
        </Suspense>
      );
    case 'science-log':
      return (
        <Suspense fallback={<CanvasLoading label={t`Loading science log`} />}>
          <ScienceLogTab
            key={sessionId}
            onOpenFolder={(path) =>
              onShowFolder(
                workspaceFilePath(
                  path,
                  useLiveStore.getState().entities.workspaces[workspaceId]?.path,
                ),
              )
            }
            onOpenSubagent={onOpenSubagent}
            sessionId={sessionId}
            workspaceId={workspaceId}
          />
        </Suspense>
      );
    case 'files':
      return (
        <FileBrowser
          key={`${tab.workspaceId ?? workspaceId}:${tab.directory ?? ''}`}
          directory={tab.directory}
          onClearDirectory={() => onReplaceTab(tab.id, { ...tab, directory: '', path: undefined })}
          sessionId={sessionId}
          files={files}
          filesError={filesError}
          filesFetching={filesFetching}
          filesPending={filesPending}
          filesTruncated={filesTruncated}
          filesNextOffset={filesNextOffset}
          onRefresh={onRefreshFiles}
          onSelectedPathChange={(path) => onSelectFilesPath(tab.id, path)}
          selectedPath={tab.path}
          workspaceId={tab.workspaceId ?? workspaceId}
        />
      );
    case 'artifacts':
      return (
        <ArtifactBrowser
          artifacts={artifacts}
          artifactsError={artifactsError}
          artifactsPending={artifactsPending}
          artifactsTruncated={artifactsTruncated}
          defaultSplit={maximized}
          files={files}
          sessionId={sessionId}
          onReplaceArtifact={(artifact) =>
            onReplaceTab(tab.id, {
              id: `artifact:${artifact.id}`,
              kind: 'artifact',
              label: artifactDisplayName(artifact),
              artifact,
              workspaceId: artifact.workspace_id ?? workspaceId,
            })
          }
          workspaceId={workspaceId}
        />
      );
    case 'resources':
      return (
        <WorkspaceResourceBrowser
          defaultSplit={maximized}
          error={resourcesError}
          onOpenResource={(resource) =>
            onOpenTab({
              id: `resource:${resource.id}`,
              kind: 'resource',
              label: resourceDisplayName(resource),
              relatedResources: resources ?? [resource],
              resource,
              workspaceId: resource.workspace_id || workspaceId,
            })
          }
          pending={resourcesPending}
          resources={resources}
          workspaceId={workspaceId}
        />
      );
    case 'agent':
      return sessionId ? (
        <AgentCompositionView key={sessionId} sessionId={sessionId} workspaceId={workspaceId} />
      ) : agentView ? (
        agentView
      ) : (
        <p className="p-6 text-sm text-muted-foreground">
          {t`The conversation's agent appears after you send your first message.`}
        </p>
      );
    case 'workspace-file':
      return (
        <ScopedWorkspaceFileBrowser
          mode="preview"
          sourceWorkspaceId={workspaceId}
          sessionId={sessionId}
          files={files}
          filesError={filesError}
          filesFetching={filesFetching}
          filesPending={filesPending}
          filesTruncated={filesTruncated}
          filesNextOffset={filesNextOffset}
          onRefresh={onRefreshFiles}
          onSelectedPathChange={(path) => onSelectWorkspaceFilePath(tab.id, path)}
          selectedPath={tab.path}
          searchLocation={tab.line || tab.find ? { line: tab.line, find: tab.find } : undefined}
          locator={tab.locator}
          page={tab.page}
          workspaceId={tab.workspaceId}
        />
      );
    case 'diff':
      return (
        <DiffCanvasView
          diff={
            tab.sessionId === sessionId
              ? (diffs.find((candidate) => candidate.id === tab.diff.id) ?? tab.diff)
              : tab.diff
          }
          error={diffActionError}
          onOpenFile={(path) =>
            onOpenTab({
              id: `workspace-file:${tab.workspaceId}:${path}`,
              kind: 'workspace-file',
              label: fileName(path),
              path,
              workspaceId: tab.workspaceId,
            })
          }
          onUndo={(changeId) => onUndoDiff(tab.sessionId, tab.workspaceId, changeId)}
          pending={diffActionPending}
          workspaceId={tab.workspaceId}
        />
      );
    case 'artifact':
      return (
        <Suspense fallback={<CanvasLoading label={t`Loading artifact`} />}>
          <ArtifactView
            artifact={tab.artifact}
            sessionId={sessionId}
            onOpenWorkspaceFile={(path) =>
              onOpenTab({
                id: `workspace-file:${tab.workspaceId}:${path}`,
                kind: 'workspace-file',
                label: fileName(path),
                path,
                workspaceId: tab.workspaceId,
              })
            }
            files={tab.workspaceId === workspaceId ? files : []}
            onOpenArtifact={(artifact) =>
              onOpenTab({
                id: `artifact:${artifact.id}`,
                kind: 'artifact',
                label: artifactDisplayName(artifact),
                artifact,
                workspaceId: artifact.workspace_id ?? tab.workspaceId,
              })
            }
            workspaceId={tab.workspaceId}
            onOpenActivity={(activity) =>
              onOpenTab(
                activityTab(
                  { id: `tool:${activity.callId}`, kind: 'tool', name: activity.tool },
                  activity.sessionId ?? sessionId,
                  tab.workspaceId,
                ),
              )
            }
          />
        </Suspense>
      );
    case 'resource':
      return (
        <Suspense fallback={<CanvasLoading label={t`Loading resource`} />}>
          <WorkspaceResourceCarousel
            resource={tab.resource}
            resources={tab.relatedResources}
            workspaceId={tab.workspaceId}
          />
        </Suspense>
      );
    case 'subagent':
      return (
        <ClioSubagentCanvasView
          activeSessionId={sessionId}
          onOpenArtifact={(artifact) =>
            onOpenTab({
              id: `artifact:${artifact.id}`,
              kind: 'artifact',
              label: artifactDisplayName(artifact),
              artifact,
              workspaceId: artifact.workspace_id ?? tab.workspaceId,
            })
          }
          onOpenConversation={(subagent) => onOpenSubagent(subagent, 'conversation')}
          onOpenFile={(path) =>
            onOpenTab({
              id: `workspace-file:${path}`,
              kind: 'workspace-file',
              label: fileName(path),
              path,
              workspaceId: tab.workspaceId,
            })
          }
          onOpenSubagent={(subagent, target) => {
            if (target === 'conversation') onOpenSubagent(subagent, target);
            else
              onOpenTab({
                id: `subagent:${subagent.child_session_id ?? subagent.id}`,
                kind: 'subagent',
                label: subagent.title,
                subagent,
                workspaceId: tab.workspaceId,
              });
          }}
          subagent={tab.subagent}
          workspaceId={tab.workspaceId}
        />
      );
    case 'flow':
      return <WorkbenchFlowTab onOpenSubagent={onOpenSubagent} tab={tab} />;
    case 'plan':
      return (
        <WorkbenchPlanTab
          onOpenFile={(path) =>
            onOpenTab({
              id: `workspace-file:${tab.workspaceId}:${path}`,
              kind: 'workspace-file',
              label: fileName(path),
              path,
              workspaceId: tab.workspaceId,
            })
          }
          tab={tab}
        />
      );
    case 'run':
      return <WorkbenchRunTab onOpenSubagent={onOpenSubagent} tab={tab} />;
    case 'terminal':
      return usesServerTerminal(tab.sessionId) ? (
        <SessionTerminalPane className="h-full" sessionId={tab.sessionId} />
      ) : (
        <WorkspaceTerminalPanel cwd={tab.cwd} sessionId={tab.sessionId} tabId={tab.id} />
      );
    case 'browser':
      return (
        <Suspense fallback={<CanvasLoading label={t`Opening the page`} />}>
          <BrowserSurface
            key={tab.pageId}
            label={tab.label}
            pageId={tab.pageId}
            sessionId={tab.sessionId}
          />
        </Suspense>
      );
    case 'browser-opening':
      return (
        <div className="grid h-full min-h-0 place-items-center overflow-auto p-6">
          <BrowserOpeningState opening={tab.opening} />
        </div>
      );
    case 'ndp':
      return (
        <Suspense fallback={<CanvasLoading label={t`Loading the catalog`} />}>
          <NdpBrowserTab label={tab.label} workspaceId={tab.workspaceId} />
        </Suspense>
      );
    case 'list':
      return renderList(tab.view, tab.newPage);
    case 'search':
      return (
        <Suspense fallback={<CanvasLoading label={t`Searching`} />}>
          <SearchResultsTab
            onOpenTab={onOpenTab}
            onReplaceTab={onReplaceTab}
            sessionId={sessionId}
            tab={tab}
            workspaceId={workspaceId}
          />
        </Suspense>
      );
    case 'variant-try':
      return <WorkbenchVariantTryTab tab={tab} />;
    case 'mcp-app':
      return (
        <Suspense fallback={<CanvasLoading label={t`Opening the view`} />}>
          <McpAppTabPanel onReplaceTab={onReplaceTab} target={tab} />
        </Suspense>
      );
    case 'plugin':
      return (
        <Suspense fallback={<CanvasLoading label={t`Opening the tab`} />}>
          <PluginTabView key={tab.id} tab={tab} />
        </Suspense>
      );
    default:
      return assertNever(tab);
  }
}

/** A cross-workspace citation must bring its own tree as well as its own file bytes. */
function ScopedWorkspaceFileBrowser({
  sourceWorkspaceId,
  ...props
}: ComponentProps<typeof FileBrowser> & { sourceWorkspaceId: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const foreign = sourceWorkspaceId !== props.workspaceId;
  const workspaceRoot = useLiveStore((state) => state.entities.workspaces[props.workspaceId]?.path);
  const listing = useQuery({
    queryKey: [
      'workspace-files',
      settings.endpoint,
      props.workspaceId,
      connectionScope(settings),
      'search-tab',
    ],
    queryFn: ({ signal }) => repository.workspaceFiles(props.workspaceId, signal),
    enabled: foreign,
  });
  return (
    <FileBrowser
      {...props}
      selectedPath={
        props.selectedPath === undefined
          ? undefined
          : workspaceFilePath(props.selectedPath, workspaceRoot)
      }
      {...(foreign
        ? {
            files: listing.data?.entries ?? [],
            filesPending: listing.isPending,
            filesFetching: listing.isFetching,
            filesError: listing.error?.message,
            filesTruncated: listing.data?.truncated,
            filesNextOffset: undefined,
            onRefresh: () => {
              void listing.refetch();
            },
          }
        : {})}
    />
  );
}
