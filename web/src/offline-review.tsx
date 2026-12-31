// Must stay first: activates the archive's language before any module translates.
import './i18n/archive-locale-boot';
import { createRoot } from 'react-dom/client';
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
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
  ChevronDownIcon,
  ChevronRightIcon,
  MoonIcon,
  PanelRightOpenIcon,
  SunIcon,
} from 'lucide-react';
import { AppearanceProvider, useAppearancePreferences } from './providers/appearance-provider';
import { ArchiveConnectionProvider } from './providers/connection-provider';
import { RepositoryOverrideProvider } from './providers/repository-override';
import { ArchiveSource } from './lib/session-export/archive-source-context';
import { ArchiveTransport } from './lib/session-export/archive-transport';
import { archiveFileHref, archiveFolderPath } from './lib/session-export/archive-file-reference';
import { useA2uiSessionRegistry } from './lib/a2ui/processor-store';
import { usePluginTabPlace } from './lib/a2ui/plugin-tab-place';
import { ClioA2UISurface } from './components/clio/a2ui-surface';
import './index.css';
import './lib/shortcuts/view-kit';
import { configureArchiveMapWorker } from './lib/session-export/map-worker';
import { Button } from '@clio/view-kit/react/button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { IconButton } from '@clio/view-kit/react/icon-button';
import type { RunsSelection } from './components/clio/runs-explorer';
import type { PluginTabTarget } from './components/clio/workbench-shared';
import { messageForCall } from '@/lib/message-for-call';
import { vocab } from './lib/brand-vocabulary';
import {
  ArchiveConversation,
  type ArchiveTranscriptView,
} from './lib/session-export/archive-conversation';
import { DashboardView } from './components/clio/dashboard-view';
import { ArchiveSessionHeader } from './lib/session-export/archive-orchestration';
import {
  archiveMessageDomId,
  archiveSessionOrder,
  archiveSpawnCalls,
  decodedMessages,
  decodedTools,
  type ArchiveTarget,
} from './lib/session-export/archive-orchestration-model';
import {
  createLegacyArchiveStore,
  createPiecesArchiveStore,
  decodeBase64GzipJson,
  hasArchivePieces,
  type ArchivePieceStore,
  type ArchiveSessionPieceEntry,
  type LegacyArchiveData,
} from './lib/session-export/archive-pieces';
import {
  hydrateArchiveBootStore,
  mergeArchiveSessionView,
} from './lib/session-export/archive-store-hydration';
import { ArchiveWorkbench, type ArchiveDetailTab } from './lib/session-export/archive-workbench';
import { artifactDisplayName } from './lib/dashboard-presentation';
import { cn } from '@clio/view-kit/react/cn';
import { plural, t } from '@lingui/core/macro';
import { formatDateTime } from '@clio/view-kit/react/locale-format';

const { product } = vocab;

const ROOT_MESSAGE_WINDOW = 40;
const CHILD_MESSAGE_WINDOW = 25;
const CHILD_SESSION_PAGE_SIZE = 25;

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

function applyArchiveTheme(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

function hideFallbackElements(): void {
  for (const id of ['archive-document', 'clio-export-fallback']) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }
  const root = document.getElementById('root');
  if (root) root.hidden = false;
}

function explicitTabFromHash(): string | null {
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
    default:
      return null;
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

interface ReviewProps {
  store: ArchivePieceStore;
  orderedSessions: readonly ArchiveSessionPieceEntry[];
  initialRootView: ArchiveTranscriptView;
  rootWorkspaceId: string;
}

export function Review({ store, orderedSessions, initialRootView, rootWorkspaceId }: ReviewProps) {
  const ids = useMemo(() => orderedSessions.map((entry) => entry.session.id), [orderedSessions]);
  useA2uiSessionRegistry(ids);

  const rootEntry = orderedSessions[0]!;
  const rootSessionId = rootEntry.session.id;
  const childSessions = useMemo(() => orderedSessions.slice(1), [orderedSessions]);
  const manifest = store.index.manifest;

  // What a plugin keeps of the conversation is shown first, as it was left.
  const firstTabId = useMemo(() => {
    const kept = store.snapshot.views?.find(
      ({ opening, source }) =>
        source === null && store.index.plugins?.includes(opening.view.split('/')[0]!),
    );
    return kept ? `view:${kept.opening.view}` : 'list:runs';
  }, [store]);
  const { resolvedTheme, setTheme } = useAppearancePreferences();
  const [workbenchOpen, setWorkbenchOpen] = useState(true);
  const [maximized, setMaximized] = useState(false);
  const [selectedTabId, setActiveTabId] = useState<string | null>(() => explicitTabFromHash());
  const activeTabId = selectedTabId ?? firstTabId;
  const [detailTabs, setDetailTabs] = useState<ArchiveDetailTab[]>([]);
  const [runsSelected, setRunsSelected] = useState<RunsSelection | undefined>();
  const [filesDirectory, setFilesDirectory] = useState<string | undefined>();
  const [filesSearch, setFilesSearch] = useState('');

  // Lazy child session state: only root is loaded at boot; children decompress on expand.
  const [loadedViews, setLoadedViews] = useState<Record<string, ArchiveTranscriptView>>(() => ({
    [rootSessionId]: initialRootView,
  }));
  const loadedViewsRef = useRef<Record<string, ArchiveTranscriptView>>({
    [rootSessionId]: initialRootView,
  });
  const [expandedSessions, setExpandedSessions] = useState<ReadonlySet<string>>(() => new Set());
  const [loadingSessions, setLoadingSessions] = useState<ReadonlySet<string>>(() => new Set());
  const [sessionErrors, setSessionErrors] = useState<Record<string, string>>({});
  const [visibleChildCount, setVisibleChildCount] = useState(CHILD_SESSION_PAGE_SIZE);
  const [focusedMessages, setFocusedMessages] = useState<Record<string, string>>({});

  const spawnCalls = useMemo(
    () => archiveSpawnCalls(loadedViews, store.index.spawn_tools),
    [loadedViews, store.index.spawn_tools],
  );

  useEffect(() => {
    hideFallbackElements();
  }, []);

  const ensureSessionLoaded = useCallback(
    async (sessionId: string): Promise<ArchiveTranscriptView | undefined> => {
      const cached = loadedViewsRef.current[sessionId];
      if (cached) return cached;
      if (!store.sessionEntry(sessionId)) return undefined;
      setLoadingSessions((current) => {
        const next = new Set(current);
        next.add(sessionId);
        return next;
      });
      setSessionErrors((current) => {
        if (!(sessionId in current)) return current;
        const { [sessionId]: _removed, ...rest } = current;
        return rest;
      });
      try {
        const view = await store.loadSessionView(sessionId);
        mergeArchiveSessionView(sessionId, view, store.snapshot);
        loadedViewsRef.current = { ...loadedViewsRef.current, [sessionId]: view };
        setLoadedViews(loadedViewsRef.current);
        return view;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        setSessionErrors((current) => ({ ...current, [sessionId]: reason }));
        return undefined;
      } finally {
        setLoadingSessions((current) => {
          if (!current.has(sessionId)) return current;
          const next = new Set(current);
          next.delete(sessionId);
          return next;
        });
      }
    },
    [store],
  );

  const toggleChildSession = useCallback(
    (sessionId: string) => {
      const isExpanded = expandedSessions.has(sessionId);
      setExpandedSessions((current) => {
        const next = new Set(current);
        if (isExpanded) next.delete(sessionId);
        else next.add(sessionId);
        return next;
      });
      if (!isExpanded) {
        void ensureSessionLoaded(sessionId);
      }
    },
    [ensureSessionLoaded, expandedSessions],
  );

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
        setActiveTabId(next.at(-1)?.id ?? firstTabId);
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

  // A link of a plugin opens its tab, as it does in the app: the page saved here, at that place.
  const openPluginTab = ({ tabId }: PluginTabTarget, place: string) => {
    const id = `view:${tabId}`;
    usePluginTabPlace.getState().show(id, place);
    setActiveTabId(id);
    setWorkbenchOpen(true);
  };

  const folderAvailable = (path: string) =>
    manifest.mode !== 'transcript' && archiveFolderPath(path, manifest) !== undefined;

  const openFolder = (path: string) => {
    const folder = archiveFolderPath(path, manifest);
    if (!folder || manifest.mode === 'transcript') return;
    setFilesDirectory(undefined);
    setFilesSearch(folder);
    setActiveTabId('list:files');
    setWorkbenchOpen(true);
    history.replaceState(null, '', '#included-files');
  };

  // Each exported session's folder in an isolated run, as its record carries it.
  const nodeFolder = (sessionId: string) => {
    const value = orderedSessions.find((entry) => entry.session.id === sessionId)?.session
      .metadata?.['node_folder'];
    return typeof value === 'string' && value ? value : undefined;
  };

  // Go to a session's section, expanding & lazily loading it first if needed, then scroll to target.
  const openTarget = useCallback(
    (target: ArchiveTarget) => {
      if (maximized) setMaximized(false);
      void (async () => {
        if (target.sessionId !== rootSessionId) {
          const childIndex = childSessions.findIndex(
            (entry) => entry.session.id === target.sessionId,
          );
          if (childIndex >= 0) {
            setVisibleChildCount((count) => Math.max(count, childIndex + 1));
          }
          setExpandedSessions((current) => {
            if (current.has(target.sessionId)) return current;
            const next = new Set(current);
            next.add(target.sessionId);
            return next;
          });
        }
        const view = await ensureSessionLoaded(target.sessionId);
        let messageId = target.messageId;
        if (!messageId && target.callId && view) {
          const toolsById = Object.fromEntries(decodedTools(view).map((tool) => [tool.id, tool]));
          messageId = messageForCall(
            decodedMessages(view),
            target.sessionId,
            target.callId,
            toolsById,
          );
        }
        if (messageId) {
          setFocusedMessages((current) => ({ ...current, [target.sessionId]: messageId! }));
        }
        const anchor = messageId
          ? `${archiveMessageDomId(messageId)}${target.callId ? `/activity-${target.callId}` : ''}`
          : target.sessionId;
        history.replaceState(null, '', `#${anchor}`);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const root = document.getElementById('root');
            const find = (id: string) => root?.querySelector(`[id="${CSS.escape(id)}"]`);
            const node =
              (target.callId &&
                root?.querySelector(`[data-tool-call-id="${CSS.escape(target.callId)}"]`)) ||
              (messageId && find(archiveMessageDomId(messageId))) ||
              root?.querySelector(`[data-archive-session="${CSS.escape(target.sessionId)}"]`);
            node?.scrollIntoView({ block: 'start', behavior: 'smooth' });
          });
        });
      })();
    },
    [childSessions, ensureSessionLoaded, maximized, rootSessionId],
  );

  const flowRunCall = (sessionId: string | undefined) => {
    const call = sessionId ? spawnCalls.get(sessionId) : undefined;
    return call?.flow ? call : undefined;
  };
  const titleOf = (sessionId: string | undefined) =>
    orderedSessions.find((other) => other.session.id === sessionId)?.session.title ?? '';

  const mode = exportModeLabel(manifest.mode);
  const exportedAt = formatDateTime(store.index.exported_at ?? '');
  const totalMessageCount = useMemo(
    () => orderedSessions.reduce((sum, entry) => sum + entry.counts.messages, 0),
    [orderedSessions],
  );
  const messageCount = plural(totalMessageCount, { one: '# message', other: '# messages' });
  const hasCoverageNotice =
    (store.snapshot.failures?.length ?? 0) > 0 || manifest.omissions.length > 0;
  const visibleChildren = childSessions.slice(0, visibleChildCount);
  const remainingChildren = Math.max(0, childSessions.length - visibleChildren.length);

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
            {rootEntry.session.title}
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
          {manifest.mode !== 'transcript' && (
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
            // On a phone an open pocket takes the whole width, like the live app's sheet.
            workbenchOpen && 'max-sm:hidden',
          )}
          data-slot="archive-conversation-pane"
        >
          <div className="mx-auto max-w-3xl space-y-8 px-6 py-5">
            {/* Root session — loaded at boot and windowed */}
            <section key={rootSessionId} className="space-y-4" data-archive-session={rootSessionId}>
              <ArchiveConversation
                sessionId={rootSessionId}
                metadata={rootEntry.session.metadata}
                view={loadedViews[rootSessionId] ?? initialRootView}
                snapshot={store.snapshot}
                focusedMessageId={focusedMessages[rootSessionId]}
                windowSize={ROOT_MESSAGE_WINDOW}
                onOpenArtifact={openArtifact}
                onOpenFile={openFile}
                onOpenRun={openRun}
                onOpenPluginTab={openPluginTab}
                folderAvailable={folderAvailable}
                nodeFolder={nodeFolder}
                onOpenFolder={openFolder}
                onOpenSession={(sessionId) => openTarget({ sessionId })}
                sessionAvailable={(sessionId) => ids.includes(sessionId)}
                artifactHref={(artifact) => archiveFileHref(`artifact://${artifact.id}`, manifest)}
                onOpenSubagent={(subagent) => {
                  if (subagent.child_session_id && ids.includes(subagent.child_session_id)) {
                    openTarget({ sessionId: subagent.child_session_id });
                  } else if (subagent.id) {
                    openRun(subagent.id, subagent.title, rootSessionId);
                  }
                }}
              />
            </section>

            {/* Child sessions — collapsed by default, lazily decompressed on expand */}
            {childSessions.length > 0 && (
              <section className="space-y-3 border-t border-border pt-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-foreground">
                    {plural(childSessions.length, {
                      one: '# child session',
                      other: '# child sessions',
                    })}
                  </h2>
                  <span className="text-xs text-muted-foreground">
                    {t`Expand any child session to load its conversation`}
                  </span>
                </div>

                {visibleChildren.map((child) => {
                  const sid = child.session.id;
                  const expanded = expandedSessions.has(sid);
                  const loading = loadingSessions.has(sid);
                  const error = sessionErrors[sid];
                  const view = loadedViews[sid];
                  const childMsgLabel = plural(child.counts.messages, {
                    one: '# message',
                    other: '# messages',
                  });
                  const childToolLabel = plural(child.counts.tool_records, {
                    one: '# tool call',
                    other: '# tool calls',
                  });

                  return (
                    <section
                      key={sid}
                      className="rounded-lg border border-border bg-background"
                      data-archive-session={sid}
                    >
                      <button
                        aria-expanded={expanded}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40"
                        data-testid={`toggle-session-${sid}`}
                        type="button"
                        onClick={() => toggleChildSession(sid)}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {expanded ? (
                            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                          )}
                          <span className="truncate text-sm font-medium text-foreground">
                            {child.session.title || sid}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {t`${childMsgLabel}, ${childToolLabel}`}
                        </span>
                      </button>

                      {expanded && (
                        <div className="space-y-4 border-t border-border px-4 py-4">
                          {(child.relationship || spawnCalls.has(sid)) && (
                            <ArchiveSessionHeader
                              call={spawnCalls.get(sid)}
                              flowCall={flowRunCall(child.relationship?.parent_session_id)}
                              onOpen={openTarget}
                              parentTitle={titleOf(
                                spawnCalls.get(sid)?.sessionId ??
                                  child.relationship?.parent_session_id,
                              )}
                              parentView={
                                child.relationship
                                  ? loadedViews[child.relationship.parent_session_id]
                                  : undefined
                              }
                              row={child}
                              view={view}
                            />
                          )}
                          {loading && !view && (
                            <p className="text-sm text-muted-foreground">
                              {t`Loading conversation…`}
                            </p>
                          )}
                          {error && !view && (
                            <div className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                              <span>{t`Could not load session: ${error}`}</span>
                              <Button
                                size="sm"
                                type="button"
                                variant="outline"
                                onClick={() => void ensureSessionLoaded(sid)}
                              >
                                {t`Retry`}
                              </Button>
                            </div>
                          )}
                          {view && (
                            <ArchiveConversation
                              sessionId={sid}
                              metadata={child.session.metadata}
                              view={view}
                              snapshot={store.snapshot}
                              focusedMessageId={focusedMessages[sid]}
                              windowSize={CHILD_MESSAGE_WINDOW}
                              onOpenArtifact={openArtifact}
                              onOpenFile={openFile}
                              onOpenRun={openRun}
                              onOpenPluginTab={openPluginTab}
                              folderAvailable={folderAvailable}
                              nodeFolder={nodeFolder}
                              onOpenFolder={openFolder}
                              onOpenSession={(sessionId) => openTarget({ sessionId })}
                              sessionAvailable={(sessionId) => ids.includes(sessionId)}
                              artifactHref={(artifact) =>
                                archiveFileHref(`artifact://${artifact.id}`, manifest)
                              }
                              onOpenSubagent={(subagent) => {
                                if (
                                  subagent.child_session_id &&
                                  ids.includes(subagent.child_session_id)
                                ) {
                                  openTarget({ sessionId: subagent.child_session_id });
                                } else if (subagent.id) {
                                  openRun(subagent.id, subagent.title, sid);
                                }
                              }}
                            />
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}

                {remainingChildren > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setVisibleChildCount((count) => count + CHILD_SESSION_PAGE_SIZE)
                      }
                    >
                      {plural(Math.min(CHILD_SESSION_PAGE_SIZE, remainingChildren), {
                        one: 'Show # more child session',
                        other: 'Show # more child sessions',
                      })}
                    </Button>
                    <Button
                      size="sm"
                      type="button"
                      variant="ghost"
                      onClick={() => setVisibleChildCount(childSessions.length)}
                    >
                      {t`Show all ${childSessions.length}`}
                    </Button>
                  </div>
                )}
              </section>
            )}
          </div>
        </main>

        <ArchiveWorkbench
          store={store}
          orderedSessions={orderedSessions}
          loadedViews={loadedViews}
          ids={ids}
          activeSessionId={rootSessionId}
          workspaceId={rootWorkspaceId}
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
          onOpenPluginTab={openPluginTab}
          onOpenArtifact={openArtifact}
          onOpenFile={openFile}
        />
      </div>
    </div>
  );
}

function showFallback(error: unknown): void {
  const root = document.getElementById('root');
  if (root) root.hidden = true;
  for (const id of ['archive-document', 'clio-export-fallback']) {
    const fallback = document.getElementById(id);
    if (fallback) fallback.hidden = false;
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
    hideFallbackElements();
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
  if (window.CLIO_DASHBOARD_DATA) {
    const decodedData = await decodeBase64GzipJson<{
      report: unknown;
      snapshot: SessionReviewSnapshot;
    }>(window.CLIO_DASHBOARD_DATA);
    const dashboard = {
      report: dashboardReportSchema.parse(decodedData.report),
      snapshot: decodedData.snapshot,
    };
    const repository = new ClioRepository(new ArchiveTransport(dashboard.snapshot));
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
                    <OfflineDashboard report={dashboard.report} />
                  </TooltipProvider>
                </RepositoryOverrideProvider>
              </ArchiveConnectionProvider>
            </QueryClientProvider>
          </AppearanceProvider>
        </MemoryRouter>
      </ReviewBoundary>,
    );
    return;
  }

  let store: ArchivePieceStore;
  if (hasArchivePieces()) {
    store = await createPiecesArchiveStore();
  } else {
    let legacyData: LegacyArchiveData | undefined;
    if (window.CLIO_EXPORT_DATA) {
      legacyData = await decodeBase64GzipJson<LegacyArchiveData>(window.CLIO_EXPORT_DATA);
    } else {
      const inlineText = document.getElementById('clio-export-data')?.textContent;
      if (inlineText) legacyData = JSON.parse(inlineText) as LegacyArchiveData;
    }
    if (!legacyData) throw new Error('The archive review data is missing.');
    store = createLegacyArchiveStore(legacyData);
  }

  const rootSessionId = store.sessions[0]?.session.id;
  if (!rootSessionId) throw new Error('The archive contains no sessions.');

  const initialRootView = await store.loadSessionView(rootSessionId);
  const initialSpawnCalls = archiveSpawnCalls(
    { [rootSessionId]: initialRootView },
    store.index.spawn_tools,
  );
  // Each child below the session that started it, in the order they started.
  const orderedSessions = archiveSessionOrder(store.sessions, initialSpawnCalls);
  const { workspaceId: rootWorkspaceId } = hydrateArchiveBootStore(
    store,
    orderedSessions,
    initialRootView,
  );

  const archive = new ArchiveTransport(store.snapshot, {}, undefined, store);
  const repository = new ClioRepository(archive);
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
                <ArchiveSource.Provider value={archive}>
                  <TooltipProvider>
                    <Review
                      store={store}
                      orderedSessions={orderedSessions}
                      initialRootView={initialRootView}
                      rootWorkspaceId={rootWorkspaceId}
                    />
                  </TooltipProvider>
                </ArchiveSource.Provider>
              </RepositoryOverrideProvider>
            </ArchiveConnectionProvider>
          </QueryClientProvider>
        </AppearanceProvider>
      </MemoryRouter>
    </ReviewBoundary>,
  );
}

void mountReview().catch(showFallback);
