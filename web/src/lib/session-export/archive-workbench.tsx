import {
  a2uiSurfaceSchema,
  type Artifact,
  type SessionReviewSnapshot,
  type SubagentRun,
  type Task,
  type ToolInvocation,
  type UnsavedView,
  type WorkspaceFileEntry,
  type WorkspaceResource,
} from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ActivityIcon,
  BotIcon,
  BoxIcon,
  ClipboardListIcon,
  FolderIcon,
  HistoryIcon,
  LayoutGridIcon,
  Maximize2Icon,
  Minimize2Icon,
  PanelRightCloseIcon,
  PaperclipIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import {
  Suspense,
  createElement,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ClioA2UISurface } from '@/components/clio/a2ui-surface';
import { AgentCompositionView } from '@/components/clio/agent-composition-view';
import { DiffCanvasView } from '@/components/clio/diff-canvas-view';
import { FrameBar, FrameCrumbs, FrameTab } from '@clio/view-kit/react/frame-bar';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { StateView } from '@clio/view-kit/react/state-view';
import { ArtifactView, TextResourceView } from '@/components/clio/resource-viewers';
import type { RunsSelection } from '@/components/clio/runs-explorer';
import { ClioSubagentCanvasView } from '@/components/clio/subagent-canvas-view';
import { WorkbenchActivityDetail } from '@/components/clio/workbench-activity-detail';
import {
  WorkbenchActivityProvider,
  type WorkbenchActivitySource,
} from '@/components/clio/workbench-activity-source';
import {
  WorkbenchListColumn,
  type WorkbenchActivityView,
} from '@/components/clio/workbench-list-column';
import type { ClioConversationProps } from '@/components/clio/conversation-types';
import { PresentationNavigation } from '@/components/clio/presentation-navigation';
import { WorkbenchOpen } from '@/components/clio/plugin-view/requests/open';
import { viewIcon } from '@/components/clio/plugin-view/view-icons';
import type { ClioWorkbenchOpenRequest } from '@/components/clio/workbench-open-request';
import { WorkbenchPlanTab } from '@/components/clio/workbench-plan-tab';
import type { WorkbenchTab } from '@/components/clio/workbench-shared';
import { WorkbenchStrip, type WorkbenchStripItem } from '@/components/clio/workbench-strip';
import { useRepository } from '@/hooks/use-repository';
import { A2uiReferenceSessionProvider } from '@clio/view-kit/a2ui/reference-session';
import { usePluginTabPlace } from '@/lib/a2ui/plugin-tab-place';
import { artifactDisplayName } from '@/lib/dashboard-presentation';
import { vocab } from '@/lib/brand-vocabulary';
import { sessionArtifactEntities } from '@/lib/session-artifacts';
import { cn } from '@clio/view-kit/react/cn';
import { t, ph } from '@lingui/core/macro';
import type { ArchiveTranscriptView } from './archive-conversation';
import { ArchiveDashboard } from './archive-dashboards';
import { useArchiveDashboards } from './archive-dashboards-query';
import { ArchiveEvidence } from './archive-evidence';
import { ArchiveFileList } from './archive-file-list';
import { archiveOmissions, findOmission } from './archive-omission-model';
import { ArchiveOmissionNotice } from './archive-omissions';
import { archiveFileHref, type ArchiveFileInventory } from './archive-file-reference';
import { SavedPluginView, UnsavedPluginView } from './archive-plugin-view';
import type { ArchiveRelationship, ArchiveTarget } from './archive-orchestration-model';
import {
  resolveArchiveSessionSurfaces,
  type ArchivePieceStore,
  type ArchiveSavedView,
  type ArchiveSessionPieceEntry,
} from './archive-pieces';
import type { RecordedPart, RecordedTool, SavedToolOutput } from './archive-timeline';
import { savedViewOf } from './saved-view-lookup';

const SessionWorkView = lazy(() =>
  import('@/components/clio/session-work').then((module) => ({
    default: module.SessionWorkView,
  })),
);

export interface ArchiveTranscriptRow {
  session: {
    id: string;
    title: string;
    created_at?: string;
    workspace_id?: string;
    metadata?: Record<string, unknown>;
  };
  messages: { id: string; role: string; created_at?: string; parts: RecordedPart[] }[];
  tool_records: RecordedTool[];
  loaded_skills: { event_id: string; skill_id?: string; file?: string; content?: string }[];
  recording: unknown;
  relationship?: ArchiveRelationship;
}

export interface ArchiveManifest extends ArchiveFileInventory {
  mode: string;
  omissions: unknown[];
  files: { archive_path: string; bytes: number; source_path?: string }[];
  artifacts: { artifact_id: string; name: string; archive_path?: string | null; path?: string }[];
  workspace_folders?: { source_path: string; archive_path: string }[];
  tool_output_files?: SavedToolOutput[];
}

export interface ArchiveSnapshotData extends SessionReviewSnapshot {
  tool_output_text?: Record<string, string>;
}

export interface ArchiveData {
  transcript_views: Record<string, ArchiveTranscriptView>;
  transcript: ArchiveTranscriptRow & { children: ArchiveTranscriptRow[]; exported_at: string };
  manifest: ArchiveManifest;
  snapshot: ArchiveSnapshotData;
}

export type ArchivePrimaryTabId =
  | 'list:files'
  | 'list:sources'
  | 'list:artifacts'
  | 'list:activity'
  | 'list:runs'
  | 'agent'
  | 'archive:plan'
  | 'archive:results'
  | 'archive:evidence';

export type ArchiveDetailTab =
  | { id: string; kind: 'archive-artifact'; label: string; artifact: Artifact }
  | { id: string; kind: 'archive-file'; label: string; path: string; workspaceId: string }
  | { id: string; kind: 'archive-resource'; label: string; resource: WorkspaceResource }
  | { id: string; kind: 'archive-workbench'; label: string; tab: WorkbenchTab };

/** One plugin's tab in the archive. */
interface ArchivePluginTab {
  /** `<plugin>/<view>`. */
  id: string;
  title: string;
  icon?: string;
  saved?: ArchiveSavedView;
  unsaved?: UnsavedView;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function ArchiveSavedView({ value }: { value: unknown }) {
  const result = a2uiSurfaceSchema.safeParse(value);
  if (!result.success) {
    return (
      <p className="rounded-lg border p-4 text-sm text-muted-foreground">
        {t`This saved view could not be decoded. Its exact record remains in Evidence.`}
      </p>
    );
  }
  return (
    <section className="my-4">
      <ClioA2UISurface
        surface={result.data}
        readOnly
        onRemoteAction={async () => {
          throw new Error(t`This archive is read-only. Open a live session to ask the agent.`);
        }}
      />
    </section>
  );
}

function ArchiveInlineFileView({
  path,
  workspaceId,
  store,
  manifest,
}: {
  path: string;
  workspaceId: string;
  store: ArchivePieceStore;
  manifest: ArchiveManifest;
}) {
  const repository = useRepository();
  const { saved, unsaved } = savedViewOf(store.snapshot, manifest, {
    path,
    root: String(store.sessions[0]?.workspace?.path ?? ''),
  });
  const capturedText = store.snapshot.tool_output_text?.[path];
  const hasSpilled = capturedText === undefined && store.hasSpilledOutput(path);
  const spilledRead = useQuery({
    queryKey: ['archive-spilled-output', path],
    queryFn: () => store.loadSpilledOutput(path),
    enabled: hasSpilled,
    retry: false,
  });
  const fileRead = useQuery({
    queryKey: ['archive-workspace-file', workspaceId, path],
    queryFn: ({ signal }) => repository.readWorkspaceFile(workspaceId, path, signal),
    enabled: capturedText === undefined && !hasSpilled && Boolean(workspaceId),
    retry: false,
  });
  const href = archiveFileHref(path, manifest);
  const content = capturedText ?? spilledRead.data ?? fileRead.data;
  const omission = href ? undefined : findOmission(archiveOmissions(manifest.omissions), { path });
  if (saved) return <SavedPluginView store={store} view={saved} />;
  if (unsaved) return <UnsavedPluginView view={unsaved} />;
  if (content !== undefined) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background">
        <FrameBar
          label={t`File actions`}
          where={<FrameCrumbs parts={[{ label: path }]} />}
          actions={
            href ? (
              <a className="text-xs text-primary underline" href={href}>
                {t`Open included file`}
              </a>
            ) : undefined
          }
        />
        <div className="min-h-0 flex-1 overflow-auto">
          <TextResourceView path={path} content={content} />
        </div>
      </div>
    );
  }
  if (
    (hasSpilled && spilledRead.isPending) ||
    (!hasSpilled && Boolean(workspaceId) && fileRead.isPending)
  ) {
    return <StateView kind="loading" size="panel" title={t`Loading file`} />;
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <FrameBar label={t`File actions`} where={<FrameCrumbs parts={[{ label: path }]} />} />
      <div className="p-6 text-sm text-muted-foreground">
        {href ? (
          <a className="text-primary underline" href={href}>
            {t`Open included file`}
          </a>
        ) : omission ? (
          <ArchiveOmissionNotice omission={omission} />
        ) : (
          t`This file's contents were not embedded in this export. Choose Effects or Full to include recorded inputs and artifacts.`
        )}
      </div>
    </div>
  );
}

function ArchiveInlineArtifactView({
  artifact,
  workspaceId,
  store,
  manifest,
  files,
}: {
  artifact: Artifact;
  workspaceId: string;
  store: ArchivePieceStore;
  manifest: ArchiveManifest;
  files: readonly WorkspaceFileEntry[];
}) {
  const { snapshot } = store;
  const { saved, unsaved } = savedViewOf(snapshot, manifest, { artifactId: artifact.id });
  const href = archiveFileHref(`artifact://${artifact.id}`, manifest);
  const fetchPath = artifact.fetch_path || `/v1/artifacts/${artifact.id}/bytes`;
  const hasBytes = Boolean(snapshot.responses[`GET ${fetchPath}`]);
  const omission = href
    ? undefined
    : findOmission(archiveOmissions(manifest.omissions), { artifactId: artifact.id });
  if (saved) return <SavedPluginView store={store} view={saved} />;
  if (unsaved) return <UnsavedPluginView view={unsaved} />;
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <FrameBar
        label={t`Artifact actions`}
        where={<FrameCrumbs parts={[{ label: artifactDisplayName(artifact) }]} />}
        actions={
          href ? (
            <a className="text-xs text-primary underline" href={href}>
              {t`Open included file`}
            </a>
          ) : undefined
        }
      />
      <div className="min-h-0 flex-1 overflow-auto">
        {omission && hasBytes ? (
          <div className="p-3 pb-0">
            <ArchiveOmissionNotice omission={omission} />
          </div>
        ) : null}
        {hasBytes ? (
          <ArtifactView
            artifact={artifact}
            workspaceId={artifact.workspace_id || workspaceId}
            files={files}
          />
        ) : (
          <div className="space-y-3 p-6 text-sm text-muted-foreground">
            <p>{t`This artifact has no embedded byte preview in the standalone HTML.`}</p>
            {href ? (
              <p>
                <a className="text-primary underline" href={href}>
                  {t`Open included source file: ${ph({ name: artifactDisplayName(artifact) })}`}
                </a>
              </p>
            ) : omission ? (
              <ArchiveOmissionNotice omission={omission} />
            ) : (
              <p>
                {t`Choose Download ZIP (Effects or Full) to bundle recorded artifacts as separate files alongside the HTML.`}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export interface ArchiveWorkbenchProps {
  store: ArchivePieceStore;
  orderedSessions: readonly ArchiveSessionPieceEntry[];
  loadedViews: Readonly<Record<string, ArchiveTranscriptView>>;
  ids: readonly string[];
  activeSessionId: string;
  workspaceId: string;
  /** Whether the right workbench pocket is visible (strip stays visible when collapsed). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether the right workbench takes 100% width (true) or 50% split (false). */
  maximized: boolean;
  onMaximizedChange: (maximized: boolean) => void;
  activeTabId: string;
  onActiveTabIdChange: (tabId: string) => void;
  detailTabs: readonly ArchiveDetailTab[];
  onCloseDetailTab: (tabId: string) => void;
  onOpenDetailTab: (tab: ArchiveDetailTab) => void;
  runsSelected: RunsSelection | undefined;
  onRunsSelectedChange: (selected: RunsSelection | undefined) => void;
  filesDirectory: string | undefined;
  onClearFilesDirectory: () => void;
  filesSearch: string;
  onOpenTarget: (target: ArchiveTarget) => void;
  onOpenFolder: (path: string) => void;
  onOpenRun: (handle: string, label?: string, sessionId?: string) => void;
  onOpenPluginTab: ClioConversationProps['onOpenPluginTab'];
  onOpenArtifact: (artifact: Artifact) => void;
  onOpenFile: (path: string) => void;
}

const PRIMARY_TAB_LABELS: Record<ArchivePrimaryTabId, string> = {
  'list:files': t`Files`,
  'list:sources': t`Sources`,
  'list:artifacts': t`Artifacts`,
  'list:activity': t`Activity`,
  'list:runs': t`Runs`,
  agent: t`Agent`,
  'archive:plan': t`Plan`,
  'archive:results': t`Results`,
  'archive:evidence': t`Evidence`,
};

function stripIdToTabId(id: WorkbenchStripItem['id']): ArchivePrimaryTabId {
  switch (id) {
    case 'files':
      return 'list:files';
    case 'sources':
      return 'list:sources';
    case 'artifacts':
      return 'list:artifacts';
    case 'activity':
      return 'list:activity';
    case 'runs':
      return 'list:runs';
    case 'agent':
      return 'agent';
    case 'plugin:plan':
      return 'archive:plan';
    case 'plugin:results':
      return 'archive:results';
    case 'plugin:evidence':
      return 'archive:evidence';
    default:
      return 'list:runs';
  }
}

export function ArchiveWorkbench({
  store,
  orderedSessions,
  loadedViews,
  ids,
  activeSessionId,
  workspaceId,
  open,
  onOpenChange,
  maximized,
  onMaximizedChange,
  activeTabId,
  onActiveTabIdChange,
  detailTabs,
  onCloseDetailTab,
  onOpenDetailTab,
  runsSelected,
  onRunsSelectedChange,
  filesDirectory,
  onClearFilesDirectory,
  filesSearch,
  onOpenTarget,
  onOpenFolder,
  onOpenRun,
  onOpenPluginTab,
  onOpenArtifact,
  onOpenFile,
}: ArchiveWorkbenchProps) {
  const repository = useRepository();
  const [activityView, setActivityView] = useState<WorkbenchActivityView>('timeline');
  const places = usePluginTabPlace((state) => state.places);
  const snapshot = store.snapshot;
  const manifest = store.index.manifest;

  const dashboardSessionIds = useMemo(
    () =>
      ids.filter((sid) =>
        Boolean(snapshot.responses[`GET /v1/sessions/${encodeURIComponent(sid)}/dashboards`]),
      ),
    [ids, snapshot.responses],
  );
  const dashboards = useArchiveDashboards(dashboardSessionIds);

  const filesQuery = useQuery({
    queryKey: ['archive-files', workspaceId],
    queryFn: ({ signal }) => repository.workspaceFiles(workspaceId, signal),
    enabled: Boolean(workspaceId),
    retry: false,
  });
  const artifactsQuery = useQuery({
    queryKey: ['archive-artifacts', activeSessionId, 'active'],
    queryFn: ({ signal }) =>
      repository.sessionArtifacts(activeSessionId, signal, { scope: 'active' }),
    enabled: Boolean(activeSessionId),
    retry: false,
  });
  const diffsQuery = useQuery({
    queryKey: ['archive-diffs', activeSessionId],
    queryFn: ({ signal }) => repository.sessionDiffs(activeSessionId, signal),
    enabled: Boolean(activeSessionId),
    retry: false,
  });
  const resourcesEntry = workspaceId
    ? snapshot.responses[`GET /v1/workspaces/${encodeURIComponent(workspaceId)}/resources`]
    : undefined;
  const resourcesQuery = useQuery({
    queryKey: ['archive-resources', workspaceId, resourcesEntry?.piece_json],
    queryFn: () => store.loadJsonPiece<unknown>(resourcesEntry!.piece_json!),
    enabled: Boolean(resourcesEntry?.piece_json),
    retry: false,
  });

  const activeView = loadedViews[activeSessionId];
  const sessionTools = useMemo(
    () => (activeView?.tools ?? []) as unknown as ToolInvocation[],
    [activeView],
  );
  const sessionTasks = useMemo(() => (activeView?.tasks ?? []) as unknown as Task[], [activeView]);
  const sessionSubagents = useMemo(
    () => (activeView?.subagents ?? []) as unknown as SubagentRun[],
    [activeView],
  );
  const sessionArtifacts = useMemo(() => {
    const transcriptArtifacts = (activeView?.artifacts ?? []) as unknown as Artifact[];
    const activeListing = artifactsQuery.data?.scope === 'active' ? artifactsQuery.data : undefined;
    return sessionArtifactEntities(activeListing, transcriptArtifacts, activeSessionId);
  }, [activeView, artifactsQuery.data, activeSessionId]);

  const workspaceFiles = filesQuery.data?.entries ?? [];
  const workspaceResources = useMemo<WorkspaceResource[]>(() => {
    if (!workspaceId) return [];
    const raw =
      resourcesEntry?.json !== undefined
        ? resourcesEntry.json
        : resourcesEntry?.piece_json
          ? resourcesQuery.data
          : undefined;
    if (Array.isArray(raw)) return raw as WorkspaceResource[];
    if (isRecord(raw) && Array.isArray(raw.resources)) {
      return raw.resources as WorkspaceResource[];
    }
    return [];
  }, [resourcesEntry, resourcesQuery.data, workspaceId]);
  const sessionDiffs = useMemo(() => diffsQuery.data ?? [], [diffsQuery.data]);
  const changedPaths = useMemo(
    () => new Set(sessionDiffs.map((diff) => diff.path)),
    [sessionDiffs],
  );

  // Total runs count from the captured task query (inline or piece_json stub) for the strip badge.
  const runsCount = useMemo(() => {
    const entry = Object.entries(snapshot.responses).find(
      ([key, value]) =>
        (value.json !== undefined || value.piece_json !== undefined) &&
        (key.startsWith(`GET /v1/sessions/${encodeURIComponent(activeSessionId)}/tasks/query`) ||
          key.startsWith('GET /v1/tasks/query')),
    );
    if (!entry) return sessionTasks.length;
    const recorded = entry[1];
    if (typeof recorded.total === 'number') return recorded.total;
    if (typeof recorded.count === 'number') return recorded.count;
    const body = recorded.json;
    if (isRecord(body) && typeof body.total === 'number') return body.total;
    if (isRecord(body) && Array.isArray(body.tasks)) return body.tasks.length;
    return sessionTasks.length;
  }, [snapshot.responses, activeSessionId, sessionTasks.length]);

  const activitySource = useMemo<WorkbenchActivitySource>(
    () => ({
      sessionId: activeSessionId,
      tools: sessionTools,
      processes: [],
      subagents: sessionSubagents,
      runs: [],
      tasks: sessionTasks,
      interactions: [],
      diffs: sessionDiffs,
      artifacts: sessionArtifacts,
      resources: workspaceResources,
      onOpenRun,
    }),
    [
      activeSessionId,
      sessionTools,
      sessionSubagents,
      sessionTasks,
      sessionDiffs,
      sessionArtifacts,
      workspaceResources,
      onOpenRun,
    ],
  );

  const openWorkbenchTab = (tab: WorkbenchTab) => {
    if (tab.kind === 'plan') {
      onActiveTabIdChange('archive:plan');
      onOpenChange(true);
      return;
    }
    if (tab.kind === 'list') {
      onActiveTabIdChange(`list:${tab.view}`);
      onOpenChange(true);
      return;
    }
    if (tab.kind === 'run') {
      onOpenRun(tab.handle, tab.label, tab.sessionId);
      return;
    }
    if (tab.kind === 'workspace-file') {
      onOpenFile(tab.path);
      return;
    }
    onOpenDetailTab({
      id: `wb:${tab.id}`,
      kind: 'archive-workbench',
      label: tab.label,
      tab,
    });
  };

  // The plugins' tabs, in the order they had: with the page as it was, or why it is not here.
  const pluginTabs = useMemo<ArchivePluginTab[]>(() => {
    const isTab = ({ source }: { source: unknown }) => source === null;
    const listed = snapshot.responses[
      `GET /v1/sessions/${encodeURIComponent(activeSessionId)}/plugin-tabs`
    ]?.json as { tabs?: { id?: string; icon?: string }[] } | undefined;
    const icons = new Map((listed?.tabs ?? []).map(({ id, icon }) => [id, icon]));
    return [
      ...(snapshot.views ?? [])
        .filter(isTab)
        .map((saved) => ({ id: saved.opening.view, title: saved.opening.title, saved })),
      ...(snapshot.unsaved_views ?? [])
        .filter(isTab)
        .map((unsaved) => ({ id: unsaved.view, title: unsaved.title, unsaved })),
    ].map((tab) => ({ ...tab, icon: icons.get(tab.id) }));
  }, [activeSessionId, snapshot]);

  /** What a saved page links to, where the archive has it. */
  const openFromPage = useCallback(
    (request: ClioWorkbenchOpenRequest) => {
      const { kind } = request;
      if (kind === 'workspace-file') onOpenFile(request.path);
      else if (kind === 'workspace-folder') onOpenFolder(request.path);
      else if (kind === 'artifact') onOpenArtifact(request.artifact);
      else if (kind === 'run') onOpenRun(request.handle, request.label, request.sessionId);
      else if (kind === 'tool-call')
        onOpenTarget({ sessionId: request.sessionId ?? activeSessionId, callId: request.callId });
    },
    [activeSessionId, onOpenArtifact, onOpenFile, onOpenFolder, onOpenRun, onOpenTarget],
  );

  /** What a link in a document of the archive opens, such as one of a report into a plugin's tab. */
  const navigation = useMemo(
    () => ({
      sessionId: activeSessionId,
      workspaceId,
      artifacts: Object.fromEntries(sessionArtifacts.map((item) => [item.id, item])),
      subagents: Object.fromEntries(sessionSubagents.map((item) => [item.id, item])),
      onOpenArtifact,
      onOpenFile,
      onOpenPluginTab,
      onOpenRun,
    }),
    [
      activeSessionId,
      onOpenArtifact,
      onOpenFile,
      onOpenPluginTab,
      onOpenRun,
      sessionArtifacts,
      sessionSubagents,
      workspaceId,
    ],
  );

  // A page opens a conversation by its address; here that is a section of the page's left side.
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const [, sessionId] = /\/sessions\/([^/]+)$/u.exec(pathname) ?? [];
    if (!sessionId) return;
    void navigate('/', { replace: true });
    onOpenTarget({ sessionId: decodeURIComponent(sessionId) });
  }, [navigate, onOpenTarget, pathname]);

  const resultsCount = useMemo(() => {
    const surfaceCount = orderedSessions.reduce(
      (sum, entry) =>
        sum +
        resolveArchiveSessionSurfaces(
          snapshot,
          entry.session.id,
          loadedViews[entry.session.id]?.surfaces,
        ).length,
      0,
    );
    return dashboards.length + surfaceCount;
  }, [dashboards.length, loadedViews, orderedSessions, snapshot]);

  const stripItems = useMemo<WorkbenchStripItem[]>(() => {
    const items: WorkbenchStripItem[] = [
      {
        id: 'files',
        label: t`Files`,
        icon: <FolderIcon />,
        pressed: open && activeTabId === 'list:files',
        position: 1,
      },
      {
        id: 'sources',
        label: t`Sources`,
        icon: <PaperclipIcon />,
        pressed: open && activeTabId === 'list:sources',
        position: 2,
      },
      {
        id: 'artifacts',
        label: t`Artifacts`,
        icon: <BoxIcon />,
        pressed: open && activeTabId === 'list:artifacts',
        count: sessionArtifacts.length || undefined,
        position: 3,
      },
      {
        id: 'activity',
        label: t`Activity`,
        icon: <ActivityIcon />,
        pressed: open && activeTabId === 'list:activity',
        count: sessionTools.length || undefined,
        position: 4,
      },
      {
        id: 'runs',
        label: t`Runs`,
        icon: <HistoryIcon />,
        pressed: open && activeTabId === 'list:runs',
        count: runsCount || undefined,
        position: 5,
      },
      {
        id: 'agent',
        label: t`Agent`,
        icon: <BotIcon />,
        pressed: open && activeTabId === 'agent',
        position: 6,
      },
    ];
    for (const { id, title, icon } of pluginTabs)
      items.push({
        id: `plugin:${id}`,
        label: title,
        icon: createElement(viewIcon(icon)),
        pressed: open && activeTabId === `view:${id}`,
      });
    items.push(
      {
        id: 'plugin:plan',
        label: t`Plan`,
        icon: <ClipboardListIcon />,
        pressed: open && activeTabId === 'archive:plan',
      },
      {
        id: 'plugin:results',
        label: t`Results`,
        icon: <LayoutGridIcon />,
        pressed: open && activeTabId === 'archive:results',
        count: resultsCount || undefined,
      },
      {
        id: 'plugin:evidence',
        label: t`Evidence & skills`,
        icon: <ShieldCheckIcon />,
        pressed: open && activeTabId === 'archive:evidence',
      },
    );
    return items;
  }, [
    open,
    activeTabId,
    sessionArtifacts.length,
    sessionTools.length,
    runsCount,
    pluginTabs,
    resultsCount,
  ]);

  const handleStripSelect = (id: WorkbenchStripItem['id']) => {
    const view = pluginTabs.find((tab) => id === `plugin:${tab.id}`);
    const nextTabId = view ? `view:${view.id}` : stripIdToTabId(id);
    if (open && activeTabId === nextTabId) {
      onOpenChange(false);
      return;
    }
    onActiveTabIdChange(nextTabId);
    onOpenChange(true);
  };

  // Show the pinned primary tabs in the single frame tab row, plus any opened detail tabs.
  const primaryRowIds = useMemo<(ArchivePrimaryTabId | `view:${string}`)[]>(() => {
    const base: (ArchivePrimaryTabId | `view:${string}`)[] = [];
    base.push(...pluginTabs.map(({ id }) => `view:${id}` as const));
    base.push('list:runs', 'archive:plan', 'list:activity', 'list:files', 'list:artifacts');
    // Ensure whichever other primary tab is active (Sources, Agent, Results, Evidence) appears in the row.
    if (
      (activeTabId === 'list:sources' ||
        activeTabId === 'agent' ||
        activeTabId === 'archive:results' ||
        activeTabId === 'archive:evidence') &&
      !base.includes(activeTabId)
    ) {
      base.push(activeTabId);
    }
    return base;
  }, [pluginTabs, activeTabId]);

  const activeDetail = detailTabs.find((item) => item.id === activeTabId);

  const listColumnBaseProps = {
    workspaceId,
    sessionId: activeSessionId,
    tabs: [] as readonly WorkbenchTab[],
    activeTabId,
    onSelectTab: onActiveTabIdChange,
    files: workspaceFiles,
    filesPending: filesQuery.isPending,
    filesError: filesQuery.error ? String(filesQuery.error) : undefined,
    directory: filesDirectory,
    onClearDirectory: onClearFilesDirectory,
    changedPaths,
    onOpenFile,
    resources: workspaceResources,
    resourcesPending: false,
    resourcesError: undefined,
    onOpenResource: (resource: WorkspaceResource) =>
      onOpenDetailTab({
        id: `res:${resource.id}`,
        kind: 'archive-resource',
        label: resource.name,
        resource,
      }),
    artifacts: sessionArtifacts,
    artifactsPending: artifactsQuery.isPending,
    artifactsError: artifactsQuery.error ? String(artifactsQuery.error) : undefined,
    onOpenArtifact,
    subagents: sessionSubagents,
    finishedWorkHidden: false,
    sessionView: (
      <Suspense
        fallback={<StateView kind="loading" size="panel" title={t`Loading session view`} />}
      >
        <SessionWorkView sessionId={activeSessionId} />
      </Suspense>
    ),
    activityView,
    onActivityViewChange: setActivityView,
    onOpenTab: openWorkbenchTab,
    onOpenSubagent: (subagent: SubagentRun) => {
      if (subagent.child_session_id && ids.includes(subagent.child_session_id)) {
        onOpenTarget({ sessionId: subagent.child_session_id });
        return;
      }
      openWorkbenchTab({
        id: `subagent:${subagent.id}`,
        kind: 'subagent',
        label: subagent.title || subagent.task || subagent.id,
        subagent,
        workspaceId,
      });
    },
    onOpenBrowserPage: () => undefined,
    runsSelected,
    onRunsSelectedChange,
  };

  let tabBody: ReactNode = null;
  if (activeDetail) {
    if (activeDetail.kind === 'archive-artifact') {
      tabBody = (
        <ArchiveInlineArtifactView
          artifact={activeDetail.artifact}
          workspaceId={workspaceId}
          store={store}
          manifest={manifest}
          files={workspaceFiles}
        />
      );
    } else if (activeDetail.kind === 'archive-file') {
      tabBody = (
        <ArchiveInlineFileView
          path={activeDetail.path}
          workspaceId={activeDetail.workspaceId}
          store={store}
          manifest={manifest}
        />
      );
    } else if (activeDetail.kind === 'archive-resource') {
      const resource = activeDetail.resource;
      tabBody = (
        <div className="flex h-full min-h-0 flex-col bg-background">
          <FrameBar
            label={t`Resource actions`}
            where={<FrameCrumbs parts={[{ label: resource.name }]} />}
          />
          <div className="space-y-2 p-6 text-sm">
            <p className="font-medium text-foreground">{resource.name}</p>
            <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <span>{resource.detected_mime || resource.claimed_mime}</span>
              <span>{t`${resource.received_size} bytes`}</span>
            </p>
            {resource.workspace_path && (
              <p className="font-mono text-xs text-muted-foreground">{resource.workspace_path}</p>
            )}
          </div>
        </div>
      );
    } else if (activeDetail.kind === 'archive-workbench') {
      const inner = activeDetail.tab;
      if (inner.kind === 'activity') {
        tabBody = (
          <WorkbenchActivityDetail
            tab={inner}
            onOpenTab={openWorkbenchTab}
            onOpenSubagent={(subagent) => {
              if (subagent.child_session_id && ids.includes(subagent.child_session_id)) {
                onOpenTarget({ sessionId: subagent.child_session_id });
              }
            }}
          />
        );
      } else if (inner.kind === 'diff') {
        tabBody = (
          <DiffCanvasView
            diff={inner.diff}
            onOpenFile={onOpenFile}
            onUndo={async () => undefined}
          />
        );
      } else if (inner.kind === 'subagent') {
        tabBody = (
          <ClioSubagentCanvasView
            activeSessionId={activeSessionId}
            workspaceId={workspaceId}
            subagent={inner.subagent}
            onOpenArtifact={onOpenArtifact}
            onOpenFile={onOpenFile}
            onOpenSubagent={(subagent) => {
              if (subagent.child_session_id && ids.includes(subagent.child_session_id)) {
                onOpenTarget({ sessionId: subagent.child_session_id });
              }
            }}
            onOpenConversation={(subagent) => {
              if (subagent.child_session_id && ids.includes(subagent.child_session_id)) {
                onOpenTarget({ sessionId: subagent.child_session_id });
              }
            }}
          />
        );
      } else {
        tabBody = (
          <StateView
            kind="unavailable"
            size="panel"
            title={inner.label}
            detail={t`This view requires a live ${vocab.product} session.`}
          />
        );
      }
    }
  } else {
    switch (activeTabId) {
      case 'list:runs':
        tabBody = <WorkbenchListColumn {...listColumnBaseProps} view="runs" />;
        break;
      case 'list:activity':
        tabBody = <WorkbenchListColumn {...listColumnBaseProps} view="activity" />;
        break;
      case 'list:files':
        tabBody =
          manifest.mode !== 'transcript' && manifest.files.length > 0 ? (
            <div className="flex h-full min-h-0 flex-col bg-background">
              {workspaceFiles.length > 0 ? (
                <div className="min-h-0 flex-1 overflow-hidden">
                  <WorkbenchListColumn {...listColumnBaseProps} view="files" />
                </div>
              ) : null}
              <div
                className={cn(
                  'min-h-0 overflow-auto px-4 py-3',
                  workspaceFiles.length > 0
                    ? 'max-h-[45%] shrink-0 border-t border-border'
                    : 'flex-1',
                )}
                id="included-files"
              >
                <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {t`Bundled archive files (${manifest.files.length})`}
                </p>
                <ArchiveFileList
                  files={manifest.files}
                  initialSearch={filesSearch}
                  key={filesSearch}
                />
              </div>
            </div>
          ) : (
            <WorkbenchListColumn {...listColumnBaseProps} view="files" />
          );
        break;
      case 'list:sources':
        tabBody = <WorkbenchListColumn {...listColumnBaseProps} view="sources" />;
        break;
      case 'list:artifacts':
        tabBody = <WorkbenchListColumn {...listColumnBaseProps} view="artifacts" />;
        break;
      case 'agent':
        tabBody = (
          <div className="h-full min-h-0 overflow-auto bg-background">
            <AgentCompositionView
              sessionId={activeSessionId}
              selectedSessionId={activeSessionId}
              onSelectSession={() => undefined}
              workspaceId={workspaceId}
            />
          </div>
        );
        break;
      case 'archive:plan':
        tabBody = (
          <WorkbenchPlanTab
            tab={{
              id: `plan:${activeSessionId}`,
              kind: 'plan',
              label: t`Plan`,
              sessionId: activeSessionId,
              workspaceId,
            }}
            onOpenFile={onOpenFile}
          />
        );
        break;
      case 'archive:results':
        tabBody = (
          <div className="h-full min-h-0 overflow-auto bg-background p-5">
            {dashboards.map(({ sessionId, dashboard }) => (
              <A2uiReferenceSessionProvider key={dashboard.artifact_id} value={sessionId}>
                <ArchiveDashboard
                  sessionId={sessionId}
                  artifactId={dashboard.artifact_id}
                  title={dashboard.title}
                />
              </A2uiReferenceSessionProvider>
            ))}
            {orderedSessions.map((entry) => (
              <A2uiReferenceSessionProvider key={entry.session.id} value={entry.session.id}>
                {resolveArchiveSessionSurfaces(
                  snapshot,
                  entry.session.id,
                  loadedViews[entry.session.id]?.surfaces,
                ).map((view, index) => (
                  <ArchiveSavedView key={index} value={view} />
                ))}
              </A2uiReferenceSessionProvider>
            ))}
            {!dashboards.length && resultsCount === 0 && (
              <StateView
                kind="empty"
                size="panel"
                title={t`No saved views`}
                detail={t`No interactive dashboards or saved views were recorded for this session. Files, images, and artifacts remain in their tabs.`}
              />
            )}
          </div>
        );
        break;
      case 'archive:evidence':
        tabBody = (
          <div className="h-full min-h-0 overflow-auto bg-background p-5">
            <ArchiveEvidence
              store={store}
              orderedSessions={orderedSessions}
              omissions={manifest.omissions}
            />
          </div>
        );
        break;
      default: {
        const tab = pluginTabs.find(({ id }) => activeTabId === `view:${id}`);
        tabBody = tab?.saved ? (
          <SavedPluginView
            key={tab.id}
            place={places[activeTabId]}
            store={store}
            view={tab.saved}
          />
        ) : tab?.unsaved ? (
          <UnsavedPluginView view={tab.unsaved} />
        ) : (
          <WorkbenchListColumn {...listColumnBaseProps} view="runs" />
        );
        break;
      }
    }
  }

  const orderedTabIds = useMemo(
    () => [...primaryRowIds, ...detailTabs.map((detail) => detail.id)],
    [primaryRowIds, detailTabs],
  );
  const detailTabIdSet = useMemo(
    () => new Set(detailTabs.map((detail) => detail.id)),
    [detailTabs],
  );
  const pendingFocusAfterCloseRef = useRef(false);
  const handleTabKeyDown = (tabId: string) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = orderedTabIds.indexOf(tabId);
    if (index < 0) return;
    let nextId: string | undefined;
    if (event.key === 'ArrowRight') {
      nextId = orderedTabIds[(index + 1) % orderedTabIds.length];
    } else if (event.key === 'ArrowLeft') {
      nextId = orderedTabIds[(index - 1 + orderedTabIds.length) % orderedTabIds.length];
    } else if (event.key === 'Home') {
      nextId = orderedTabIds[0];
    } else if (event.key === 'End') {
      nextId = orderedTabIds[orderedTabIds.length - 1];
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && detailTabIdSet.has(tabId)) {
      event.preventDefault();
      pendingFocusAfterCloseRef.current = true;
      onCloseDetailTab(tabId);
      return;
    } else {
      return;
    }
    if (!nextId) return;
    event.preventDefault();
    onActiveTabIdChange(nextId);
    requestAnimationFrame(() => {
      const nextButton = tabStripRef.current?.querySelector<HTMLButtonElement>(
        `[data-tab-id="${CSS.escape(nextId)}"] [role="tab"]`,
      );
      nextButton?.focus();
    });
  };

  const tabStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const strip = tabStripRef.current;
    if (!strip) return;
    const activeEl = strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (pendingFocusAfterCloseRef.current) {
      pendingFocusAfterCloseRef.current = false;
      activeEl?.focus({ preventScroll: true });
    }
  }, [activeTabId, open, detailTabs.length]);

  return (
    <WorkbenchActivityProvider source={activitySource}>
      <aside
        aria-label={t`Workbench`}
        className={cn(
          'flex min-h-0 shrink-0 bg-background',
          open
            ? maximized
              ? 'min-w-0 flex-1 border-l border-border'
              : 'w-1/2 min-w-0 border-l border-border max-sm:w-auto max-sm:flex-1 max-sm:border-l-0'
            : 'w-auto',
        )}
        data-slot="archive-workbench"
        data-workbench-width={open ? (maximized ? '100' : '50') : '0'}
      >
        {open && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* Single workbench tab row — no stacked headers, one control row */}
            <div
              className="flex h-11 shrink-0 items-center justify-between gap-1 border-b border-border bg-sidebar/60 px-2"
              data-slot="workbench-tab-row"
            >
              <div
                ref={tabStripRef}
                aria-label={t`Workbench`}
                className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none]"
                role="tablist"
              >
                {primaryRowIds.map((tabId) => {
                  const active = activeTabId === tabId;
                  return (
                    <FrameTab
                      key={tabId}
                      active={active}
                      className="flex-none shrink-0"
                      data-tab-id={tabId}
                      label={
                        pluginTabs.find(({ id }) => tabId === `view:${id}`)?.title ??
                        PRIMARY_TAB_LABELS[tabId as ArchivePrimaryTabId]
                      }
                      onSelect={() => onActiveTabIdChange(tabId)}
                      onTriggerKeyDown={handleTabKeyDown(tabId)}
                      triggerTabIndex={active ? 0 : -1}
                    />
                  );
                })}
                {detailTabs.map((detail) => {
                  const active = activeTabId === detail.id;
                  return (
                    <FrameTab
                      key={detail.id}
                      active={active}
                      className="max-w-44 flex-none shrink-0"
                      data-tab-id={detail.id}
                      label={detail.label}
                      onClose={() => onCloseDetailTab(detail.id)}
                      onSelect={() => onActiveTabIdChange(detail.id)}
                      onTriggerKeyDown={handleTabKeyDown(detail.id)}
                      triggerTabIndex={active ? 0 : -1}
                    />
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 pl-1">
                <IconButton
                  aria-pressed={maximized}
                  data-slot="workbench-maximize"
                  icon={maximized ? <Minimize2Icon /> : <Maximize2Icon />}
                  label={maximized ? t`Restore split view (50%)` : t`Maximize workbench (100%)`}
                  onClick={() => onMaximizedChange(!maximized)}
                />
                <IconButton
                  data-slot="workbench-close"
                  icon={<PanelRightCloseIcon />}
                  label={t`Close right pocket`}
                  onClick={() => onOpenChange(false)}
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden" data-slot="workbench-tab-body">
              <PresentationNavigation.Provider value={navigation}>
                <WorkbenchOpen.Provider value={openFromPage}>{tabBody}</WorkbenchOpen.Provider>
              </PresentationNavigation.Provider>
            </div>
          </div>
        )}
        <WorkbenchStrip items={stripItems} onSelect={handleStripSelect} />
      </aside>
    </WorkbenchActivityProvider>
  );
}
