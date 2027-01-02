import type { DocumentManifest } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { renditionFailure } from '@/lib/document-rendition';
import { queryKeys } from '@/lib/query-keys';
import { useCommentSession } from './comments/comment-session';
import { DocumentLacksNotice } from './document-lacks-notice';

/**
 * What the PDF of a conversation's document lacks. The PDF is kept, so whether a font came
 * since is asked when it is opened and when the person is back in this window. Rendered again,
 * the new PDF takes its place here and the comments on the document move to its pages.
 */
export function RenditionLacksNotice({
  pdf,
  sourceId,
  sessionId,
  scope,
  onRendered,
}: {
  pdf: DocumentManifest;
  /** The document the PDF was made from. */
  sourceId: string;
  sessionId: string;
  scope: string;
  onRendered: (pdf: DocumentManifest) => void;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const comments = useCommentSession();
  const now = useQuery({
    queryKey: queryKeys.key('document-manifest', scope, pdf.artifact_id),
    queryFn: ({ signal }) => repository.documentManifest(pdf.artifact_id, signal),
    enabled: pdf.missing_characters.length > 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  });
  const renderAgain = useMutation({
    mutationFn: async () => {
      let made = pdf;
      const render = async () => {
        const { artifact } = await repository.createDocumentRendition(sourceId, sessionId, {
          again: true,
        });
        made = artifact;
      };
      await (comments ? comments.carryMarks(render) : render());
      return made;
    },
    onSuccess: async (made) => {
      onRendered(made);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.key('document-manifest', scope, sourceId),
      });
    },
    onError: (error: Error) => {
      const { title, detail } = renditionFailure(error);
      toast.error(title, { description: detail });
    },
  });
  return (
    <DocumentLacksNotice
      lacks={now.data ?? pdf}
      onRenderAgain={() => renderAgain.mutate()}
      rendering={renderAgain.isPending}
    />
  );
}
