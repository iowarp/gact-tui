import type { Message } from '@clio/core/v3';
import type { ReactNode } from 'react';
import { formatClockTime, formatDateTime } from '@clio/view-kit/react/locale-format';
import { cn } from '@clio/view-kit/react/cn';
import { MessageReplyCard } from './message-reply-card';
import { replyDuration, replyModelIcon } from './message-reply-facts';
import { t } from '@lingui/core/macro';

/**
 * The 24px line under a finished answer: Failed or Stopped stays visible when
 * interrupted (unless an inline reply line above already names it); model,
 * duration, reply-details popover trigger, actions and clock time reveal on
 * hover/focus so raw telemetry never clutters every turn.
 * End-of-message facts come from the message, never the session's cumulative usage.
 */
export function MessageCompletionFooter({
  message,
  agentName,
  toolCount,
  failedToolCount = 0,
  children,
  active = false,
  outcomeShown = false,
}: {
  message: Message;
  agentName?: string;
  toolCount: number;
  failedToolCount?: number;
  children: ReactNode;
  active?: boolean;
  outcomeShown?: boolean;
}) {
  if (!completionFooterShown(message, active)) return null;
  const reason = message.stop_reason?.toLowerCase() ?? '';
  const failed = ['error', 'failed'].includes(reason);
  const interrupted = reason === 'cancelled' || reason === 'interrupted' || failed;
  const duration = replyDuration(message);
  const word = interrupted && !outcomeShown;
  const facts = Boolean(message.model || duration);
  // With nothing to say beyond the reply line's own outcome, the hover actions share
  // that line's row instead of leaving an empty one under it.
  const actionsOnly = outcomeShown && !word && !facts;
  const timestamp = message.completed_at ?? message.created_at;
  return (
    <div
      className={cn(
        // A narrow column wraps the facts part by part; each part moves to the next line whole.
        'mb-1.5 flex min-h-6 min-w-0 flex-wrap items-center gap-x-3 whitespace-nowrap text-label text-muted-foreground',
        actionsOnly && 'sm:pointer-events-none sm:-mt-[31px]',
      )}
      data-slot="message-completion-footer"
    >
      {word || facts || !outcomeShown ? (
        <MessageReplyCard
          agentName={agentName}
          counts={{ toolCount, failedToolCount }}
          message={message}
        >
          <button
            className={cn(
              'flex min-h-6 min-w-0 max-w-full flex-wrap items-center gap-x-3 rounded-[5px] py-0.5 text-left leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              !word &&
                'sm:pointer-events-none sm:opacity-0 sm:group-hover/reply:pointer-events-auto sm:group-hover/reply:opacity-100 sm:group-focus-within/reply:pointer-events-auto sm:group-focus-within/reply:opacity-100 sm:aria-expanded:pointer-events-auto sm:aria-expanded:opacity-100',
            )}
            data-slot="message-reply-meta"
            type="button"
          >
            {word ? (
              <span
                className={cn(
                  'shrink-0 font-medium',
                  failed ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {failed ? t`Failed` : t`Stopped`}
              </span>
            ) : null}
            {message.model ? (
              <span
                className="inline-flex min-w-0 max-w-full items-center gap-[5px] text-accent-foreground"
                data-slot="message-reply-model"
              >
                {replyModelIcon(message.model.provider_id)}
                <span className="min-w-0 [overflow-wrap:anywhere] whitespace-normal">
                  {message.model.model_id}
                </span>
              </span>
            ) : null}
            {duration ? <span className="shrink-0">{duration}</span> : null}
            {!word && !facts ? <span className="truncate">{t`Reply details`}</span> : null}
          </button>
        </MessageReplyCard>
      ) : null}
      <div
        className={cn(
          'pointer-events-auto ml-auto flex shrink-0 items-center gap-1',
          // Hover names the actions; a pressed one (a mark) stays in view. Touch shows all.
          // Opacity, not visibility: hidden actions stay focusable, so keyboard users
          // reach them and a closing dialog can return focus to its trigger.
          'sm:pointer-events-none sm:opacity-0 sm:group-hover/reply:pointer-events-auto sm:group-hover/reply:opacity-100 sm:group-focus-within/reply:pointer-events-auto sm:group-focus-within/reply:opacity-100 sm:has-[[aria-expanded=true]]:pointer-events-auto sm:has-[[aria-expanded=true]]:opacity-100 sm:has-[[aria-pressed=true]]:pointer-events-auto sm:has-[[aria-pressed=true]]:opacity-100',
        )}
        data-slot="message-actions"
      >
        {children}
        <time className="ml-2 shrink-0" dateTime={timestamp} data-hint={formatDateTime(timestamp)}>
          {formatClockTime(timestamp)}
        </time>
      </div>
    </div>
  );
}

/** Whether a message has ended its response for the reader, so its footer belongs under it. */
// oxlint-disable-next-line react/only-export-components
export function completionFooterShown(message: Message, active = false): boolean {
  if (active || !(message.completed_at || message.stop_reason)) return false;
  const reason = message.stop_reason?.toLowerCase() ?? '';
  if (['cancelled', 'error', 'failed', 'interrupted'].includes(reason)) return true;
  // A recorded message boundary can be a question pause or a tool handoff.
  // Only an actual answer (or interruption) ends the response for the reader.
  return (
    ['end_turn', 'stop', 'completed'].includes(reason) &&
    message.blocks.some(
      (block) => block.type === 'text' && block.channel !== 'next_thought' && block.text.trim(),
    )
  );
}
