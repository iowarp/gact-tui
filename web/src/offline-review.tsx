// Must stay first: activates the archive's language before any module translates.
import './i18n/archive-locale-boot';
import { createRoot } from 'react-dom/client';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ClioRepository,
  a2uiSurfaceSchema,
  type SessionReviewSnapshot,
  type Artifact,
  dashboardReportSchema,
  type DashboardReport,
} from '@clio/core/v3';
import { ArchiveConnectionProvider } from './providers/connection-provider';
import { RepositoryOverrideProvider } from './providers/repository-override';
import { ArchiveTransport } from './lib/session-export/archive-transport';
import { ArchiveFileList } from './lib/session-export/archive-file-list';
import { archiveFileHref, archiveFolderPath } from './lib/session-export/archive-file-reference';
import { ArchiveEvidence } from './lib/session-export/archive-evidence';
import { ArchiveDashboard } from './lib/session-export/archive-dashboards';
import { useArchiveDashboards } from './lib/session-export/archive-dashboards-query';
import type {
  RecordedPart,
  RecordedTool,
  SavedToolOutput,
} from './lib/session-export/archive-timeline';
import { useA2uiSessionRegistry } from './lib/a2ui/processor-store';
import { A2uiReferenceSessionProvider } from './lib/a2ui/reference-session';
import { ClioA2UISurface } from './components/clio/a2ui-surface';
import './index.css';
import { configureArchiveMapWorker } from './lib/session-export/map-worker';
import { TooltipProvider } from './components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/ui/tabs';
import { vocab } from './lib/brand-vocabulary';
import {
  ArchiveConversation,
  type ArchiveTranscriptView,
} from './lib/session-export/archive-conversation';
import { ArtifactView, TextResourceView } from './components/clio/resource-viewers';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './components/ui/dialog';
import { DashboardView } from './components/clio/dashboard-view';
import {
  ArchiveScienceLog,
  ArchiveSessionHeader,
} from './lib/session-export/archive-orchestration';
import {
  archiveMessageDomId,
  archiveSessionOrder,
  archiveSpawnCalls,
  useArchiveSections,
  type ArchiveSpawnCall,
  type ArchiveRelationship,
  type ArchiveTarget,
} from './lib/session-export/archive-orchestration-model';
import { ph, plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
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
interface TranscriptRow {
  session: { id: string; title: string; created_at?: string; metadata?: Record<string, unknown> };
  messages: { id: string; role: string; created_at?: string; parts: RecordedPart[] }[];
  tool_records: RecordedTool[];
  loaded_skills: { event_id: string; skill_id?: string; file?: string; content?: string }[];
  recording: unknown;
  relationship?: ArchiveRelationship;
}
interface ArchiveData {
  transcript_views: Record<string, ArchiveTranscriptView>;
  transcript: TranscriptRow & { children: TranscriptRow[]; exported_at: string };
  manifest: {
    mode: string;
    omissions: unknown[];
    files: { archive_path: string; bytes: number; source_path?: string }[];
    artifacts: { artifact_id: string; name: string; archive_path?: string | null; path?: string }[];
    workspace_folders?: { source_path: string; archive_path: string }[];
    tool_output_files?: SavedToolOutput[];
  };
  snapshot: SessionReviewSnapshot & { tool_output_text?: Record<string, string> };
}
let data: ArchiveData;
let rows: TranscriptRow[];
let ids: string[];
/** The recorded call that started each exported child session. */
let spawnCalls: Map<string, ArchiveSpawnCall>;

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
function sourceLink(uri: string | undefined, references: RecordedPart[] = []): string | undefined {
  if (!uri) return undefined;
  if (!uri.startsWith('artifact://')) {
    if (/^https?:\/\//.test(uri) || uri.startsWith('mailto:') || uri.startsWith('#')) return uri;
    const matches = [
      ...new Set(
        references
          .filter((part) => part.type === 'resource_link' && part.name === uri)
          .map((part) => part.uri)
          .filter((value): value is string => !!value),
      ),
    ];
    if (matches.length === 1) return sourceLink(matches[0]);
    return archiveFileHref(uri, data.manifest);
  }
  return archiveFileHref(uri, data.manifest);
}
export function Review() {
  useA2uiSessionRegistry(ids);
  const [opened, setOpened] = useState<Artifact | string>();
  const [section, setSection] = useState(
    location.hash === '#evidence'
      ? 'evidence'
      : location.hash === '#included-files' && data.manifest.mode !== 'transcript'
        ? 'files'
        : location.hash === '#results'
          ? 'results'
          : location.hash === '#science' || location.hash === '#views'
            ? location.hash.slice(1)
            : 'conversation',
  );
  useEffect(() => {
    const fallback = document.getElementById('archive-document');
    if (fallback) fallback.hidden = true;
    document.getElementById('root')!.hidden = false;
  }, []);
  // A node folder opens the Files section filtered to that folder's included files.
  const [filesSearch, setFilesSearch] = useState('');
  const folderAvailable = (path: string) =>
    data.manifest.mode !== 'transcript' && archiveFolderPath(path, data.manifest) !== undefined;
  const openFolder = (path: string) => {
    const folder = archiveFolderPath(path, data.manifest);
    if (!folder || data.manifest.mode === 'transcript') return;
    setFilesSearch(folder);
    setSection('files');
    history.replaceState(null, '', '#included-files');
  };
  // Each exported session's folder in an isolated run, as its record carries it.
  const nodeFolder = (sessionId: string) => {
    const value = rows.find((row) => row.session.id === sessionId)?.session.metadata?.[
      'node_folder'
    ];
    return typeof value === 'string' && value ? value : undefined;
  };
  const sections = useArchiveSections(data.transcript.session.id);
  // Go to a session's section, or to one message (and tool call) in it.
  const open = (target: ArchiveTarget) => {
    setSection('conversation');
    const anchor = target.messageId
      ? `${archiveMessageDomId(target.messageId)}${target.callId ? `/activity-${target.callId}` : ''}`
      : target.sessionId;
    history.replaceState(null, '', `#${anchor}`);
    requestAnimationFrame(() => {
      // The saved document fallback repeats these ids while hidden; look in the review only.
      const root = document.getElementById('root');
      const find = (id: string) => root?.querySelector(`[id="${CSS.escape(id)}"]`);
      const node =
        (target.messageId && find(archiveMessageDomId(target.messageId))) ||
        root?.querySelector(`[data-archive-session="${CSS.escape(target.sessionId)}"]`);
      node?.scrollIntoView({ block: 'start' });
    });
  };
  // The call that started a flow's run, for the run's steps and members to return to.
  const flowRunCall = (sessionId: string | undefined) => {
    const call = sessionId ? spawnCalls.get(sessionId) : undefined;
    return call?.flow ? call : undefined;
  };
  const titleOf = (sessionId: string | undefined) =>
    rows.find((other) => other.session.id === sessionId)?.session.title ?? '';
  const dashboards = useArchiveDashboards(ids);
  const tools = rows.reduce((count, row) => count + row.tool_records.length, 0);
  const skills = rows.reduce((count, row) => count + row.loaded_skills.length, 0);
  const mode = exportModeLabel(data.manifest.mode);
  const exportedAt = formatDateTime(data.transcript.exported_at);
  const messageCount = plural(
    rows.reduce((n, row) => n + row.messages.length, 0),
    { one: '# message', other: '# messages' },
  );
  const toolCount = plural(tools, { one: '# tool record', other: '# tool records' });
  const skillCount = plural(skills, { one: '# skill load', other: '# skill loads' });
  return (
    <main className="mx-auto min-w-0 max-w-5xl space-y-6 p-4 text-foreground sm:p-6">
      <header className="border-b pb-6">
        <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
          {t`${product} session archive`}
        </p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight">
          {data.transcript.session.title}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {t`${mode}, ${messageCount}, ${toolCount}, ${skillCount}`}
        </p>
        <p className="mt-3 text-sm">
          {t`Read the conversation and work in order. Saved views support local inspection; asking the agent requires a live session.`}
        </p>
      </header>
      {(data.snapshot.failures.length > 0 || data.manifest.omissions.length > 0) && (
        <p className="rounded-lg bg-muted p-3 text-sm">
          <Trans>
            Some dependencies or workspace folders were unavailable or excluded. See{' '}
            <button className="underline" onClick={() => setSection('evidence')}>
              Evidence and coverage
            </button>
            .
          </Trans>
        </p>
      )}
      <Tabs
        value={section}
        onValueChange={(value) => {
          setSection(value);
          history.replaceState(null, '', value === 'files' ? '#included-files' : `#${value}`);
        }}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <TabsList className="h-auto max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto">
            <TabsTrigger className="h-auto whitespace-normal px-3 py-2" value="conversation">
              {t`Conversation & activity`}
            </TabsTrigger>
            <TabsTrigger className="h-auto whitespace-normal px-3 py-2" value="results">
              {t`Results`}
            </TabsTrigger>
            {sections.science && (
              <TabsTrigger className="h-auto whitespace-normal px-3 py-2" value="science">
                {t`Science log`}
              </TabsTrigger>
            )}
            {data.manifest.mode !== 'transcript' && (
              <TabsTrigger className="h-auto whitespace-normal px-3 py-2" value="files">
                {t`Files`}
              </TabsTrigger>
            )}
            <TabsTrigger className="h-auto whitespace-normal px-3 py-2" value="evidence">
              {t`Evidence & skills`}
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="conversation">
          {rows.map((row) => (
            <div key={row.session.id} className="space-y-4" data-archive-session={row.session.id}>
              {(row.relationship || spawnCalls.has(row.session.id)) && (
                <ArchiveSessionHeader
                  call={spawnCalls.get(row.session.id)}
                  flowCall={flowRunCall(row.relationship?.parent_session_id)}
                  onOpen={open}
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
                onOpenArtifact={setOpened}
                onOpenFile={setOpened}
                folderAvailable={folderAvailable}
                nodeFolder={nodeFolder}
                onOpenFolder={openFolder}
                onOpenSession={(sessionId) => open({ sessionId })}
                sessionAvailable={(sessionId) => ids.includes(sessionId)}
                artifactHref={(artifact) =>
                  archiveFileHref(`artifact://${artifact.id}`, data.manifest)
                }
                onOpenSubagent={(subagent) => {
                  if (subagent.child_session_id && ids.includes(subagent.child_session_id))
                    open({ sessionId: subagent.child_session_id });
                }}
              />
            </div>
          ))}
        </TabsContent>
        <TabsContent value="science">
          <ArchiveScienceLog
            inventory={data.manifest.mode === 'transcript' ? undefined : data.manifest}
            onOpen={open}
            onOpenFolder={openFolder}
            sessionId={data.transcript.session.id}
            views={data.transcript_views}
          />
        </TabsContent>
        <TabsContent value="results">
          <h2 className="mb-3 text-2xl font-semibold">{t`Saved results`}</h2>
          {dashboards.map(({ sessionId, dashboard }) => (
            <A2uiReferenceSessionProvider key={dashboard.artifact_id} value={sessionId}>
              <ArchiveDashboard
                sessionId={sessionId}
                artifactId={dashboard.artifact_id}
                title={dashboard.title}
              />
            </A2uiReferenceSessionProvider>
          ))}
          {rows.map((row) => (
            <A2uiReferenceSessionProvider key={row.session.id} value={row.session.id}>
              {(data.snapshot.sessions[row.session.id] ?? []).map((view, i) => (
                <SavedView key={i} value={view} />
              ))}
            </A2uiReferenceSessionProvider>
          ))}
          {!dashboards.length &&
            !Object.values(data.snapshot.sessions).some((views) => views.length) && (
              <p>
                {t`No interactive views were recorded. Images and file references remain in the conversation.`}
              </p>
            )}
        </TabsContent>
        <TabsContent value="files" id="included-files">
          <h2 className="text-2xl font-semibold">{t`Included files`}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {t`Transcript contains the recorded work. Effects adds touched artifacts and inputs. Full also includes the workspace snapshot.`}
          </p>
          <ArchiveFileList
            files={data.manifest.files}
            initialSearch={filesSearch}
            key={filesSearch}
          />
        </TabsContent>
        <TabsContent value="evidence">
          <ArchiveEvidence
            rows={rows}
            transcript={data.transcript}
            omissions={data.manifest.omissions}
          />
        </TabsContent>
      </Tabs>
      <Dialog
        open={opened !== undefined}
        onOpenChange={(open) => {
          if (!open) setOpened(undefined);
        }}
      >
        <DialogContent className="flex h-[min(85dvh,calc(100dvh-var(--app-banner-offset,0px)-2rem))] max-w-[95vw] flex-col sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>
              {typeof opened === 'string' ? opened.split(/[\\/]/).at(-1) : opened?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-auto">
            {typeof opened === 'string' ? (
              data.snapshot.tool_output_text?.[opened] !== undefined ? (
                <TextResourceView path={opened} content={data.snapshot.tool_output_text[opened]} />
              ) : (
                <p className="p-4">
                  {sourceLink(opened) ? (
                    <a className="underline" href={sourceLink(opened)}>
                      {t`Open included file`}
                    </a>
                  ) : (
                    t`This source file was not included. Choose Effects or Full to include recorded inputs and artifacts.`
                  )}
                </p>
              )
            ) : opened ? (
              <>
                {sourceLink(`artifact://${opened.id}`) && (
                  <p className="p-3 text-sm">
                    <a className="underline" href={sourceLink(`artifact://${opened.id}`)}>
                      {t`Open included source file: ${ph({ name: opened.name })}`}
                    </a>
                  </p>
                )}
                {data.snapshot.responses[
                  `GET ${opened.fetch_path || `/v1/artifacts/${opened.id}/bytes`}`
                ] ? (
                  <ArtifactView
                    artifact={opened}
                    workspaceId={opened.workspace_id ?? ''}
                    files={[]}
                  />
                ) : (
                  <p className="p-3 text-sm">
                    {t`This file has no embedded preview. Effects and Full include recorded artifacts as separate files; use the source-file link above when available.`}
                  </p>
                )}
              </>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
      <footer className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-5 text-xs text-muted-foreground">
        <span>{t`Exported ${exportedAt}`}</span>
        {data.manifest.mode === 'transcript' ? (
          <button className="underline" onClick={() => setSection('evidence')}>
            {t`Embedded transcript and skills`}
          </button>
        ) : (
          <>
            <a className="underline" href="transcript.json">
              {t`Raw transcript`}
            </a>
            <a className="underline" href="manifest.json">
              {t`File inventory and checksums`}
            </a>
          </>
        )}
      </footer>
    </main>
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
  }
  const repository = new ClioRepository(
    dashboard
      ? new ArchiveTransport(dashboard.snapshot)
      : // Message reads are answered from the transcripts the archive carries.
        new ArchiveTransport(data.snapshot, { views: data.transcript_views }),
  );
  document.documentElement.classList.remove('dark');
  createRoot(document.getElementById('root')!).render(
    <ReviewBoundary>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ArchiveConnectionProvider>
          <RepositoryOverrideProvider repository={repository}>
            <TooltipProvider>
              {dashboard ? <OfflineDashboard report={dashboard.report} /> : <Review />}
            </TooltipProvider>
          </RepositoryOverrideProvider>
        </ArchiveConnectionProvider>
      </QueryClientProvider>
    </ReviewBoundary>,
  );
}
void mountReview().catch(showFallback);
