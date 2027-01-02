import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { TransportError } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileTextIcon } from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@lingui/core/macro';
import {
  useDocumentPreparation,
  usePreparationRefetchInterval,
} from '@/hooks/use-document-preparation';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { converterMissing, renditionFailure } from '@/lib/document-rendition';
import { preparationExportNote } from '@/lib/managed-packages-preparation';
import { queryKeys } from '@/lib/query-keys';
import { VIEWER_BYTES_GC_TIME_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { DocumentLacksNotice } from './document-lacks-notice';
import { documentPdfFileName } from './document-pdf';
import { PREPARING_PDF_EXPORT } from './document-open-menu';
import { type FileViewerAction, useFileViewerActions } from '@clio/view-kit/a2ui/file-viewer-action-context';
import { DocumentPreparationState } from './managed-packages-progress';
import { CopyLossesNotice, MakeCopyNotice } from './modern-copy-notice';
import { ClioPdfPreview } from './pdf-preview';
import { RenditionFailureState } from './rendition-failure-state';
import { downloadBytes } from '@clio/view-kit/a2ui/surface-export';

/**
 * An Office file opened outside a conversation: the service renders the workspace file's
 * bytes to PDF without making an artifact, and the PDF shows here. Opening asks again, and
 * the service reuses the PDF while the bytes are unchanged. While the document tools
 * prepare in the background this waits calmly and opens the PDF by itself.
 */
export function WorkspaceOfficePreview({
  workspaceId,
  path,
  size,
  fit,
  loading,
  fallback,
  unavailable,
}: {
  workspaceId: string;
  path: string;
  /** A changed size means changed bytes: ask for a fresh preview. */
  size?: number;
  fit: 'page' | 'width';
  loading: ReactNode;
  /** The file as any file with no viewer: a format the service cannot render. */
  fallback: ReactNode;
  /** The service has no document runtime to render with. */
  unavailable: ReactNode;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const refetchInterval = usePreparationRefetchInterval();
  const queryClient = useQueryClient();
  const previewKey = queryKeys.key('workspace-file-preview', scope, workspaceId, path, size);
  const preview = useQuery({
    queryKey: previewKey,
    queryFn: ({ signal }) => repository.createWorkspaceFilePreview(workspaceId, path, { signal }),
    retry: false,
    // The person is back from installing a font: the answer says whether it helps.
    refetchOnWindowFocus: (query) => (query.state.data?.missing_characters.length ? 'always' : false),
    refetchOnReconnect: false,
    refetchInterval,
  });
  const preparation = useDocumentPreparation(preview);
  const contentUrl = preview.data?.content_url;
  const pdf = useQuery({
    // The URL names the source bytes, which have another PDF once it was made again.
    queryKey: queryKeys.key(
      'workspace-file-preview-pdf',
      scope,
      workspaceId,
      path,
      contentUrl,
      preview.data?.pdf_sha256,
    ),
    queryFn: ({ signal }) =>
      repository.workspaceFilePreviewContent({ content_url: contentUrl! }, signal),
    enabled: Boolean(contentUrl),
    staleTime: Infinity,
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });
  const renderAgain = useMutation({
    mutationFn: () => repository.createWorkspaceFilePreview(workspaceId, path, { again: true }),
    onSuccess: (made) => queryClient.setQueryData(previewKey, made),
    onError: (error: Error) => toast.error(renditionFailure(error).title),
  });
  const code = preview.error instanceof TransportError ? preview.error.code : undefined;
  const unsupported = code === 'rendition_unsupported';
  const noConverter = converterMissing(preview.error);
  const runtimeMissing = !preparation && !noConverter && code === 'rendition_unavailable';
  const { mutate: savePdf, isPending: saving } = useMutation({
    mutationFn: async () => {
      if (!pdf.data) return;
      downloadBytes(pdf.data, 'application/pdf', documentPdfFileName(path));
    },
  });
  const actions = useMemo<FileViewerAction[]>(() => {
    if (unsupported) return [];
    if (pdf.data)
      return [
        {
          kind: 'download',
          label: 'PDF',
          icon: FileTextIcon,
          pending: saving,
          onSelect: () => savePdf(),
        },
      ];
    if (preparation || noConverter || runtimeMissing)
      return [
        {
          ...PREPARING_PDF_EXPORT,
          pending: false,
          description: preparation
            ? preparationExportNote(preparation)
            : noConverter
              ? t`The document converter is missing`
              : t`Needs the document runtime`,
        },
      ];
    return [PREPARING_PDF_EXPORT];
  }, [unsupported, pdf.data, saving, savePdf, preparation, noConverter, runtimeMissing]);
  useFileViewerActions(actions);

  if (preparation)
    return (
      <DocumentPreparationState onRetry={() => void preview.refetch()} preparation={preparation} />
    );
  if (unsupported) return fallback;
  if (runtimeMissing) return unavailable;
  const error = preview.error ?? pdf.error;
  if (error && !preview.isFetching && !pdf.isFetching)
    return (
      <RenditionFailureState
        error={error}
        onRetry={() => void (preview.error ? preview.refetch() : pdf.refetch())}
      />
    );
  if (!pdf.data) return loading;
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {preview.data?.copy_source ? (
        <MakeCopyNotice path={preview.data.copy_source} workspaceId={workspaceId} />
      ) : null}
      {preview.data ? (
        <CopyLossesNotice
          losses={preview.data.not_carried_over}
          madeFrom={preview.data.made_from}
        />
      ) : null}
      {preview.data ? (
        <DocumentLacksNotice
          lacks={preview.data}
          onRenderAgain={() => renderAgain.mutate()}
          rendering={renderAgain.isPending}
        />
      ) : null}
      <div className="min-h-0 flex-1">
        <ClioPdfPreview bytes={pdf.data} fit={fit} name={documentPdfFileName(path)} />
      </div>
    </div>
  );
}
