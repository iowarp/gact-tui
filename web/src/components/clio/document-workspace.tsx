import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { VIEWER_BYTES_GC_TIME_MS } from '@/lib/runtime-limits';
import { renderedFileText, textFileFormat } from '@/lib/file-presentation';
import type { Artifact, CommentTarget, DocumentManifest, DocumentWorkingCopy } from '@clio/core/v3';
import { TransportError } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessagesSquareIcon } from 'lucide-react';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import { type PackagePreparation, preparationExportNote } from '@/lib/managed-packages-preparation';
import {
  useDocumentPreparation,
  usePreparationRefetchInterval,
} from '@/hooks/use-document-preparation';
import { converterMissing, lacksSummary, renditionFailure } from '@/lib/document-rendition';
import { DocumentPreparationState } from './managed-packages-progress';
import { CommentCapture, CommentToggle } from './comments/comment-capture';
import type { CommentSurface } from './comments/comment-model';
import {
  CommentSessionProvider,
  commentThreadsPrefixKey,
  useCommentSession,
} from './comments/comment-session';
import { DocumentRefreshAction } from './document-refresh-action';
import { CommentThreadList } from './comments/comment-thread-list';
import { CommentThreadsPopover } from './comments/comment-threads-popover';
import { useInFrameComments } from './comments/frame-comments-slot';
import { pdfRegionAnchor } from './comments/region-anchors';
import { HtmlFileInBrowser } from './html-in-browser';
import { LatexWorkspace } from './latex-workspace';
import { isScientificDocument } from '@/lib/scientific-document';
import { artifactDisplayName } from '@/lib/dashboard-presentation';
import { CodeBlock } from '@clio/view-kit/react/code-block';
import { Button } from '@clio/view-kit/react/button';
import { Tabs, TabsContent } from '@clio/view-kit/react/tabs';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { revealFileBytes } from '@/tauri/documents';
import { DocumentViewControls } from './document-view-controls';
import { useDocumentOpenActions, type DocumentOpenTarget } from './document-open-menu';
import { openDocumentTarget } from './document-launch';
import { isDocumentSourceProfile } from './document-open-policy';
import { DocumentLacksNotice } from './document-lacks-notice';
import { RenditionLacksNotice } from './rendition-lacks-notice';
import { documentPdfFileName, prepareDocumentPdf } from './document-pdf';
import { DocumentSourceView } from './document-source-view';
import { CopyLossesNotice, MakeCopyNotice } from './modern-copy-notice';
import { WorkingCopyState } from './document-working-copy';
import { type FileViewerAction, useFileViewerActions } from '@clio/view-kit/a2ui/file-viewer-action-context';
import { FileViewerInformationHost } from '@clio/view-kit/a2ui/file-viewer-context';
import { useFileViewerFacts } from '@clio/view-kit/a2ui/file-viewer-facts';
import { FileViewerInformation } from './file-viewer-information';
import { FrameDownloadButton, FrameOpenButton } from './file-viewer-take';
import { useOpenTake } from './file-viewer-take-hooks';
import { DocumentPlaceContext } from './document-place';
import { FileReadView } from './file-text-view';
import { ClioPdfPreview } from './pdf-preview';
import { FrameBar, FrameCrumbs } from '@clio/view-kit/react/frame-bar';
import { RenditionFailureState } from './rendition-failure-state';
import { ResourceLoading, ResourceUnavailable } from './resource-states';
import { useRememberedView } from './remembered-view';
import { downloadBytes } from '@clio/view-kit/a2ui/surface-export';
import { TextFileCopyAction } from './text-file-copy-action';
import { ToolbarAction, ViewerToolbarContent } from '@clio/view-kit/react/viewer-toolbar';
import { ViewerToolbarHost } from '@clio/view-kit/react/viewer-toolbar-context';
import { PendingPageReadout, PendingZoomControls } from '@clio/view-kit/a2ui/viewer-zoom-controls';
import { officeMediaType } from './comments/file-comments';
import { t, ph } from '@lingui/core/macro';

const directProfiles = new Set(['markdown', 'pdf', 'latex', 'html-static']);

type ClioDocumentWorkspaceProps = {
  artifact: Artifact;
  fallbackPreview: ReactNode;
  fallbackSource?: string;
  /** Shown instead of the PDF preview when the server has no document runtime to make it. */
  unavailablePreview?: ReactNode;
  /**
   * The document is one fixed version: marking again on the newest version opens that one.
   * Without it the document follows the file, and the marks move to its newest version.
   */
  onOpenVersion?: (target: CommentTarget) => void;
};

/**
 * A document under the frame bar: its modes in Format, Comments in the
 * frame's place and its apps, working copy and PDF in the frame's Open ▾; the
 * body is only the document. On its own (a document outside a file viewer) it
 * keeps one row with the same controls, Copy and an Open ▾.
 */
export function ClioDocumentWorkspace(props: ClioDocumentWorkspaceProps) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return (
    <ClioDocumentWorkspaceContent
      key={`${scope}\u0000${props.artifact.id}\u0000${props.artifact.session_id}`}
      scope={scope}
      {...props}
    />
  );
}

function ClioDocumentWorkspaceContent({
  scope,
  artifact,
  fallbackPreview,
  fallbackSource,
  unavailablePreview,
  onOpenVersion,
}: ClioDocumentWorkspaceProps & { scope: string }) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const framed = useContext(FileViewerInformationHost) !== undefined;
  const inFrameComments = useInFrameComments();
  const outerHost = useContext(ViewerToolbarHost);
  const [localHost, setLocalHost] = useState<HTMLDivElement | null>(null);
  const ownRow = !framed && !outerHost;
  const toolbarHost = ownRow ? localHost : outerHost;
  const previewRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [status, setStatus] = useState('');
  const [documentView, setDocumentView] = useRememberedView(
    `document:${scope}:${artifact.id}`,
    'preview',
  );
  const [workingCopy, setWorkingCopy] = useState<DocumentWorkingCopy>();
  const manifest = useQuery({
    queryKey: queryKeys.key('document-manifest', scope, artifact.id),
    queryFn: ({ signal }) => repository.documentManifest(artifact.id, signal),
  });
  const needsPdfPreview = Boolean(
    manifest.data &&
      !directProfiles.has(manifest.data.profile) &&
      (manifest.data.pdf_rendition_artifact_id || manifest.data.rendition_formats.includes('pdf')),
  );
  // One immutable rendition is shared by preview, PDF export and native PDF opening. Only a
  // document shown as its PDF keeps it: one that names other files is asked for at each export.
  // Do not abort conversion when a tab unmounts: reopening joins the same request.
  const pdfOptions = {
    queryKey: queryKeys.key('document-pdf', scope, artifact.id),
    queryFn: () => prepareDocumentPdf(repository, manifest.data, artifact.session_id),
    staleTime: needsPdfPreview ? Infinity : 0,
    retry: false as const,
  };
  const preparationRefetchInterval = usePreparationRefetchInterval();
  const pdfPreview = useQuery({
    ...pdfOptions,
    enabled: needsPdfPreview,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // On a fresh install the document tools are prepared in the background after first
    // launch; the preview waits for them instead of reporting a failure.
    refetchInterval: preparationRefetchInterval,
  });
  // An export shares this query: its failure is not the body's when the body shows the file itself.
  const previewError = needsPdfPreview ? pdfPreview.error : null;
  const preparation = useDocumentPreparation({
    error: previewError,
    errorUpdatedAt: pdfPreview.errorUpdatedAt,
    isPending: needsPdfPreview && pdfPreview.isPending,
    refetch: pdfPreview.refetch,
  });
  const effectiveManifest = (needsPdfPreview ? pdfPreview.data : undefined) ?? manifest.data;
  // An Office file opens as its PDF, so its loading bar already holds the PDF's zoom.
  const opensAsPdf = manifest.data
    ? needsPdfPreview || manifest.data.profile === 'pdf'
    : officeMediaType(artifact.name) !== undefined;
  // Without the document tools there is no PDF to show or export: the file reads as any
  // file with no viewer, and Export to PDF says why it is off.
  const noConverter = converterMissing(previewError);
  const runtimeMissing = !noConverter && renditionUnavailable(previewError);
  const commentSurface = useMemo<CommentSurface>(
    () => documentCommentSurface(artifact, effectiveManifest, manifest.data),
    [artifact, effectiveManifest, manifest.data],
  );
  const content = useQuery({
    queryKey: queryKeys.key('document-content', scope, effectiveManifest?.artifact_id),
    queryFn: ({ signal }) => repository.documentContent(effectiveManifest!.artifact_id, signal),
    enabled: Boolean(effectiveManifest && directProfiles.has(effectiveManifest.profile)),
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });

  const announce = (message: string) => {
    if (!mountedRef.current) return;
    setStatus(message);
    toast.success(message);
  };
  const preparePdf = () => queryClient.fetchQuery(pdfOptions);
  const rendition = useMutation({
    mutationFn: async () => {
      const pdf = await preparePdf().catch((error: Error) => {
        const { title, detail } = renditionFailure(error);
        throw new Error(t`${title}. ${detail}`, { cause: error });
      });
      const bytes = await repository.documentContent(pdf.artifact_id);
      downloadBytes(bytes, 'application/pdf', documentPdfFileName(artifact.name));
      return pdf;
    },
    onSuccess: (pdf) => {
      if (!mountedRef.current) return;
      setStatus(t`PDF downloaded.`);
      // The body says what a shown PDF lacks; this one is only a file.
      const lacks = needsPdfPreview ? undefined : lacksSummary(pdf);
      if (lacks) toast.warning(lacks);
    },
  });
  const createWorkingCopy = useMutation({
    mutationFn: (target: DocumentOpenTarget) =>
      openDocumentTarget(repository, manifest.data, artifact.session_id, preparePdf, target),
    onSuccess: (result) => {
      if (!mountedRef.current) return;
      setWorkingCopy(result.desktopCopy ? undefined : result.copy);
      const app = result.appName;
      const opened = result.isPdf
        ? t`PDF opened in ${app}.`
        : t`${ph({ name: artifact.name })} opened in ${app}.`;
      announce(
        result.desktopCopy
          ? t`${opened} Opened a desktop copy; edits are local to this copy.`
          : result.copy?.auto_checkpoint
            ? t`${opened} Stable saves become immutable revisions.`
            : opened,
      );
    },
    onError: (error: Error) => {
      if (mountedRef.current) toast.error(error.message);
    },
  });
  const closeWorkingCopy = useMutation({
    mutationFn: () => repository.closeDocumentWorkingCopy(workingCopy!.id),
    onSuccess: (copy) => {
      if (!mountedRef.current) return;
      setWorkingCopy(copy);
      announce(t`Working copy closed. Its saved revisions remain.`);
    },
    onError: (error: Error) => {
      if (mountedRef.current) toast.error(error.message);
    },
  });
  const revealSource = useMutation({
    mutationFn: async () =>
      revealFileBytes(
        artifact.name.split(/[\\/]/u).at(-1)!,
        await repository.documentContent(artifact.id),
      ),
    onSuccess: () => announce(t`Desktop copy shown in its folder.`),
    onError: (error: Error) => {
      if (mountedRef.current) toast.error(error.message);
    },
  });
  const resolveConflict = useMutation({
    mutationFn: (resolution: 'keep-current' | 'use-working-copy') =>
      repository.resolveDocumentConflict(workingCopy!.id, {
        resolution,
        expected_head_artifact_id: workingCopy!.conflict_head_artifact_id!,
      }),
    onSuccess: (copy) => {
      if (!mountedRef.current) return;
      setWorkingCopy(copy);
      announce(t`Working-copy conflict resolved against the confirmed artifact head.`);
    },
    onError: (error: Error) => {
      if (mountedRef.current) toast.error(error.message);
    },
  });

  const { mutate: openCopy } = createWorkingCopy;
  const { mutate: reveal } = revealSource;
  const { mutateAsync: renderPdf } = rendition;
  const { mutate: closeCopy } = closeWorkingCopy;
  const onOpen = useCallback((target: DocumentOpenTarget) => openCopy(target), [openCopy]);
  const onReveal = useCallback(() => reveal(), [reveal]);
  const onPdf = useCallback(async () => {
    await renderPdf();
  }, [renderPdf]);
  const onCloseWorkingCopy = useCallback(() => closeCopy(), [closeCopy]);
  const openActions = useDocumentOpenActions({
    artifact,
    manifest: manifest.data,
    expectPdf: opensAsPdf,
    openPending: createWorkingCopy.isPending,
    pdfPending: rendition.isPending,
    pdfUnavailable: preparation
      ? preparationExportNote(preparation)
      : noConverter
        ? t`The document converter is missing`
        : runtimeMissing
          ? t`Needs the document runtime`
          : undefined,
    revealPending: revealSource.isPending,
    workingCopyActive: workingCopy?.status === 'active',
    closePending: closeWorkingCopy.isPending,
    onOpen,
    onReveal,
    onPdf,
    onCloseWorkingCopy,
  });
  useFileViewerActions(openActions);

  const textContent = useMemo(
    () =>
      content.data && effectiveManifest?.profile !== 'pdf'
        ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(content.data)
        : fallbackSource,
    [content.data, effectiveManifest?.profile, fallbackSource],
  );
  const latexSource = useMemo(
    () => (textContent === undefined ? undefined : { name: artifact.name, text: textContent }),
    [artifact.name, textContent],
  );
  const fileFormat = textFileFormat(artifact.name, artifact.media_type);
  // A paper is its project: it opens as the LaTeX workspace, whose source pane shows every file.
  const paper = isScientificDocument(artifact);
  const sourceProfile = paper
    ? 'latex'
    : effectiveManifest && isDocumentSourceProfile(effectiveManifest.profile)
      ? effectiveManifest.profile
      : fileFormat === 'markdown'
        ? 'markdown'
        : fileFormat === 'html'
          ? 'html-static'
          : artifact.name.toLowerCase().endsWith('.tex')
            ? 'latex'
            : undefined;
  const activeView = documentView;
  const copyable = Boolean(sourceProfile) && (activeView === 'raw' || activeView === 'preview');
  const readText = useCallback(
    () =>
      activeView === 'raw' || sourceProfile === 'html-static' || sourceProfile === 'latex'
        ? textContent
        : renderedFileText(previewRef.current),
    [activeView, sourceProfile, textContent],
  );
  // Without its registered revision the saved result is still readable, but only as a preview.
  const previewOnly = manifest.isError ? t`Preview only` : undefined;
  useFileViewerFacts(previewOnly ? [previewOnly] : undefined);
  const decision =
    workingCopy?.status === 'conflict' || workingCopy?.status === 'error' ? workingCopy : undefined;
  // The version that moved on while the copy was open, so the conflict can name it.
  const conflictHeadId =
    decision?.status === 'conflict' ? decision.conflict_head_artifact_id : undefined;
  const conflictHead = useQuery({
    queryKey: queryKeys.key('document-manifest', scope, conflictHeadId),
    queryFn: ({ signal }) => repository.documentManifest(conflictHeadId!, signal),
    enabled: conflictHeadId !== undefined,
  });

  const copy = copyable ? (
    <TextFileCopyAction
      name={artifact.name}
      disabled={textContent === undefined}
      readText={readText}
    />
  ) : null;
  const information = (
    <FileViewerInformation label={t`Document information`}>
      <p className="text-sm font-medium">{profileLabel(manifest.data ?? effectiveManifest)}</p>
      {needsPdfPreview && pdfPreview.data ? (
        <p className="text-xs text-muted-foreground">{t`Saved PDF preview`}</p>
      ) : null}
      <p className="break-all font-mono text-xs text-muted-foreground">
        {effectiveManifest
          ? t`Version ${ph({ version: effectiveManifest.version })}, ${ph({ sha256: effectiveManifest.sha256 })}`
          : manifest.error
            ? t`Comments, revision history and editing are unavailable: its registered revision could not be loaded.`
            : t`Checking document capabilities…`}
      </p>
      {workingCopy?.status === 'active' ? (
        <p className="text-xs text-muted-foreground">
          {t`A working copy is open; stable saves become revisions.`}
        </p>
      ) : null}
    </FileViewerInformation>
  );
  // A paper's Render, Source and Side by side are the LaTeX workspace's own.
  const modes =
    sourceProfile === 'latex' ? null : (
      <DocumentViewControls
        value={activeView}
        markdown={sourceProfile === 'markdown'}
        html={sourceProfile === 'html-static'}
        onChange={setDocumentView}
      />
    );
  const threads = (
    <CommentThreadList
      artifactId={artifact.id}
      sessionId={artifact.session_id}
      version={artifact.version}
    />
  );
  const refresh = (
    <DocumentRefreshAction
      // Only a refetch is a refresh: the first load and the PDF conversion are the frame's loading.
      refreshing={
        manifest.isRefetching || (pdfPreview.isRefetching && !preparation) || content.isRefetching
      }
      onReviews={() =>
        queryClient.invalidateQueries({
          queryKey: commentThreadsPrefixKey(scope, artifact.id),
        })
      }
    />
  );

  return withComments(
    commentSurface,
    inFrameComments ? <EarlierThreads>{threads}</EarlierThreads> : undefined,
    <section
      aria-label={t`Document workspace`}
      className="@container/viewer flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
    >
      <ViewerToolbarHost.Provider value={toolbarHost}>
        <Tabs
          className="flex h-full min-h-0 min-w-0 flex-col gap-0 overflow-hidden"
          value={activeView}
          onValueChange={setDocumentView}
        >
          {ownRow ? (
            <FrameBar
              label={t`File`}
              where={<FrameCrumbs parts={[{ label: artifactDisplayName(artifact) }]} />}
              what={previewOnly ? <span data-frame-position="">{previewOnly}</span> : undefined}
              format={
                <div
                  className="flex shrink-0 items-center gap-0.5 empty:hidden"
                  data-slot="frame-format-host"
                  ref={setLocalHost}
                />
              }
              actions={
                <>
                  {copy}
                  <CommentToggle />
                  {inFrameComments ? null : (
                    <DocumentCommentThreads>{threads}</DocumentCommentThreads>
                  )}
                  {information}
                  {refresh}
                  <StandaloneDocumentOpen artifact={artifact} actions={openActions} />
                </>
              }
            />
          ) : (
            <>
              {copy}
              <CommentToggle />
              {information}
              {refresh}
            </>
          )}
          {toolbarHost && modes ? <ViewerToolbarContent>{modes}</ViewerToolbarContent> : null}
          {status ? (
            <p className="sr-only" role="status">
              {status}
            </p>
          ) : null}
          {decision ? (
            <WorkingCopyState
              copy={decision}
              headVersion={conflictHead.data?.version}
              pending={resolveConflict.isPending}
              onResolve={(resolution) => resolveConflict.mutate(resolution)}
              onDismiss={() => setWorkingCopy(undefined)}
            />
          ) : (
            <>
              <TabsContent
                className="m-0 min-h-0 min-w-0 overflow-hidden"
                value="preview"
                aria-label={t`Document preview`}
                aria-labelledby={undefined}
              >
                <div className="h-full min-h-0 min-w-0 overflow-hidden" ref={previewRef}>
                  {sourceProfile === 'latex' ? (
                    // A paper: its PDF and source, built by the server; its modes join this frame.
                    <LatexWorkspace
                      artifactId={artifact.id}
                      framed
                      sessionId={artifact.session_id ?? ''}
                      source={latexSource}
                    />
                  ) : (
                    <CommentCapture
                      regionAnchor={
                        effectiveManifest?.profile === 'pdf' ? pdfRegionAnchor : undefined
                      }
                      sourcePath={effectiveManifest?.name}
                    >
                      <DocumentPreview
                        content={content.data}
                        fallback={
                          sourceProfile === 'html-static' && textContent !== undefined ? (
                            <HtmlFileInBrowser
                              artifactId={artifact.id}
                              content={textContent}
                              name={artifact.name}
                              openOnShow
                            />
                          ) : (
                            fallbackPreview
                          )
                        }
                        fit="page"
                        manifest={effectiveManifest}
                        manifestPending={manifest.isPending}
                        opensAsPdf={opensAsPdf}
                        preparation={preparation}
                        previewError={
                          runtimeMissing || preparation
                            ? undefined
                            : (previewError ??
                              (effectiveManifest?.profile === 'pdf' ? content.error : null) ??
                              undefined)
                        }
                        runtimeMissing={runtimeMissing}
                        unavailable={unavailablePreview}
                        pdfName={documentPdfFileName(artifact.name)}
                        notices={
                          <>
                            {manifest.data?.copy_source ? (
                              <MakeCopyNotice
                                path={manifest.data.copy_source}
                                sessionId={artifact.session_id}
                                workspaceId={manifest.data.workspace_id}
                              />
                            ) : null}
                            {manifest.data ? (
                              <CopyLossesNotice
                                losses={manifest.data.not_carried_over}
                                madeFrom={manifest.data.made_from}
                              />
                            ) : null}
                          </>
                        }
                        lacksNotice={
                          needsPdfPreview && pdfPreview.data ? (
                            <RenditionLacksNotice
                              onRendered={(pdf) =>
                                queryClient.setQueryData(pdfOptions.queryKey, pdf)
                              }
                              pdf={pdfPreview.data}
                              scope={scope}
                              sessionId={artifact.session_id}
                              sourceId={artifact.id}
                            />
                          ) : undefined
                        }
                        previewPending={
                          needsPdfPreview && (pdfPreview.isPending || pdfPreview.isFetching)
                        }
                        previewLabel={
                          manifest.data?.pdf_rendition_artifact_id
                            ? t`Loading PDF preview…`
                            : t`Rendering PDF preview…`
                        }
                        onRetryPreview={() => {
                          if (pdfPreview.isError) void pdfPreview.refetch();
                          else void content.refetch();
                        }}
                        text={textContent}
                      />
                    </CommentCapture>
                  )}
                </div>
              </TabsContent>
              {sourceProfile ? (
                <TabsContent className="m-0 min-h-0 min-w-0 overflow-hidden" value="raw">
                  <DocumentSourceView
                    content={textContent}
                    name={artifact.name}
                    profile={sourceProfile}
                  />
                </TabsContent>
              ) : null}
            </>
          )}
        </Tabs>
      </ViewerToolbarHost.Provider>
    </section>,
    onOpenVersion,
  );
}

/** Download and Open ▾ for a document outside a file viewer, as the frame would show them. */
function StandaloneDocumentOpen({
  artifact,
  actions,
}: {
  artifact: Artifact;
  actions: readonly FileViewerAction[];
}) {
  const take = useOpenTake(
    { kind: 'artifact', artifact, workspaceId: artifact.workspace_id ?? '' },
    actions.filter((action) => action.kind === 'download'),
    { otherApps: false, rows: actions.filter((action) => action.kind === 'open') },
  );
  return (
    <span className="inline-flex items-center gap-0.5">
      <FrameDownloadButton take={take} />
      <FrameOpenButton take={take} />
    </span>
  );
}

/** The sent threads beside Comments, for a document outside a frame. */
function DocumentCommentThreads({ children }: { children: ReactNode }) {
  const session = useCommentSession();
  if (!session?.open) return null;
  return (
    <CommentThreadsPopover
      align="end"
      trigger={
        <ToolbarAction label={t`Comment threads`}>
          <MessagesSquareIcon aria-hidden="true" />
        </ToolbarAction>
      }
    >
      {children}
    </CommentThreadsPopover>
  );
}

/** The sent threads inside the frame's comment panel. */
function EarlierThreads({ children }: { children: ReactNode }) {
  return (
    <CommentThreadsPopover
      align="start"
      beside
      className="z-[95]"
      trigger={
        <Button className="mt-2 w-full" size="sm" variant="ghost">
          <MessagesSquareIcon aria-hidden="true" />
          {t`Earlier threads`}
        </Button>
      }
    >
      {children}
    </CommentThreadsPopover>
  );
}

function DocumentPreview({
  content,
  fallback,
  fit,
  manifest,
  manifestPending,
  opensAsPdf = false,
  preparation,
  previewError,
  previewPending,
  previewLabel,
  onRetryPreview,
  runtimeMissing,
  text,
  unavailable,
  pdfName,
  notices,
  lacksNotice,
}: {
  content?: Uint8Array;
  fallback: ReactNode;
  fit: 'page' | 'width';
  manifest?: DocumentManifest;
  manifestPending: boolean;
  /** The body will be a PDF: while it loads, the bar already shows the PDF's zoom, off. */
  opensAsPdf?: boolean;
  /** The document tools are preparing (or failed to): the PDF waits for them. */
  preparation?: PackagePreparation;
  previewError?: Error;
  previewPending: boolean;
  previewLabel: string;
  onRetryPreview: () => void;
  runtimeMissing: boolean;
  text?: string;
  unavailable?: ReactNode;
  /** The PDF's name as people know it, not the rendition's registry key. */
  pdfName?: string;
  /** What is said of the file itself above its pages. */
  notices?: ReactNode;
  /** Of a PDF made from the document: what it lacks, and the offer to make it again. */
  lacksNotice?: ReactNode;
}) {
  const loading = (label: string) => (
    <>
      {opensAsPdf ? (
        <PendingZoomControls label={t`PDF zoom`} readout={<PendingPageReadout />} />
      ) : null}
      <ResourceLoading label={label} />
    </>
  );
  if (!manifest) return manifestPending ? loading(t`Opening the document…`) : fallback;
  if (preparation)
    return <DocumentPreparationState onRetry={onRetryPreview} preparation={preparation} />;
  if (runtimeMissing && (unavailable ?? fallback)) return unavailable ?? fallback;
  if (previewError && !previewPending)
    return <RenditionFailureState error={previewError} onRetry={onRetryPreview} />;
  if (previewPending && !content) return loading(previewLabel);
  if (manifest.profile === 'pdf') {
    return (
      // The viewer owns its own scroll region so it can mount only the pages in
      // view, which needs a bounded box to scroll inside.
      <div className="flex h-full min-h-0 w-full flex-col">
        {notices}
        {lacksNotice ?? <DocumentLacksNotice lacks={manifest} />}
        <div className="min-h-0 flex-1">
          <ClioPdfPreview bytes={content} fit={fit} name={pdfName ?? manifest.name} />
        </div>
      </div>
    );
  }
  if (manifest.profile === 'markdown' && text !== undefined) {
    return (
      <DocumentPlaceContext.Provider
        value={manifest.path ? { workspaceId: manifest.workspace_id, path: manifest.path } : undefined}
      >
        <FileReadView name={manifest.name} content={text} format="markdown" />
      </DocumentPlaceContext.Provider>
    );
  }
  if (manifest.profile === 'html-static' && text !== undefined) {
    return (
      <HtmlFileInBrowser
        artifactId={manifest.artifact_id}
        content={text}
        name={manifest.name}
        openOnShow
      />
    );
  }
  if (manifest.profile === 'latex' && text !== undefined) {
    return (
      <CodeBlock className="h-full overflow-auto" code={text} data-comment-text="source" language="latex" showLineNumbers />
    );
  }
  if (!directProfiles.has(manifest.profile)) {
    if (fallback) return fallback;
    return (
      <ResourceUnavailable
        label={t`Preview unavailable`}
        detail={t`PDF previews are not supported for this ${ph({ type: profileLabel(manifest) })}.`}
      />
    );
  }
  return fallback;
}

/** The server could not make a PDF because its document runtime is missing or still preparing. */
function renditionUnavailable(error: unknown): boolean {
  return (
    error instanceof TransportError &&
    (error.code === 'rendition_unavailable' || error.status === 501)
  );
}

function profileLabel(manifest?: DocumentManifest) {
  if (!manifest) return t`Document`;
  const labels: Partial<Record<DocumentManifest['profile'], string>> = {
    markdown: t`Markdown document`,
    pdf: t`PDF document`,
    latex: t`LaTeX document`,
    'html-static': t`Static HTML document`,
    'ooxml-word': t`Word document`,
    'ooxml-sheet': t`Excel workbook`,
    'ooxml-slides': t`PowerPoint deck`,
    'odf-text': t`OpenDocument text`,
    'odf-sheet': t`OpenDocument spreadsheet`,
    'odf-slides': t`OpenDocument presentation`,
    'old-word': t`Older Word document`,
    'old-sheet': t`Older Excel workbook`,
    'old-slides': t`Older PowerPoint deck`,
  };
  if (manifest.mime_type === 'application/rtf') return t`RTF document`;
  return labels[manifest.profile] ?? t`Document`;
}

/**
 * What the document workspace offers the shared comment session (comments plan, modes table).
 * `manifest` is what is shown (an Office file's PDF rendition); `source` is the version the
 * comments are about, which the server resolves on its rendition (comments plan, rule 3).
 */
function documentCommentSurface(
  artifact: Artifact,
  manifest?: DocumentManifest,
  source: DocumentManifest | undefined = manifest,
): CommentSurface {
  if (!manifest || manifest.profile === 'html-static') {
    // HTML takes its comments in the shared browser, where it runs. Until the version is known the session takes no marks (its toggle stays hidden), but
    // it is rendered so the workspace keeps its place in the tree when the manifest loads.
    return {
      title: artifact.name,
      modes: ['text'],
      defaultMode: 'text',
      destination: {
        kind: 'artifact',
        sessionId: artifact.session_id,
        artifactId: '',
        version: 0,
        sha256: '',
      },
    };
  }
  const modes: CommentSurface['modes'][number][] = [];
  if (manifest.anchors.includes('text-quote') || manifest.anchors.includes('pdf-quad'))
    modes.push('text');
  // A LaTeX paper's PDF pane takes regions, like a PDF.
  if (
    manifest.anchors.includes('region') &&
    (manifest.profile === 'pdf' || manifest.profile === 'latex')
  )
    modes.push('region');
  return {
    title: artifactDisplayName(artifact),
    modes: modes.length ? modes : ['text'],
    defaultMode: modes[0] ?? 'text',
    destination: {
      kind: 'artifact',
      sessionId: artifact.session_id,
      artifactId: (source ?? manifest).artifact_id,
      version: (source ?? manifest).version,
      sha256: (source ?? manifest).sha256,
    },
  };
}

function withComments(
  surface: CommentSurface,
  threadList: ReactNode,
  node: ReactNode,
  onOpenVersion?: (target: CommentTarget) => void,
) {
  return (
    <CommentSessionProvider onOpenVersion={onOpenVersion} surface={surface} threadList={threadList}>
      {node}
    </CommentSessionProvider>
  );
}
