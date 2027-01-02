import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FileTextIcon } from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@lingui/core/macro';
import {
  useFileViewerActions,
  type FileViewerAction,
} from '@clio/view-kit/a2ui/file-viewer-action-context';
import { downloadBytes } from '@clio/view-kit/a2ui/surface-export';
import { useRepository } from '@/hooks/use-repository';
import { lacksSummary, renditionFailure } from '@/lib/document-rendition';
import { documentPdfFileName } from './document-pdf';

/** The text formats the service prints without a conversation; a paper has its own build. */
const PRINTED = /\.(?:md|markdown|html?)$/iu;

/**
 * Export to PDF of a workspace's Markdown or HTML file, beside the file's own download. The
 * service prints it when asked and uses a PDF again while nothing in it has changed, so each
 * export asks.
 */
export function useWorkspacePdfExport(workspaceId: string, path: string): void {
  const repository = useRepository();
  const printed = PRINTED.test(path);
  const { mutate, isPending } = useMutation({
    mutationFn: async () => {
      const preview = await repository.createWorkspaceFilePreview(workspaceId, path);
      const bytes = await repository.workspaceFilePreviewContent(preview);
      downloadBytes(bytes, 'application/pdf', documentPdfFileName(path));
      return preview;
    },
    onSuccess: (preview) => {
      const lacks = lacksSummary(preview);
      if (lacks) toast.warning(lacks);
    },
    onError: (error: Error) => {
      const { title, detail } = renditionFailure(error);
      toast.error(t`${title}. ${detail}`);
    },
  });
  const actions = useMemo<FileViewerAction[]>(
    () =>
      printed
        ? [
            {
              kind: 'download',
              label: 'PDF',
              icon: FileTextIcon,
              pending: isPending,
              onSelect: () => mutate(),
            },
          ]
        : [],
    [isPending, mutate, printed],
  );
  useFileViewerActions(actions);
}
