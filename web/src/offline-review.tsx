// Must stay first: activates the archive's language before any module translates.
import './i18n/archive-locale-boot';
import { createRoot } from 'react-dom/client';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ClioRepository,
  a2uiSurfaceSchema,
  type SessionReviewSnapshot,
  type Artifact,
  dashboardReportSchema,
  type DashboardReport,
} from '@clio/core/v3';
import {
  AlertTriangleIcon,
  MoonIcon,
  PanelRightOpenIcon,
  SunIcon,
} from 'lucide-react';
import {
  AppearanceProvider,
  useAppearancePreferences,
} from './providers/appearance-provider';
import { ArchiveConnectionProvider } from './providers/connection-provider';
import { RepositoryOverrideProvider } from './providers/repository-override';
import { ArchiveTransport } from './lib/session-export/archive-transport';
import { archiveFileHref, archiveFolderPath } from './lib/session-export/archive-file-reference';
import { useA2uiSessionRegistry } from './lib/a2ui/processor-store';
import { ClioA2UISurface } from './components/clio/a2ui-surface';
import './index.css';
import { configureArchiveMapWorker } from './lib/session-export/map-worker';
import { TooltipProvider } from './components/ui/tooltip';
import { IconButton } from './components/clio/primitives/icon-button';
import type { RunsSelection } from './components/clio/runs-explorer';
import { vocab } from './lib/brand-vocabulary';
import { ArchiveConversation } from './lib/session-export/archive-conversation';
import { DashboardView } from './components/clio/dashboard-view';
import { ArchiveSessionHeader } from './lib/session-export/archive-orchestration';
import {
  archiveMessageDomId,
  archiveSessionOrder,
  archiveSpawnCalls,
  useArchiveSections,
  type ArchiveSpawnCall,
  type ArchiveTarget,
} from './lib/session-export/archive-orchestration-model';
import { hydrateArchiveStore } from './lib/session-export/archive-store-hydration';
import {
  ArchiveWorkbench,
  type ArchiveData,
  type ArchiveDetailTab,
  type ArchiveTranscriptRow,
} from './lib/session-export/archive-workbench';
import { artifactDisplayName } from './lib/dashboard-presentation';
import { cn } from './lib/utils';
import { plural, t } from '@lingui/core/macro';
import { formatDateTime } from './lib/locale-format';

const { product } = vocab;

/** The export depth as the archive names it; the same names its copy refers to. */
function exportModeLabel(mode: string): string {
  if (mode === 'transcript') return t`Transcript`;
  if (mode === 'effects') return t`Effects`;
  if (mode === 'full') return t`Full`;
  return mode;
}

declare global {
  interface Window {
    CLIO_EXPORT_DATA?: string;
    CLIO_DASHBOARD_DATA?: string;
  }
}
configureArchiveMapWorker(import.meta.env.VITE_CLIO_ARCHIVE_MAP_WORKER);

let data: ArchiveData;
let rows: ArchiveTranscriptRow[];
let ids: string[];
let rootWorkspaceId = '';
/** The recorded call that started each exported child session. */
let spawnCalls: Map<string, ArchiveSpawnCall>;

function applyArchiveTheme(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

function initialTabFromHash(hasScience: boolean): string {
  switch (location.hash) {
    case '#evidence':
      return 'archive:evidence';
    case '#included-files':
    case '#files':
      return 'list:files';
    case '#results':
    case '#views':
      return 'archive:results';
    case '#plan':
      return 'archive:plan';
    case '#runs':
      return 'list:runs';
    case '#activity':
      return 'list:activity';
    case '#artifacts':
      return 'list:artifacts';
    case '#sources':
      return 'list:sources';
    case '#agent':
      return 'agent';
    case '#science':
      return hasScience ? 'science-log' : 'list:runs';
    default:
      return hasScience ? 'science-log' : 'list:runs';
  }
}

export function SavedView({ value }: { value: unknown }) {
  const result = a2uiSurfaceSchema.safeParse(value);
  if (!result.success)
    return (
      <p className="rounded-lg border p-4">
        {t`This saved view could not be decoded. Its exact record remains in Evidence.`}
      </p>
    );
  return (
    <section className="my-5">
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

export function Review() {
  useA2uiSessionRegistry(ids);
  const rootSessionId = data.transcript.session.id;
  const sections = useArchiveSections(rootSessionId);
  const { resolvedTheme, setTheme } = useAppearancePreferences();
  const [workbenchOpen, setWorkbenchOpen] = useState(true);
  const [maximized, setMaximized] = useState(false);
  const [activeTabId, setActiveTabId] = useState<string>(() =>
    initialTabFromHash(Boolean(sections.science)),
  );
  const [didDefaultToScience, setDidDefaultToScience] = useState(false);
  const [detailTabs, setDetailTabs] = useState<ArchiveDetailTab[]>([]);
  const [runsSelected, setRunsSelected] = useState<RunsSelection | undefined>();
  const [filesDirectory, setFilesDirectory] = useState<string | undefined>();
  const [filesSearch, setFilesSearch] = useState('');

  // Once the Science log query settles on mount, default to Science log if no explicit hash was set.
  useEffect(() => {
    if (!didDefaultToScience && sections.science && !location.hash) {
      setActiveTabId('science-log');
      setDidDefaultToScience(true);
    }
  }, [didDefaultToScience, sections.science]);

  useEffect(() => {
    const fallback = document.getElementById('archive-document');
    if (fallback) fallback.hidden = true;
    document.getElementById('root')!.hidden = false;
  }, []);

  const openDetailTab = (tab: ArchiveDetailTab) => {
    setDetailTabs((current) => {
      if (current.some((item) => item.id === tab.id)) return current;
      return [...current, tab];
    });
    setActiveTabId(tab.id);
    setWorkbenchOpen(true);
  };

  const closeDetailTab = (tabId: string) => {
    setDetailTabs((current) => {
      const next = current.filter((item) => item.id !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(next.at(-1)?.id ?? (sections.science ? 'science-log' : 'list:runs'));
      }
      return next;
    });
  };

  const openArtifact = (artifact: Artifact) => {
    openDetailTab({
      id: `artifact:${artifact.id}`,
      kind: 'archive-artifact',
      label: artifactDisplayName(artifact),
      artifact,
    });
  };

  const openFile = (path: string) => {
    openDetailTab({
      id: `file:${path}`,
      kind: 'archive-file',
      label: path.split(/[\\/]/).at(-1) || path,
      path,
      workspaceId: rootWorkspaceId,
    });
  };

  const openRun = (handle: string, _label?: string, sessionId?: string) => {
    setRunsSelected({ handle, sessionId: sessionId || rootSessionId });
    setActiveTabId('list:runs');
    setWorkbenchOpen(true);
  };

  const folderAvailable = (path: string) =>
    data.manifest.mode !== 'transcript' && archiveFolderPath(path, data.manifest) !== undefined;

  const openFolder = (path: string) => {
    const folder = archiveFolderPath(path, data.manifest);
    if (!folder || data.manifest.mode === 'transcript') return;
    setFilesDirectory(undefined);
    setFilesSearch(folder);
    setActiveTabId('list:files');
    setWorkbenchOpen(true);
    history.replaceState(null, '', '#included-files');
  };

  // Each exported session's folder in an isolated run, as its record carries it.
  const nodeFolder = (sessionId: string) => {
    const value = rows.find((row) => row.session.id === sessionId)?.session.metadata?.[
      'node_folder'
    ];
    return typeof value === 'string' && value ? value : undefined;
  };

  // Go to a session's section, or to one message (and tool call) in it.
  const openTarget = (target: ArchiveTarget) => {
    // If maximized to 100% workbench, restore split so the conversation turn is visible.
    if (maximized) setMaximized(false);
    const anchor = target.messageId
      ? `${archiveMessageDomId(target.messageId)}${target.callId ? `/activity-${target.callId}` : ''}`
      : target.sessionId;
    history.replaceState(null, '', `#${anchor}`);
    requestAnimationFrame(() => {
      const root = document.getElementById('root');
      const find = (id: string) => root?.querySelector(`[id="${CSS.escape(id)}"]`);
      const node =
        (target.messageId && find(archiveMessageDomId(target.messageId))) ||
        root?.querySelector(`[data-archive-session="${CSS.escape(target.sessionId)}"]`);
      node?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  };

  const flowRunCall = (sessionId: string | undefined) => {
    const call = sessionId ? spawnCalls.get(sessionId) : undefined;
    return call?.flow ? call : undefined;
  };
  const titleOf = (sessionId: string | undefined) =>
    rows.find((other) => other.session.id === sessionId)?.session.title ?? '';

  const mode = exportModeLabel(data.manifest.mode);
  const exportedAt = formatDateTime(data.transcript.exported_at);
  const messageCount = plural(
    rows.reduce((n, row) => n + row.messages.length, 0),
    { one: '# message', other: '# messages' },
  );
  const hasCoverageNotice =
    data.snapshot.failures.length > 0 || data.manifest.omissions.length > 0;

  return (
    <div
      className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground"
      data-slot="archive-shell"
    >
      {/* Single quiet top bar — left pocket collapsed by design */}
      <header
        className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3"
        data-slot="archive-topbar"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="shrink-0 text-xs font-medium tracking-wide text-muted-foreground">
            {product}
          </span>
          <span className="text-border">/</span>
          <h1 className="truncate text-sm font-semibold text-foreground">
            {data.transcript.session.title}
          </h1>
          <span
            className="hidden shrink-0 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground sm:inline-flex"
            data-slot="archive-badge"
          >
            {t`${mode} archive, ${messageCount}`}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasCoverageNotice && (
            <IconButton
              data-slot="archive-coverage-button"
              icon={<AlertTriangleIcon className="text-warning" />}
              label={t`Export coverage & omissions — open Evidence`}
              onClick={() => {
                setActiveTabId('archive:evidence');
                setWorkbenchOpen(true);
              }}
            />
          )}
          <span className="hidden px-1.5 text-[11px] text-muted-foreground lg:inline">
            {t`Exported ${exportedAt}`}
          </span>
          {data.manifest.mode !== 'transcript' && (
            <a
              className="rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              href="manifest.json"
            >
              {t`Manifest`}
            </a>
          )}
          <IconButton
            data-slot="archive-theme-toggle"
            icon={resolvedTheme.dark ? <SunIcon /> : <MoonIcon />}
            label={resolvedTheme.dark ? t`Switch to light theme` : t`Switch to dark theme`}
            onClick={() => setTheme(resolvedTheme.dark ? 'light' : 'dark')}
          />
          {!workbenchOpen && (
            <IconButton
              data-slot="archive-open-workbench"
              icon={<PanelRightOpenIcon />}
              label={t`Open workbench`}
              onClick={() => setWorkbenchOpen(true)}
            />
          )}
        </div>
      </header>

      {/* Main split workspace: Conversation on the left, Workbench pocket + strip on the right */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main
          className={cn(
            'min-h-0 overflow-y-auto bg-background',
            workbenchOpen && maximized ? 'hidden' : 'min-w-0 flex-1',
          )}
          data-slot="archive-conversation-pane"
        >
          <div className="mx-auto max-w-3xl space-y-8 px-6 py-5">
            {rows.map((row) => (
              <section
                key={row.session.id}
                className="space-y-4"
                data-archive-session={row.session.id}
              >
                {(row.relationship || spawnCalls.has(row.session.id)) && (
                  <ArchiveSessionHeader
                    call={spawnCalls.get(row.session.id)}
                    flowCall={flowRunCall(row.relationship?.parent_session_id)}
                    onOpen={openTarget}
                    parentTitle={titleOf(
                      spawnCalls.get(row.session.id)?.sessionId ??
                        row.relationship?.parent_session_id,
                    )}
                    parentView={
                      row.relationship
                        ? data.transcript_views[row.relationship.parent_session_id]
                        : undefined
                    }
                    row={row}
                    view={data.transcript_views[row.session.id]}
                  />
                )}
                <ArchiveConversation
                  sessionId={row.session.id}
                  metadata={row.session.metadata}
                  view={data.transcript_views[row.session.id]}
                  snapshot={data.snapshot}
                  onOpenArtifact={openArtifact}
                  onOpenFile={openFile}
                  onOpenRun={openRun}
                  folderAvailable={folderAvailable}
                  nodeFolder={nodeFolder}
                  onOpenFolder={openFolder}
                  onOpenSession={(sessionId) => openTarget({ sessionId })}
                  sessionAvailable={(sessionId) => ids.includes(sessionId)}
                  artifactHref={(artifact) =>
                    archiveFileHref(`artifact://${artifact.id}`, data.manifest)
                  }
                  onOpenSubagent={(subagent) => {
                    if (subagent.child_session_id && ids.includes(subagent.child_session_id)) {
                      openTarget({ sessionId: subagent.child_session_id });
                    } else if (subagent.id) {
                      openRun(subagent.id, subagent.title, row.session.id);
                    }
                  }}
                />
              </section>
            ))}
          </div>
        </main>

        <ArchiveWorkbench
          data={data}
          rows={rows}
          ids={ids}
          activeSessionId={rootSessionId}
          workspaceId={rootWorkspaceId}
          hasScience={Boolean(sections.science)}
          open={workbenchOpen}
          onOpenChange={setWorkbenchOpen}
          maximized={maximized}
          onMaximizedChange={setMaximized}
          activeTabId={activeTabId}
          onActiveTabIdChange={(nextId) => {
            setActiveTabId(nextId);
            setWorkbenchOpen(true);
          }}
          detailTabs={detailTabs}
          onCloseDetailTab={closeDetailTab}
          onOpenDetailTab={openDetailTab}
          runsSelected={runsSelected}
          onRunsSelectedChange={setRunsSelected}
          filesDirectory={filesDirectory}
          onClearFilesDirectory={() => setFilesDirectory(undefined)}
          filesSearch={filesSearch}
          onOpenTarget={openTarget}
          onOpenFolder={openFolder}
          onOpenRun={openRun}
          onOpenArtifact={openArtifact}
          onOpenFile={openFile}
        />
      </div>
    </div>
  );
}
function showFallback(error: unknown): void {
  const root = document.getElementById('root');
  const fallback = document.getElementById('archive-document');
  if (root && fallback) {
    root.hidden = true;
    fallback.hidden = false;
  }
  const status = document.getElementById('archive-status');
  if (status) {
    status.className = 'notice';
    const reason = error instanceof Error ? error.message : String(error);
    status.textContent = t`Interactive views could not start (${reason}). The conversation, tool activity and saved evidence remain readable below.`;
  }
}
class ReviewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    showFallback(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
function OfflineDashboard({ report }: { report: DashboardReport }) {
  useA2uiSessionRegistry([report.session_id]);
  useEffect(() => {
    document.getElementById('archive-document')!.hidden = true;
    document.getElementById('root')!.hidden = false;
  }, []);
  return (
    // The archive's document stylesheet has an unlayered prose-width rule.
    // Keep this composed report wider than that rule without changing transcripts.
    <main className="mx-auto max-w-7xl" style={{ maxWidth: '80rem' }}>
      <DashboardView report={report} offline />
    </main>
  );
}

async function mountReview(): Promise<void> {
  const encoded = window.CLIO_DASHBOARD_DATA ?? window.CLIO_EXPORT_DATA;
  const decoded = encoded
    ? await new Response(
        new Blob([Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))])
          .stream()
          .pipeThrough(new DecompressionStream('gzip')),
      ).text()
    : document.getElementById('clio-export-data')?.textContent;
  if (!decoded) throw new Error('The archive review data is missing.');
  const decodedData = JSON.parse(decoded);
  const dashboard = window.CLIO_DASHBOARD_DATA
    ? {
        report: dashboardReportSchema.parse(decodedData.report),
        snapshot: decodedData.snapshot as SessionReviewSnapshot,
      }
    : undefined;
  if (!dashboard) {
    data = decodedData as ArchiveData;
    spawnCalls = archiveSpawnCalls(data.transcript_views);
    // Each child below the session that started it, in the order they started.
    rows = archiveSessionOrder([data.transcript, ...data.transcript.children], spawnCalls);
    ids = rows.map((row) => row.session.id);
    const hydrated = hydrateArchiveStore(data, rows);
    rootWorkspaceId = hydrated.workspaceId;
  }
  const repository = new ClioRepository(
    dashboard
      ? new ArchiveTransport(dashboard.snapshot)
      : // Message reads are answered from the transcripts the archive carries.
        new ArchiveTransport(data.snapshot, { views: data.transcript_views }),
  );
  applyArchiveTheme('light');
  createRoot(document.getElementById('root')!).render(
    <ReviewBoundary>
      <MemoryRouter>
        <AppearanceProvider defaultTheme="light">
          <QueryClientProvider
            client={
              new QueryClient({
                defaultOptions: {
                  queries: { retry: false, staleTime: Infinity, refetchOnWindowFocus: false },
                },
              })
            }
          >
            <ArchiveConnectionProvider>
              <RepositoryOverrideProvider repository={repository}>
                <TooltipProvider>
                  {dashboard ? <OfflineDashboard report={dashboard.report} /> : <Review />}
                </TooltipProvider>
              </RepositoryOverrideProvider>
            </ArchiveConnectionProvider>
          </QueryClientProvider>
        </AppearanceProvider>
      </MemoryRouter>
    </ReviewBoundary>,
  );
}
void mountReview().catch(showFallback);
