import type { ClioRepository, Message, Session } from '@clio/core/v3';
import { EyeIcon, MessageSquareQuoteIcon, QuoteIcon, SendIcon } from 'lucide-react';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Button } from '@clio/view-kit/react/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import {
  resolveTranscriptRecoveryState,
  useLiveSessionTranscript,
} from '@/hooks/use-live-session-transcript';
import { connectionIdentityKey } from '@/lib/connection-scope';
import type { AgentAnswerTextSelection } from '@/lib/selection-actions';
import { isSessionActive } from '@/lib/session-state';
import { useConnectionSettings } from '@/providers/connection-provider';
import { RepositoryOverride } from '@/providers/repository-override-context';
import { ClioConversation } from './conversation';
import { ClioStatus } from '@clio/view-kit/react/status';
import { TranscriptRecoveryAlert } from './transcript-inline-states';
import { t } from '@lingui/core/macro';

export interface ClioMoreDetailsPanelProps {
  workspaceId: string;
  side?: Session;
  selection?: AgentAnswerTextSelection;
  opening: boolean;
  onAsk: (text: string, expectedSideId?: string) => Promise<boolean | void>;
  onClose: () => void;
  /** Attach an aside answer to the main composer as a quote. */
  onAddToChat: (text: string) => void;
}

const overrideConnectionIds = new WeakMap<ClioRepository, number>();
let nextOverrideConnectionId = 0;

function overrideConnectionId(repository: ClioRepository): number {
  let id = overrideConnectionIds.get(repository);
  if (id === undefined) {
    id = ++nextOverrideConnectionId;
    overrideConnectionIds.set(repository, id);
  }
  return id;
}

/** An answer's final prose: its last text block (earlier ones narrate the work). */
function answerText(message: Message): string {
  const texts = message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : []));
  return (texts.at(-1) ?? '').trim();
}

/**
 * The "More details" side panel: a read-only side conversation about a
 * selected passage. It shows only what was asked and answered in the aside
 * (the copied parent history it reasons over is not repeated), accepts
 * follow-up questions, and offers the latest answer to the main chat. Nothing
 * here reaches the main transcript unless the person adds it.
 */
export function ClioMoreDetailsPanel({
  workspaceId,
  side,
  selection,
  opening,
  onAsk,
  onClose,
  onAddToChat,
}: ClioMoreDetailsPanelProps) {
  const override = useContext(RepositoryOverride);
  const { settings } = useConnectionSettings();
  const connectionKey = override
    ? `override:${overrideConnectionId(override)}`
    : `connection:${connectionIdentityKey(settings)}`;
  const activeAsideKey = side
    ? JSON.stringify([connectionKey, workspaceId, side.id, side.created_at])
    : undefined;

  const [trackedAsideKey, setTrackedAsideKey] = useState<string | undefined>(activeAsideKey);
  const [draftState, setDraftState] = useState<{ key: string; text: string } | null>(null);
  const [askingKey, setAskingKey] = useState<string | null>(null);
  const [askError, setAskError] = useState<{ key: string; message: string } | null>(null);
  if (trackedAsideKey !== activeAsideKey) {
    setTrackedAsideKey(activeAsideKey);
    setDraftState(null);
    setAskingKey(null);
    setAskError(null);
  }
  const activeAsideKeyRef = useRef<string | undefined>(activeAsideKey);
  const mountedRef = useRef(true);
  const inFlightAskRef = useRef<{ token: number; asideKey: string } | null>(null);
  const askTokenRef = useRef(0);
  useLayoutEffect(() => {
    activeAsideKeyRef.current = activeAsideKey;
    askTokenRef.current += 1;
    inFlightAskRef.current = null;
  }, [activeAsideKey]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeAsideKeyRef.current = undefined;
      askTokenRef.current += 1;
      inFlightAskRef.current = null;
    };
  }, []);
  const { entities, messages, transcript, earlier, history, isReloading, reload } =
    useLiveSessionTranscript(workspaceId, side?.id, 'aside');
  // The aside carries the parent's history as context; its own exchange is
  // what was created after it opened.
  const exchange = useMemo(
    () => (side ? messages.filter((message) => message.created_at >= side.created_at) : []),
    [messages, side],
  );
  // Older pages only until the aside's own start; the parent history before it is not shown.
  const exchangeEarlier =
    side && earlier && (messages[0]?.created_at ?? '') >= side.created_at ? earlier : undefined;
  // A turn is live in the aside: follow-ups wait for it (the service runs one
  // turn per session), and the header says so.
  const answering = Boolean(
    side && isSessionActive(entities.sessions[side.id]?.state ?? 'completed'),
  );
  const draft = activeAsideKey && draftState?.key === activeAsideKey ? draftState.text : '';
  const asking = Boolean(activeAsideKey && askingKey === activeAsideKey);
  const visibleAskError =
    activeAsideKey && askError?.key === activeAsideKey ? askError.message : undefined;
  const canAsk = Boolean(side && !asking && !answering && draft.trim());
  const recovery = resolveTranscriptRecoveryState({
    active: Boolean(side),
    history,
    isReloading,
    transcriptError: transcript.error?.message,
    hasMessages: exchange.length > 0,
  });
  const recoveryIncomplete = Boolean(
    side &&
      (isReloading || transcript.error || entities.stream === 'reconnecting' || recovery.hasGap),
  );
  const handleReload = () => reload();
  const latestAnswer = [...exchange].reverse().find((message) => message.role === 'assistant');
  const latestAnswerText = latestAnswer ? answerText(latestAnswer) : '';
  const open = Boolean(selection);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const targetSideId = side?.id;
    const targetAsideKey = activeAsideKey;
    const sentDraft = draft;
    const text = sentDraft.trim();
    if (!targetSideId || !targetAsideKey || !text || answering) return;
    if (inFlightAskRef.current?.asideKey === targetAsideKey) return;

    const token = ++askTokenRef.current;
    inFlightAskRef.current = { token, asideKey: targetAsideKey };
    setAskingKey(targetAsideKey);
    setAskError((current) => (current?.key === targetAsideKey ? null : current));
    try {
      const sent = await onAsk(text, targetSideId);
      if (
        sent === false ||
        askTokenRef.current !== token ||
        activeAsideKeyRef.current !== targetAsideKey
      ) {
        return;
      }
      setDraftState((current) =>
        current && current.key === targetAsideKey && current.text === sentDraft ? null : current,
      );
    } catch (error) {
      if (askTokenRef.current !== token || activeAsideKeyRef.current !== targetAsideKey) return;
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : t`The service rejected it.`;
      setAskError({ key: targetAsideKey, message });
    } finally {
      if (inFlightAskRef.current?.token === token) {
        inFlightAskRef.current = null;
      }
      if (mountedRef.current) {
        setAskingKey((current) =>
          askTokenRef.current === token && current === targetAsideKey ? null : current,
        );
      }
    }
  };

  return (
    // Non-modal: the conversation stays readable and selectable beside the
    // panel; only the close button (or Escape) dismisses it.
    <Sheet modal={false} onOpenChange={(next) => (next ? undefined : onClose())} open={open}>
      <SheetContent
        className="gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
        onInteractOutside={(event) => event.preventDefault()}
        side="right"
      >
        <SheetHeader className="border-b pr-12">
          <div className="flex items-center gap-2">
            <SheetTitle>{t`More details`}</SheetTitle>
            {answering ? <ClioStatus label={t`Answering`} value="running" /> : null}
          </div>
          <SheetDescription className="flex items-center gap-1.5 text-xs">
            <EyeIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {t`Read-only side conversation. It can read this session but never changes it.`}
          </SheetDescription>
        </SheetHeader>
        {selection ? (
          <div className="mx-4 mt-3 flex min-w-0 items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2">
            <QuoteIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="text-caption font-medium text-muted-foreground">{t`Selected text`}</p>
              <p className="line-clamp-3 break-words text-xs leading-5">{selection.text}</p>
            </div>
          </div>
        ) : null}
        <TranscriptRecoveryAlert
          className="mx-4 mt-3"
          isReloading={isReloading}
          onReload={handleReload}
          recovery={recovery}
        />
        <div className="min-h-0 flex-1" data-slot="more-details-conversation">
          {side ? (
            <ClioConversation
              actionLifecycles={entities.a2ui_action_lifecycles}
              artifacts={entities.artifacts}
              authoritativeActiveSurfaces={transcript.data?.scope === 'active'}
              earlier={exchangeEarlier}
              error={recovery.conversationError}
              loading={transcript.isPending}
              messages={exchange}
              onReload={handleReload}
              subagents={entities.subagents}
              surfaces={entities.surfaces}
              tasks={entities.tasks}
              tools={entities.tools}
              workspaceId={workspaceId}
            />
          ) : (
            <p className="p-6 text-center text-sm text-muted-foreground" role="status">
              {opening ? t`Opening a side conversation…` : t`The side conversation is not open.`}
            </p>
          )}
        </div>
        <form className="grid min-w-0 gap-2 border-t p-3" onSubmit={(event) => void submit(event)}>
          {visibleAskError ? (
            <p className="break-words text-xs text-destructive" role="alert">
              {visibleAskError}
            </p>
          ) : null}
          <Textarea
            aria-label={t`Ask a follow-up question`}
            className="min-h-16 min-w-0 w-full resize-none text-sm"
            disabled={!side}
            onChange={(event) => {
              if (!activeAsideKey) return;
              setDraftState({ key: activeAsideKey, text: event.target.value });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canAsk) event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={t`Ask a follow-up about this passage…`}
            value={draft}
          />
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <Button
              className="max-w-full"
              disabled={!latestAnswerText || answering || recoveryIncomplete}
              onClick={() => {
                if (!recoveryIncomplete && latestAnswerText) onAddToChat(latestAnswerText);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <MessageSquareQuoteIcon aria-hidden="true" />
              <span className="truncate">{t`Add answer to chat`}</span>
            </Button>
            <Button className="ml-auto shrink-0" disabled={!canAsk} size="sm" type="submit">
              <SendIcon aria-hidden="true" />
              {t`Ask`}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
