import type { Message } from '@clio/core/v3';
import { TimerIcon } from 'lucide-react';
import { lazy, Suspense, useState, type ReactElement } from 'react';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { useHasConnection } from '@/providers/connection-provider';
import { KeyValueGrid } from './primitives/key-value-grid';
import { replyUsedRows, type ReplyToolCounts } from './message-reply-facts';
import { t } from '@lingui/core/macro';

const TurnTimelineWindow = lazy(() =>
  import('./turn-timeline').then((module) => ({ default: module.TurnTimelineWindow })),
);

/**
 * "This reply used": the agent, model, behavior and usage behind one answer.
 * The card's content mounts only while it is open.
 */
export function MessageReplyCard({
  message,
  agentName,
  counts,
  children,
}: {
  message: Message;
  agentName?: string;
  counts: ReplyToolCounts;
  children: ReactElement;
}) {
  const [timeline, setTimeline] = useState(false);
  // An answer kept without its service (an export) has nobody to ask.
  const connected = useHasConnection();
  return (
    <>
      <HoverCard openDelay={350} closeDelay={120}>
        <HoverCardTrigger asChild>{children}</HoverCardTrigger>
        <HoverCardContent
          align="start"
          side="bottom"
          className="w-[min(340px,calc(100vw-24px))] px-1 py-1.5"
          data-slot="message-reply-card"
        >
          <ReplyUsedDetails message={message} agentName={agentName} counts={counts} />
          {connected ? (
            <>
              <div className="my-1 border-t border-border" role="separator" />
              <button
                className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-[5px] px-2 text-left text-menu outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() => setTimeline(true)}
                type="button"
              >
                <TimerIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                {t`Where the time went`}
              </button>
            </>
          ) : null}
        </HoverCardContent>
      </HoverCard>
      {timeline ? (
        <Suspense fallback={null}>
          <TurnTimelineWindow
            messageId={message.id}
            onOpenChange={setTimeline}
            open
            sessionId={message.session_id}
          />
        </Suspense>
      ) : null}
    </>
  );
}

function ReplyUsedDetails({
  message,
  agentName,
  counts,
}: {
  message: Message;
  agentName?: string;
  counts: ReplyToolCounts;
}) {
  const { setup, usage } = replyUsedRows(message, agentName, counts);
  return (
    <section aria-label={t`This reply used`}>
      <p className="px-2 pt-1 pb-1.5 text-caption text-muted-foreground">{t`This reply used`}</p>
      <KeyValueGrid variant="card" items={setup} />
      {usage.length ? (
        <>
          <div className="my-1 border-t border-border" role="separator" />
          <KeyValueGrid variant="card" items={usage} />
        </>
      ) : null}
    </section>
  );
}
