import type { CommentTarget } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { MessagesSquareIcon } from 'lucide-react';
import { t } from '@lingui/core/macro';
import { Button } from '@clio/view-kit/react/button';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { commentThreadsKey } from './comment-session';
import { CommentThreadList } from './comment-thread-list';
import { CommentThreadsPopover } from './comment-threads-popover';
import { FrameCommentsPortal, FrameCommentsUnavailable } from './frame-comments';
import { useInFrameComments } from './frame-comments-slot';

/**
 * The comments a file has from its conversations, where it is open outside any: to read, each with
 * the way to its conversation. A new one needs a conversation to go to.
 */
export function CommentsElsewhere({ target }: { target?: CommentTarget | null }) {
  const inFrame = useInFrameComments();
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const artifactId = target?.artifact_id ?? '';
  const threads = useQuery({
    queryKey: commentThreadsKey(scope, artifactId, ''),
    queryFn: ({ signal }) => repository.commentThreads(artifactId, '', signal),
    enabled: Boolean(artifactId),
    retry: false,
  });
  const count = threads.data?.threads.length ?? 0;
  if (!target || (!count && !threads.isError))
    return inFrame ? (
      <FrameCommentsPortal>
        <FrameCommentsUnavailable reason={t`Open a conversation to comment`} />
      </FrameCommentsPortal>
    ) : null;
  const list = <CommentThreadList artifactId={artifactId} sessionId="" version={target.version} />;
  return inFrame ? (
    <FrameCommentsPortal>
      <CommentThreadsPopover
        align="end"
        inBar
        trigger={
          <IconButton
            className="[&_svg]:size-3.5"
            count={count}
            icon={<MessagesSquareIcon aria-hidden="true" />}
            label={t`Comments`}
          />
        }
      >
        {list}
      </CommentThreadsPopover>
    </FrameCommentsPortal>
  ) : (
    <div className="absolute top-2 left-2 z-20 rounded-md bg-background/90 p-0.5 shadow-sm">
      <CommentThreadsPopover
        align="start"
        trigger={
          <Button size="sm" variant="ghost">
            <MessagesSquareIcon aria-hidden="true" />
            {t`Comments`}
          </Button>
        }
      >
        {list}
      </CommentThreadsPopover>
    </div>
  );
}
