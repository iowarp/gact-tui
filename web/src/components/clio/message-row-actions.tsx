import type { Message } from '@clio/core/v3';
import { BookmarkIcon, CopyIcon, LoaderCircleIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CloseIcon, RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { copyText } from '@clio/view-kit/react/clipboard';
import { isClioCoder, sessionExternalAgentMeta } from '@/lib/external-agents';
import { canDeferHoverControls, WIDE_HOVER_DEFERRAL } from '@/lib/hover-deferral';
import { cn } from '@clio/view-kit/react/cn';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { answerRevisions } from './answer-revisions';
import type { ConversationMessageRowProps } from './conversation-types';
import { MemoryUsedAction } from './memory-used-action';
import { ClioMessageHistoryActions } from './message-history-actions';
import { EditMessageAction } from './message-edit';
import { MessageMarkButton } from './message-mark-button';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ResponseRating } from './response-rating';
import { TranscriptContentPicker } from './transcript-content-picker';
import { t } from '@lingui/core/macro';

type MessageRowActionEntities = Pick<
  ConversationMessageRowProps,
  | 'cancellablePendingMessageIds'
  | 'cancellingPendingMessageId'
  | 'forkingMessageId'
  | 'markedMessageIds'
  | 'markingMessageId'
  | 'onCancelPendingSteer'
  | 'onForkFromMessage'
  | 'onMarkMessage'
  | 'onRetryMessage'
  | 'onEditMessage'
  | 'editUnavailable'
  | 'onRewindToMessage'
  | 'onRestoreCheckpoint'
  | 'pendingMessageIds'
  | 'retryingMessageId'
  | 'rewindingMessageId'
>;

function copyMessage(message: Message) {
  // A hook's revision replaces the answer it revised; copy what is shown.
  const revised = answerRevisions(message.blocks);
  void copyText(
    message.blocks
      .flatMap((block) => (block.type === 'text' && !revised.has(block.id) ? [block.text] : []))
      .join('\n'),
  );
}

/**
 * Withdraws a queued prompt. It stays beside the prompt's Queued badge, outside the
 * hover-only actions, so it is always in view.
 */
export function PendingCancelButton({
  message,
  entities,
}: {
  message: Message;
  entities: MessageRowActionEntities;
}) {
  const cancelling = entities.cancellingPendingMessageId === message.id;
  if (
    message.role !== 'user' ||
    !entities.pendingMessageIds?.has(message.id) ||
    !entities.cancellablePendingMessageIds?.has(message.id)
  )
    return null;
  return (
    <TooltipProvider>
      <IconButton
        disabled={cancelling || !entities.onCancelPendingSteer}
        icon={
          cancelling ? (
            <LoaderCircleIcon aria-hidden="true" className="motion-safe:animate-spin" />
          ) : (
            <CloseIcon aria-hidden="true" />
          )
        }
        label={cancelling ? t`Cancelling pending message` : t`Cancel pending message`}
        onClick={() => void entities.onCancelPendingSteer?.(message.id)}
        size="sm"
        type="button"
      />
    </TooltipProvider>
  );
}

/**
 * Hover-only actions mount once the pointer or focus first enters their
 * message, so a long transcript does not carry every row's hidden buttons (and
 * their per-message rating reads). Devices without hover, windows narrower than
 * `sm` (where the actions always show), and `keep` (a marked message, a visible
 * retry) mount them at once; narrowing the window later mounts them too.
 */
export function DeferredMessageActions({
  children,
  keep,
}: {
  children: ReactNode;
  keep?: boolean;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [armed, setArmed] = useState(() => !canDeferHoverControls(WIDE_HOVER_DEFERRAL));
  useEffect(() => {
    if (armed || keep) return;
    const row = anchor.current?.closest('[data-message-id]');
    if (!row) {
      setArmed(true);
      return;
    }
    const arm = () => setArmed(true);
    const media = window.matchMedia?.(WIDE_HOVER_DEFERRAL);
    const onMedia = () => {
      if (!media?.matches) arm();
    };
    row.addEventListener('pointerenter', arm);
    row.addEventListener('focusin', arm);
    media?.addEventListener?.('change', onMedia);
    return () => {
      row.removeEventListener('pointerenter', arm);
      row.removeEventListener('focusin', arm);
      media?.removeEventListener?.('change', onMedia);
    };
  }, [armed, keep]);
  return armed || keep ? children : <span ref={anchor} hidden />;
}

/**
 * A message's icon actions in reading order. An answer carries retry, what it
 * used, rating, mark, fork, rewind and copy; a prompt carries mark, edit and copy.
 */
export function MessageRowActions({
  message,
  active = false,
  canRetry = false,
  entities,
  className,
}: {
  message: Message;
  active?: boolean;
  canRetry?: boolean;
  entities: MessageRowActionEntities;
  className?: string;
}) {
  const assistant = message.role === 'assistant';
  const restore = entities.onRestoreCheckpoint;
  const peer = assistant && restore ? sessionExternalAgentMeta(message.metadata) : null;
  const checkpoint = isClioCoder(peer) ? peer?.checkpoint : undefined;
  const retrying = entities.retryingMessageId === message.id;
  const marked = entities.markedMessageIds?.has(message.id) ?? false;
  return (
    <TooltipProvider>
      <div
        className={cn('flex shrink-0 items-center gap-0.5', className)}
        data-slot="message-row-actions"
      >
        {canRetry ? (
          <IconButton
            disabled={retrying || !entities.onRetryMessage}
            icon={
              retrying ? (
                <LoaderCircleIcon aria-hidden="true" className="motion-safe:animate-spin" />
              ) : (
                <RetryIcon aria-hidden="true" />
              )
            }
            label={retrying ? t`Retrying response` : t`Retry response`}
            onClick={() => void entities.onRetryMessage?.(message.id)}
            size="sm"
            type="button"
          />
        ) : null}
        {assistant ? <MemoryUsedAction metadata={message.metadata} /> : null}
        {assistant ? (
          <TranscriptContentPicker sessionId={message.session_id} messageId={message.id} />
        ) : null}
        <ResponseRating message={message} active={active} />
        {entities.onMarkMessage ? (
          <MessageMarkButton
            marked={marked}
            pending={entities.markingMessageId !== undefined}
            onMark={(next) => entities.onMarkMessage!(message.id, next)}
          />
        ) : assistant && marked ? (
          <BookmarkIcon
            aria-label={t`Marked message`}
            className="mx-1 size-3.5 shrink-0 text-muted-foreground"
            fill="currentColor"
            role="img"
          />
        ) : null}
        {assistant ? (
          <ClioMessageHistoryActions
            checkpoint={
              checkpoint && restore
                ? { ...checkpoint, restore: (mode) => restore({ messageId: message.id, mode }) }
                : undefined
            }
            forking={entities.forkingMessageId === message.id}
            onFork={
              entities.onForkFromMessage
                ? () => entities.onForkFromMessage?.(message.id)
                : undefined
            }
            onRewind={
              entities.onRewindToMessage
                ? () => entities.onRewindToMessage?.(message.id)
                : undefined
            }
            rewinding={
              restore
                ? Boolean(entities.rewindingMessageId)
                : entities.rewindingMessageId === message.id
            }
          />
        ) : null}
        <EditMessageAction
          message={message}
          offered={Boolean(entities.onEditMessage) && !entities.pendingMessageIds?.has(message.id)}
          unavailable={entities.editUnavailable}
        />
        <IconButton
          icon={<CopyIcon aria-hidden="true" />}
          label={t`Copy message`}
          onClick={() => copyMessage(message)}
          size="sm"
          type="button"
        />
      </div>
    </TooltipProvider>
  );
}
