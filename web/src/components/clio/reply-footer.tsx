import type { Artifact } from '@clio/core/v3';
import { latestResponseArtifacts } from '@/lib/artifact-presentation';
import type { GroundedMessageSource } from '@/lib/grounded-message-sources';
import { lazyExport } from '@/lib/lazy-export';
import { cn } from '@/lib/utils';
import type { ClioArtifactAttachmentsProps } from './artifact-card';
import { GroundedSourcesList } from './grounded-message-response';

const ClioArtifactAttachments = lazyExport(() => import('./artifact-card'), 'ClioArtifactAttachments');

export interface ReplyFooterProps {
  artifacts?: readonly Artifact[];
  sources?: readonly GroundedMessageSource[];
  className?: string;
  defaultSourcesOpen?: boolean;
  onOpenArtifact?: ClioArtifactAttachmentsProps['onOpen'];
  onOpenMoreArtifacts?: ClioArtifactAttachmentsProps['onOpenMore'];
}

/**
 * Shared assistant reply footer (Direction B):
 * compact file chips first, closed sources disclosure below, always in UI sans.
 */
export function ReplyFooter({
  artifacts,
  sources,
  className,
  defaultSourcesOpen = false,
  onOpenArtifact,
  onOpenMoreArtifacts,
}: ReplyFooterProps) {
  const deliverables = artifacts?.length ? latestResponseArtifacts(artifacts) : [];
  const hasArtifacts = deliverables.length > 0;
  const hasSources = Boolean(sources?.length);
  if (!hasArtifacts && !hasSources) return null;

  return (
    <div
      className={cn('not-prose mt-1 flex w-full min-w-0 flex-col gap-1 font-sans', className)}
      data-slot="reply-footer"
    >
      {hasArtifacts ? (
        <ClioArtifactAttachments
          artifacts={deliverables}
          onOpen={onOpenArtifact}
          onOpenMore={onOpenMoreArtifacts}
        />
      ) : null}
      {hasSources && sources ? (
        <GroundedSourcesList defaultOpen={defaultSourcesOpen} sources={sources} />
      ) : null}
    </div>
  );
}
