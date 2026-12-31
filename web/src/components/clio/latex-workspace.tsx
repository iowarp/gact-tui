import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { HammerIcon } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CommentTarget, LatexOutlineNode, LatexReport } from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import { Tabs, TabsContent } from '@clio/view-kit/react/tabs';
import { useContainerQuery } from '@clio/view-kit/react/use-container-query';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { VIEWER_BYTES_GC_TIME_MS } from '@/lib/runtime-limits';
import { useSharedNow } from '@clio/view-kit/react/shared-clock';
import { useConnectionSettings } from '@/providers/connection-provider';
import { CommentCapture } from './comments/comment-capture';
import { commentTargetKey } from './comments/comment-session';
import { pdfRegionAnchor } from './comments/region-anchors';
import type { PdfHighlight } from './document-pdf-viewer';
import { FileModeControls } from './file-mode-controls';
import { FileViewerModeSlotContext } from './file-viewer-modes';
import { FileViewerInformationHost } from '@clio/view-kit/a2ui/file-viewer-context';
import {
  FileViewerFactsRegistry,
  errorFact,
  useFileViewerTitle,
} from '@clio/view-kit/a2ui/file-viewer-facts';
import { LatexFacts, LatexFormat, LatexFrame } from './latex-frame-controls';
import { LatexListSections } from './latex-list';
import {
  builtAgo,
  latexCrumbs,
  latexDefaultView,
  latexModes,
  latexOutlineRows,
  latexProblems,
  type LatexPlace,
  type LatexProblem,
  type LatexView,
} from './latex-model';
import { LatexSourcePane } from './latex-source-pane';
import { LatexSplitPane } from './latex-split-pane';
import { ClioPdfPreview } from './pdf-preview';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { StateView } from '@clio/view-kit/react/state-view';
import { ViewerToolbarContent } from '@clio/view-kit/react/viewer-toolbar';
import { ViewerToolbarHost } from '@clio/view-kit/react/viewer-toolbar-context';
import { matchesListQuery, useWorkbenchListSearch } from './workbench-list-search';
import { WorkbenchTabList } from './workbench-tab-list';
import { WorkbenchTabListSlot } from './workbench-tab-list-context';
import { t } from '@lingui/core/macro';

function entryFile(report: LatexReport): string {
  const prefix = report.folder ? `${report.folder}/` : '';
  return report.entry.startsWith(prefix) ? report.entry.slice(prefix.length) : report.entry;
}

const NO_TEXTS: Record<string, string> = {};
const PANE = 'm-0 min-h-0 min-w-0 flex-1';

function paneName(view: LatexView) {
  const label = latexModes(true).find((mode) => mode.value === view)?.label ?? view;
  return { 'aria-label': label, 'aria-labelledby': undefined };
}
/** The section width below which Side by side gives way to one pane. */
const BOTH_MIN_WIDTH = 480;

/**
 * The LaTeX workspace (LaTeX plan): the compiled PDF (Render), its source with
 * each line's build problems in the gutter (Source), or both side by side, with
 * click-through both ways (click a source line; double-click the PDF) and the
 * comment layer on both panes. Its outline and build problems are the list
 * beside the tabs. The server builds, maps and checks; the last successful build
 * stays visible while a new one runs.
 */
type LatexWorkspaceProps = {
  artifactId: string;
  sessionId: string;
  /** A frame bar above takes the controls (a document's own); else detected from the file viewer. */
  framed?: boolean;
  /** The .tex itself, shown as Source when the paper cannot be built. */
  source?: { name: string; text: string };
};

export function LatexWorkspace(props: LatexWorkspaceProps) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return (
    <LatexWorkspaceContent
      key={`${scope}\u0000${props.artifactId}\u0000${props.sessionId}`}
      scope={scope}
      {...props}
    />
  );
}

function LatexWorkspaceContent({
  scope,
  artifactId,
  sessionId,
  framed,
  source,
}: LatexWorkspaceProps & { scope: string }) {
  const repository = useRepository();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const report = useQuery({
    queryKey: queryKeys.key('latex-report', scope, artifactId, sessionId),
    queryFn: ({ signal }) => repository.latexReport(artifactId, sessionId, signal),
    enabled: Boolean(sessionId),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    retry: false,
  });
  const pdfId = report.data?.build.pdf?.artifact_id;
  const pdf = useQuery({
    queryKey: queryKeys.key('document-content', scope, pdfId),
    queryFn: ({ signal }) => repository.documentContent(pdfId!, signal),
    enabled: Boolean(pdfId),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });
  const inViewer = useContext(FileViewerInformationHost) !== undefined;
  const facts = useContext(FileViewerFactsRegistry);
  const slot = useContext(WorkbenchTabListSlot);
  const ownFrame = !(framed ?? inViewer);
  const [chosen, setChosen] = useState<LatexPlace>();
  const [highlight, setHighlight] = useState<PdfHighlight>();
  // Unset until chosen: the tab opens on the PDF once there is one, else the source.
  const [view, setView] = useState<LatexView>();
  const [revealProblems, setRevealProblems] = useState(0);
  const [ownHost, setOwnHost] = useState<HTMLDivElement | null>(null);
  // The section mounts once; the width is observed once it exists.
  const [section, setSection] = useState<HTMLElement | null>(null);
  const sectionRef = useMemo(() => ({ current: section }), [section]);
  const wide = useContainerQuery(sectionRef, BOTH_MIN_WIDTH);
  const data = report.data;
  const fallback = !data && (!sessionId || report.isError) ? source : undefined;
  const texts = useMemo(
    () => data?.texts ?? (fallback ? { [fallback.name]: fallback.text } : NO_TEXTS),
    [data, fallback],
  );
  const entry = data ? entryFile(data) : (fallback?.name ?? '');
  // In a file's frame, a paper at the workspace root reads "paper › its file".
  useFileViewerTitle(entry.split('/').at(-1), 'paper');
  const file = chosen?.file ?? entry;
  const files = useMemo(
    () => (data ? data.files.filter((name) => /\.(tex|ltx|bib)$/iu.test(name)) : []),
    [data],
  );
  const problems = useMemo(() => (data ? latexProblems(data) : []), [data]);
  const rows = useMemo(() => latexOutlineRows(data?.outline?.nodes ?? []), [data]);
  const mode = view ?? latexDefaultView(Boolean(data?.build.pdf));
  // Side by side needs the width for both panes; narrower, the source shows instead.
  const shown: LatexView = !wide && mode === 'both' ? 'source' : mode;
  const building = Boolean(sessionId) && report.isFetching;
  // The report is built on request: fetching it again is the rebuild.
  const rebuild = sessionId ? () => void report.refetch() : undefined;
  const now = useSharedNow(Boolean(data) && !building, { periodMs: 30_000 });
  const buildFailed = !building && data?.build.status === 'failed';
  const fact = building
    ? t`building`
    : data
      ? builtAgo(report.dataUpdatedAt, now, data.build.status === 'failed' ? 'failed' : 'built')
      : fallback && sessionId
        ? t`not built`
        : '';
  const frameFact = buildFailed ? errorFact(fact) : fact;

  const showPlace = (page: number, rect: number[]) => {
    const size = data?.page_sizes[page - 1];
    if (!size || rect.length !== 4) return;
    const [width, height] = size as [number, number];
    setHighlight({
      page: page - 1,
      rect: [rect[0]! / width, rect[1]! / height, rect[2]! / width, rect[3]! / height],
    });
  };
  // A place in the source: the PDF alone gives way to the source beside it.
  const goToSource = (place: LatexPlace) => {
    setChosen(place);
    setView(mode === 'pdf' ? 'both' : mode);
  };
  const sourceToPdf = async (line: number) => {
    setChosen({ file, line });
    if (!sessionId || !data) return;
    const found = await repository.latexLocate(artifactId, sessionId, { file, line });
    if (!mountedRef.current) return;
    const place = found.places[0];
    if (place) showPlace(place.page, place.rect);
  };
  const pdfToSource = async (page: number, fx: number, fy: number) => {
    const size = data?.page_sizes[page];
    if (!size || !sessionId) return;
    const [width, height] = size as [number, number];
    const found = await repository.latexLocate(artifactId, sessionId, {
      page: page + 1,
      x: fx * width,
      y: fy * height,
    });
    if (!mountedRef.current) return;
    if (found.status === 'complete' && found.file)
      goToSource({ file: found.file, line: found.line });
  };
  // A section shows where it is in whichever panes are open.
  const goToNode = (node: LatexOutlineNode) => {
    setChosen({ file: node.file, line: node.start_line });
    const place = node.places?.[0];
    if (place) showPlace(place.page, place.rect);
  };
  const goToProblem = (problem: LatexProblem) => {
    if (problem.file) goToSource({ file: problem.file, line: problem.line });
  };
  const picked = slot?.picked;
  const search = useWorkbenchListSearch(t`Search the outline`);
  const shownRows = search.query
    ? rows.filter((row) => matchesListQuery(`${row.number} ${row.node.title ?? ''}`, search.query))
    : rows;
  const shownProblems = search.query
    ? problems.filter((problem) => matchesListQuery(problem.detail, search.query))
    : problems;

  const list = data ? (
    <LatexListSections
      entry={entry}
      filtered={Boolean(search.query.trim())}
      onProblem={(problem) => {
        goToProblem(problem);
        picked?.();
      }}
      onSection={(node) => {
        goToNode(node);
        picked?.();
      }}
      place={chosen}
      problems={shownProblems}
      revealProblems={revealProblems}
      rows={shownRows}
    />
  ) : null;
  const format = (
    <LatexFormat
      building={building}
      file={file}
      files={files}
      inWorkbench={Boolean(slot)}
      list={slot ? undefined : (list ?? undefined)}
      modes={latexModes(wide)}
      onFile={(name) => setChosen({ file: name })}
      onRebuild={rebuild}
      onShowProblems={() => {
        search.clear();
        setRevealProblems((count) => count + 1);
        slot?.setShown(true);
      }}
      onView={setView}
      outlineOpen={Boolean(slot?.shown)}
      problems={problems}
      view={shown}
    />
  );

  const sourcePane = (
    <LatexSourcePane
      activeLine={chosen?.file === file ? chosen.line : undefined}
      diagnostics={data?.build.diagnostics ?? []}
      file={file}
      omittedLarge={data?.omitted_large}
      onLine={(line) => void sourceToPdf(line)}
      texts={texts}
    />
  );
  const pdfPane = data?.build.pdf ? (
    <CommentCapture className="h-full min-h-0" regionAnchor={pdfRegionAnchor}>
      <div className="h-full min-h-0 w-full">
        <ClioPdfPreview
          bytes={pdf.data}
          error={pdf.error?.message}
          fit="width"
          highlight={highlight}
          name={data.build.pdf.name}
          onPagePoint={(page, x, y) => void pdfToSource(page, x, y)}
        />
      </div>
    </CommentCapture>
  ) : data && (data.build.status === 'failed' || data.build.error) ? (
    <StateView
      action={rebuild ? { label: t`Rebuild`, onClick: rebuild } : undefined}
      detail={data.build.error}
      kind="error"
      size="viewer"
      title={t`No PDF: the build stopped before making one`}
    />
  ) : data || !sessionId ? (
    <StateView
      action={rebuild ? { label: t`Build`, onClick: rebuild } : undefined}
      detail={sessionId ? undefined : t`Open this paper from a conversation to build it.`}
      kind="empty"
      size="viewer"
      title={t`Not built yet`}
    />
  ) : (
    <StateView
      action={rebuild ? { label: t`Rebuild`, onClick: rebuild } : undefined}
      detail={report.error?.message}
      kind="error"
      size="viewer"
      title={t`The paper could not be built`}
    />
  );
  let body: ReactNode;
  if (sessionId && report.isPending)
    body = <StateView kind="loading" size="viewer" title={t`Building the paper…`} />;
  else if (!data && !fallback)
    body = sessionId ? (
      <StateView
        action={{ label: t`Retry`, onClick: () => void report.refetch() }}
        detail={report.error?.message}
        kind="error"
        size="viewer"
        title={t`The paper could not be built`}
      />
    ) : (
      <StateView
        kind="unavailable"
        size="viewer"
        title={t`Open this paper from a conversation to build it.`}
      />
    );
  else
    body = (
      <>
        {/* Only the shown mode renders its panes: the PDF puts its own facts and
            controls in the frame bar, and a hidden copy would add a second set.
            The mode switch lives in the frame, so each pane names its own mode. */}
        <TabsContent {...paneName('pdf')} className={PANE} value="pdf">
          {pdfPane}
        </TabsContent>
        <TabsContent {...paneName('source')} className={PANE} value="source">
          {sourcePane}
        </TabsContent>
        <TabsContent {...paneName('both')} className={`${PANE} flex`} value="both">
          <LatexSplitPane left={sourcePane} right={pdfPane} />
        </TabsContent>
      </>
    );

  return (
    <section
      aria-label={t`LaTeX workspace`}
      className="flex h-full min-h-0 min-w-0 flex-col"
      data-slot="latex-workspace"
      data-view={shown}
      ref={setSection}
    >
      {/* First, so the build's time leads the PDF's page among the frame's facts. */}
      {!ownFrame && facts ? <LatexFacts facts={frameFact ? [frameFact] : []} /> : null}
      <span className="sr-only" role="status">
        {building ? t`Building…` : ''}
      </span>
      <Tabs
        className="min-h-0 flex-1 gap-0"
        onValueChange={(next) => setView(next as LatexView)}
        value={shown}
      >
        <LatexFrame
          crumbs={data ? latexCrumbs(data.entry) : fallback ? latexCrumbs(fallback.name) : []}
          fact={fact}
          factError={buildFailed}
          factInFormat={!ownFrame && !facts}
          format={format}
          onHost={setOwnHost}
          ownFrame={ownFrame}
        />
        {ownFrame ? (
          <ViewerToolbarHost.Provider value={ownHost}>{body}</ViewerToolbarHost.Provider>
        ) : (
          body
        )}
      </Tabs>
      {slot && list ? (
        <WorkbenchTabList actions={search.toggle} defaultOpen={false} kind="outline" title={t`Outline`}>
          {search.withField(list)}
        </WorkbenchTabList>
      ) : null}
    </section>
  );
}

/**
 * A paper opened as a workspace file: once the file is an artifact version (a comment or the
 * agent's latex_build registered it), the LaTeX workspace; if a sibling PDF already sits beside
 * the .tex file, offer Render / Source / Side by side immediately alongside Build; otherwise
 * show its source with a visible Build action in the frame bar.
 */
type LatexFileWorkspaceProps = {
  workspaceId: string;
  path: string;
  fallback: ReactNode;
};

export function LatexFileWorkspace(props: LatexFileWorkspaceProps) {
  const { sessionId = '' } = useParams();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return (
    <LatexFileWorkspaceContent
      key={`${scope}\u0000${props.workspaceId}\u0000${props.path}\u0000${sessionId}`}
      scope={scope}
      sessionId={sessionId}
      {...props}
    />
  );
}

function LatexFileWorkspaceContent({
  scope,
  sessionId,
  workspaceId,
  path,
  fallback,
}: LatexFileWorkspaceProps & { scope: string; sessionId: string }) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  // The same query the file's comment layer reads, so both agree on the artifact.
  const target = useQuery({
    queryKey: commentTargetKey(scope, workspaceId, path),
    queryFn: ({ signal }) => repository.commentTarget(workspaceId, path, signal),
    enabled: Boolean(sessionId),
    retry: false,
  });
  const register = useMutation({
    mutationFn: () => repository.createCommentTarget(workspaceId, { path, session_id: sessionId }),
    onSuccess: (created) => {
      queryClient.setQueryData<CommentTarget | null>(
        commentTargetKey(scope, workspaceId, path),
        (current) => (current && current.version > created.version ? current : created),
      );
    },
    onError: (error) =>
      toast.error(t`The paper could not be built`, { description: error.message }),
  });
  const pending = register.isPending || target.isPending;
  const knownTarget =
    register.data && target.data
      ? target.data.version > register.data.version
        ? target.data
        : register.data
      : (register.data ?? target.data);
  const artifactId = knownTarget?.artifact_id;
  const siblingPdfPath = useMemo(() => {
    const candidate = path.replace(/\.(?:tex|ltx)$/iu, '.pdf');
    return candidate !== path ? candidate : null;
  }, [path]);
  const siblingPdf = useQuery({
    queryKey: queryKeys.workspaceFileBytes(scope, workspaceId, siblingPdfPath ?? ''),
    queryFn: ({ signal }) => repository.readWorkspaceFileBytes(workspaceId, siblingPdfPath!, signal),
    enabled: Boolean(siblingPdfPath) && !(sessionId && artifactId),
    retry: false,
    staleTime: 10_000,
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });
  const sectionRef = useRef<HTMLElement>(null);
  const wide = useContainerQuery(sectionRef, BOTH_MIN_WIDTH);
  const [chosen, setChosen] = useState<LatexView | null>(null);
  const view: LatexView = useMemo(() => {
    const preferred = chosen ?? (wide ? 'both' : 'pdf');
    return preferred === 'both' && !wide ? 'pdf' : preferred;
  }, [chosen, wide]);
  if (sessionId && artifactId)
    return <LatexWorkspace artifactId={artifactId} sessionId={sessionId} />;
  const buildButton = sessionId ? (
    <ViewerToolbarContent>
      <NamedTooltip label={t`Build this paper`}>
        <Button
          className="h-7 shrink-0 gap-1 px-2 text-meta"
          data-slot="latex-build-button"
          disabled={pending}
          onClick={() => register.mutate()}
          size="sm"
          variant="ghost"
        >
          <HammerIcon aria-hidden="true" className="size-3.5" />
          <span>{t`Build`}</span>
        </Button>
      </NamedTooltip>
    </ViewerToolbarContent>
  ) : null;
  if (siblingPdf.data && siblingPdfPath) {
    const siblingPdfName = siblingPdfPath.split('/').pop() ?? siblingPdfPath;
    const pdfPane = (
      <ClioPdfPreview bytes={siblingPdf.data} fit="width" name={siblingPdfName} />
    );
    // Suppress the inner FileTextView's own "Source" mode tab so it doesn't duplicate
    // our Render / Source / Side by side controls in the shared frame bar.
    const sourcePane = (
      <FileViewerModeSlotContext.Provider value={undefined}>
        {fallback}
      </FileViewerModeSlotContext.Provider>
    );
    return (
      <section className="flex h-full min-h-0 flex-col" ref={sectionRef}>
        <Tabs
          className="flex min-h-0 flex-1 flex-col gap-0"
          onValueChange={(next) => setChosen(next as LatexView)}
          value={view}
        >
          <FileModeControls
            label={t`Paper views`}
            modes={latexModes(wide)}
            onChange={(next) => setChosen(next as LatexView)}
            value={view}
          />
          {buildButton}
          {view === 'both' ? (
            <TabsContent className={PANE} value="both" {...paneName('both')}>
              <LatexSplitPane left={sourcePane} right={pdfPane} />
            </TabsContent>
          ) : view === 'source' ? (
            <TabsContent className={PANE} value="source" {...paneName('source')}>
              {sourcePane}
            </TabsContent>
          ) : (
            <TabsContent className={PANE} value="pdf" {...paneName('pdf')}>
              {pdfPane}
            </TabsContent>
          )}
        </Tabs>
      </section>
    );
  }
  return (
    <section className="flex h-full min-h-0 flex-col" ref={sectionRef}>
      {buildButton}
      <div className="min-h-0 flex-1">{fallback}</div>
    </section>
  );
}
