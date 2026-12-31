import { BotIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { Button } from '@clio/view-kit/react/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@clio/view-kit/react/dialog';
import { useSessionAgent } from '@/hooks/use-session-agent';
import { DIALOG_FULL_WINDOW_LAYOUT } from '@clio/view-kit/react/dialog-sheet';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { useLiveStore } from '@/store/live-store';
import { AgentCompositionView } from './agent-composition-view';
import { SessionSettingsView } from './session-settings-view';
import { t } from '@lingui/core/macro';

/**
 * A conversation's agent in a window: what it is made of first, then the settings of this
 * conversation. Side by side where there is room, one column under the other in a narrow
 * window, and the whole screen on a phone. Before the first message it holds `draft`, the
 * new conversation's agent.
 */
export function AgentWindow({
  open,
  onOpenChange,
  sessionId,
  workspaceId,
  draft,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  workspaceId?: string;
  draft?: ReactNode;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        className={cn(
          'top-1/2 flex h-[min(52rem,calc(100dvh-3rem))] w-[min(68rem,calc(100%-2rem))] max-w-none -translate-y-1/2 flex-col gap-0 overflow-hidden p-0 sm:max-w-none',
          !sessionId && 'w-[min(36rem,calc(100%-2rem))]',
          DIALOG_FULL_WINDOW_LAYOUT,
        )}
        data-agent-window=""
        showCloseButton={false}
      >
        <header className="flex min-h-12 shrink-0 items-center gap-2.5 border-b border-border py-1.5 pr-2.5 pl-4">
          <BotIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <DialogTitle className="min-w-0 flex-1 font-sans text-[0.875rem] leading-snug font-semibold">
            {t`Agent`}
          </DialogTitle>
          <DialogPrimitive.Close asChild>
            <Button
              aria-label={t`Close`}
              className="shrink-0 text-muted-foreground"
              size="icon"
              variant="ghost"
            >
              <CloseIcon aria-hidden="true" />
            </Button>
          </DialogPrimitive.Close>
        </header>
        <DialogDescription className="sr-only">
          {sessionId
            ? t`What this conversation’s agent is made of, and the settings of this conversation.`
            : t`What the new conversation’s agent is made of.`}
        </DialogDescription>
        {sessionId ? (
          <ConversationAgent key={sessionId} sessionId={sessionId} workspaceId={workspaceId} />
        ) : (
          (draft ?? (
            <p className="p-6 text-sm text-muted-foreground">
              {t`The conversation's agent appears after you send your first message.`}
            </p>
          ))
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConversationAgent({
  sessionId,
  workspaceId,
}: {
  sessionId: string;
  workspaceId?: string;
}) {
  // The header's chip can show another conversation's agent; its settings follow.
  const [selected, setSelected] = useState<string>();
  const known = useLiveStore((state) => Boolean(selected && state.entities.sessions[selected]));
  const shown = selected && known ? selected : sessionId;
  const resolution = useSessionAgent(shown).agent.data?.resolution;
  return (
    <div className="@container/agent-window flex min-h-0 flex-1 flex-col">
      <div className="clio-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto @3xl/agent-window:grid @3xl/agent-window:grid-cols-[minmax(20rem,5fr)_minmax(0,7fr)] @3xl/agent-window:overflow-hidden">
        <AgentCompositionView
          onSelectSession={setSelected}
          selectedSessionId={shown}
          sessionId={sessionId}
          workspaceId={workspaceId}
        />
        <div className="clio-scrollbar @container/agent-settings min-h-0 min-w-0 border-t border-border @3xl/agent-window:overflow-y-auto @3xl/agent-window:border-t-0 @3xl/agent-window:border-l">
          <SessionSettingsView key={shown} resolution={resolution} sessionId={shown} />
        </div>
      </div>
    </div>
  );
}
