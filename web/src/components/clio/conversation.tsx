import { cn } from '@clio/view-kit/react/cn';
import type { QueryKey } from '@tanstack/react-query';
import { SessionJobRowsProvider } from '@/hooks/use-job-snapshots';
import { useQueryFetching } from '@/lib/query-notify';
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { TranscriptDisclosureContext } from './transcript-disclosure-context';
import { GitBranchIcon } from 'lucide-react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { ConversationEmptyState } from '@/components/ai-elements/conversation';
import {
  EarlierMessagesRow,
  LaterMessagesRow,
  TranscriptLoadError,
  TranscriptLoading,
  TRANSCRIPT_CONTROL_LANE_PX,
  TRANSCRIPT_SYNC_REVEAL_MS,
  TranscriptControlLane,
  TranscriptSyncOverlay,
} from './transcript-inline-states';
import { useHeldFlag } from './use-held-flag';
import { useDialogReturnHost } from '@clio/view-kit/a2ui/dialog-aside-store';
import type { ConversationDisplayMode } from '@/providers/conversation-display-provider';
import { useAppearancePreferences } from '@/providers/appearance-provider';
import {
  DeferredA2UISurface,
  VirtualizedA2uiCaptureBridge,
} from './conversation-message-blocks';
import { ServerSurfaceRefusalRow } from './server-surface-refusal-row';
import {
  collectA2uiSurfaceOwnership,
  isDiscardedOrPreservedA2uiSurface,
} from '@/lib/a2ui/rewind-guard';
import { useServerSurfaceRefusals } from '@/lib/a2ui/server-surface-refusals';
import { ClioCompactionProgress } from './conversation-summarization';
import { ClioTurnPreparation } from './turn-preparation';
import { ClioTurnWaitFeedback } from './turn-wait-feedback';
import { SessionResponseFeedback } from './goal-check-feedback';
import { placeCompactions } from './conversation-compaction-placement';
import { replyRecoveryPoints } from './reply-failure';
import { turnSignInProvider } from '@/lib/turn-sign-in-provider';
import { conversationModelBoundaries } from './conversation-model-boundaries';
import { TranscriptMessagesContext } from './transcript-messages-context';
import { ConversationForkCheckpoint } from './conversation-fork-checkpoint';
import { useSurfaceQuestionNavigation } from './use-surface-question-navigation';
import { ClioTranscriptMinimap } from './transcript-minimap';
import { useAttentionHighlights } from '@/hooks/use-attention-highlights';
import type { ClioConversationProps } from './conversation-types';
import {
  foldA2UIRevisionBlocks,
  conversationResponseContinuity,
  isHarnessContinuationMessage,
  isProjectionOnlyA2UIMessage,
  isProjectedQuestionResumeEnvelope,
  mcpAppResponsesForMessages,
  projectA2UIActionMessages,
  surfaceAwaitsPendingResponse,
} from './conversation-message-projection';
import { PresentationNavigation, usePresentationNavigation } from './presentation-navigation';
import { TranscriptDisclosures } from './transcript-disclosures';
import { useTranscriptAutoscroll } from './use-transcript-autoscroll';
import { useConversationColumn } from './use-conversation-column';
import { useMcpAppLiveSet } from './mcp-app-live-set';
import { useTranscriptJumpLane } from './use-transcript-jump-lane';
import { useTranscriptSearchFocus } from './use-transcript-search-focus';
import { useVirtualizedRowsOverflow } from './use-virtualized-rows-overflow';
import {
  useTranscriptReadingPosition,
  useTranscriptWidth,
  type TranscriptReadingAnchor,
} from './use-transcript-reading-position';
import {
  ActiveMessageIndexStore,
  TranscriptScrollContext,
  createTranscriptScrollController,
} from './transcript-scroll-context';

const VIRTUALIZATION_THRESHOLD = 30;
/**
 * Virtualize even shorter transcripts once their total markdown text is large
 * (for example a 30-message 1.3 MB session), so the initial commit only mounts
 * visible rows instead of parsing every message synchronously.
 */
const VIRTUALIZATION_TEXT_CHARS = 24_000;
const ESTIMATED_ROW_PX = 180;
/** The spec's `.tr` top padding: the first message never sits against the top bar. */
const TRANSCRIPT_TOP_INSET_PX = 28;
/** The spec's `.tr` bottom padding: the last row ends with a clear gap above the composer. */
const TRANSCRIPT_BOTTOM_INSET_PX = 32;
export type { ClioConversationProps, ConversationMessageRowProps } from './conversation-types';

import { ConversationMessageRow } from './conversation-message-row';
import { placeDeliveredFeedback } from './conversation-feedback';
import { canGroupUserMessages } from './conversation-user-group';
import { placeHarnessInjections } from './conversation-injection-placement';
import { resumedReplies } from './conversation-resumed-replies';
import {
  foldSubagentReturns,
  placeContinuedActivity,
  liveActivityIterationId,
} from './conversation-activity-placement';
import { t } from '@lingui/core/macro';

function hasLargeTranscriptText(messages: ClioConversationProps['messages']): boolean {
  let chars = 0;
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'text' || block.type === 'reasoning') {
        chars += block.text.length;
        if (chars >= VIRTUALIZATION_TEXT_CHARS) return true;
      }
    }
  }
  return false;
}

/** Within this distance of the top, a paged transcript reads its next older page. */
const EARLIER_LOAD_THRESHOLD_PX = 600;

export function ClioConversation(props: ClioConversationProps) {
  const inRouter = useInRouterContext();
  const navigation = usePresentationNavigation(props);
  const effectiveSessionId = props.sessionId ?? props.messages[0]?.session_id;
  return (
    <PresentationNavigation.Provider value={navigation}>
      <SessionJobRowsProvider sessionId={effectiveSessionId}>
        <TranscriptDisclosures sessionId={effectiveSessionId}>
          <TranscriptMessagesContext.Provider value={props.messages}>
            {inRouter ? <RoutedConversationBody {...props} /> : <ConversationBody {...props} />}
          </TranscriptMessagesContext.Provider>
        </TranscriptDisclosures>
      </SessionJobRowsProvider>
    </PresentationNavigation.Provider>
  );
}

/** A real history catch-up that has run for a second; routine polls stay silent. */
function useTranscriptSyncing(loading?: boolean, catchUp?: boolean, queryKey?: QueryKey) {
  const fetching = useQueryFetching(queryKey, Boolean(catchUp));
  return useHeldFlag(Boolean(loading || (catchUp && fetching)), TRANSCRIPT_SYNC_REVEAL_MS);
}

/**
 * The lane above the composer, shown while the reader is away from the latest
 * message or a dialog waits aside. A history refresh never mounts the lane; it
 * shows in the lane only when the lane is already there.
 */
function TranscriptControls({
  bottomInset,
  catchUp,
  loading,
  onJump,
  queryKey,
  returnTo,
}: {
  bottomInset?: number;
  catchUp?: boolean;
  loading?: boolean;
  onJump?: () => void;
  queryKey?: QueryKey;
  returnTo?: string;
}) {
  const syncing = useTranscriptSyncing(loading, catchUp, queryKey);
  return (
    <TranscriptControlLane
      bottomInset={bottomInset}
      onJump={onJump}
      returnTo={returnTo}
      syncing={syncing}
    />
  );
}

/** Without the lane, a long catch-up floats quietly on the side and takes no space. */
function TranscriptSyncStatus({
  catchUp,
  loading,
  queryKey,
}: {
  catchUp?: boolean;
  loading?: boolean;
  queryKey?: QueryKey;
}) {
  const syncing = useTranscriptSyncing(loading, catchUp, queryKey);
  return syncing ? <TranscriptSyncOverlay /> : null;
}
const TranscriptMinimapHost = memo(function TranscriptMinimapHost({
  activeIndexStore,
  ...props
}: Omit<ComponentProps<typeof ClioTranscriptMinimap>, 'activeIndex'> & {
  activeIndexStore: ActiveMessageIndexStore;
}) {
  const activeIndex = useSyncExternalStore(activeIndexStore.subscribe, activeIndexStore.get);
  return <ClioTranscriptMinimap activeIndex={activeIndex} {...props} />;
});

function RoutedConversationBody(props: ClioConversationProps) {
  const location = useLocation();
  return <ConversationBody {...props} searchHash={location.hash} searchKey={location.key} />;
}

function ConversationBody({
  messages: sourceMessages,
  loading,
  loadingQueryKey,
  catchUpSyncing,
  awaitingFirstPage,
  error,
  onReload,
  earlier,
  later,
  authoritativeActiveSurfaces = false,
  bottomInset = 0,
  compactions,
  preparation,
  searchHash,
  searchKey,
  ...entities
}: ClioConversationProps & { searchHash?: string; searchKey?: string }) {
  const mcpAppResponses = useMemo(
    () => mcpAppResponsesForMessages(sourceMessages),
    [sourceMessages],
  );
  const projectedMessages = useMemo(
    () =>
      foldSubagentReturns(
        foldA2UIRevisionBlocks(
          projectA2UIActionMessages(
            sourceMessages.filter(
              (message) =>
                !isProjectionOnlyA2UIMessage(message) &&
                !isHarnessContinuationMessage(message) &&
                !isProjectedQuestionResumeEnvelope(message, entities.interactions),
            ),
          ),
        ),
      ),
    [entities.interactions, sourceMessages],
  );
  const { messages, feedback } = useMemo(
    () => placeDeliveredFeedback(projectedMessages),
    [projectedMessages],
  );
  const responseContinuity = useMemo(
    () => conversationResponseContinuity(messages, entities.tools, entities.processes),
    [messages, entities.tools, entities.processes],
  );
  const injectionPlacement = useMemo(() => placeHarnessInjections(messages), [messages]);
  const resumed = useMemo(() => resumedReplies(messages), [messages]);
  const compactionPlacement = useMemo(
    () => placeCompactions(compactions ?? [], messages),
    [compactions, messages],
  );
  const modelBoundaries = useMemo(() => conversationModelBoundaries(messages), [messages]);
  const replyRecovery = useMemo(() => replyRecoveryPoints(messages), [messages]);
  const { conversationWidth } = useAppearancePreferences();
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef<number | null>(null);
  const [transcriptScroll] = useState(() => createTranscriptScrollController(scrollRef));
  useEffect(() => () => transcriptScroll.dispose(), [transcriptScroll]);
  const [activeIndexStore] = useState(() => new ActiveMessageIndexStore());
  useEffect(() => () => activeIndexStore.dispose(), [activeIndexStore]);
  const setActiveMessageIndex = activeIndexStore.set;
  const disclosure = useContext(TranscriptDisclosureContext);
  const revealDisclosure = disclosure?.setOpen;
  const initialScrollComplete = useRef(false);
  const autoscroll = useTranscriptAutoscroll(scrollRef);
  const { followingRef, scrollToBottom, disengage } = autoscroll;
  const readingAnchorRef = useRef<TranscriptReadingAnchor | null>(null);
  const [turnDisplayModes, setTurnDisplayModes] = useState<Record<string, ConversationDisplayMode>>(
    {},
  );
  const setTurnDisplayMode = useCallback((messageId: string, mode: ConversationDisplayMode) => {
    setTurnDisplayModes((current) =>
      current[messageId] === mode ? current : { ...current, [messageId]: mode },
    );
  }, []);
  const displayModeHandlers = useMemo(() => {
    const map = new Map<string, (mode: ConversationDisplayMode) => void>();
    for (const message of messages) {
      map.set(message.id, (mode: ConversationDisplayMode) => setTurnDisplayMode(message.id, mode));
    }
    return map;
  }, [messages, setTurnDisplayMode]);
  const activityPlacement = useMemo(
    () =>
      placeContinuedActivity(
        messages,
        responseContinuity.continuations,
        entities.tools,
        entities.tasks,
        feedback,
        injectionPlacement.before,
        new Set([
          ...modelBoundaries.keys(),
          ...Object.keys(turnDisplayModes).filter((id) => turnDisplayModes[id] === 'full'),
          ...compactionPlacement.byMessage.keys(),
        ]),
      ),
    [
      messages,
      responseContinuity,
      entities.tools,
      entities.tasks,
      feedback,
      injectionPlacement,
      modelBoundaries,
      turnDisplayModes,
      compactionPlacement,
    ],
  );
  const referencedSurfaceRowIndices = useMemo(() => {
    const map = new Map<string, number[]>();
    messages.forEach((message, index) => {
      for (const block of message.blocks) {
        if (block.type !== 'a2ui') continue;
        const rows = map.get(block.surface_id);
        if (rows) rows.push(index);
        else map.set(block.surface_id, [index]);
      }
    });
    return map;
  }, [messages]);
  const referencedSurfaceIds = useMemo(
    () => new Set(referencedSurfaceRowIndices.keys()),
    [referencedSurfaceRowIndices],
  );
  // Show each provider's sign-in card once in the transcript, on its latest failure.
  const lastSignInMessageByProvider = useMemo(() => {
    const latest = new Map<string, string>();
    for (const message of messages) {
      const provider = turnSignInProvider(message.error_info);
      if (provider) latest.set(provider.id, message.id);
    }
    return latest;
  }, [messages]);
  // A reopened session that is already waiting has no turn.started event yet;
  // its run is the latest prompt's, as currentTurnAssistantMessages assumes.
  const sessionLive = ['running', 'queued', 'waiting_permission', 'waiting_user'].includes(
    preparation?.sessionState ?? '',
  );
  const latestPromptIndex = messages.findLastIndex((message) => message.role === 'user');
  const latestPrompt = latestPromptIndex >= 0 ? messages[latestPromptIndex] : undefined;
  const activeRunId = sessionLive
    ? (preparation?.activeTurnId ?? latestPrompt?.run_id ?? latestPrompt?.turn_id)
    : undefined;
  const liveActivityId = useMemo(
    () =>
      liveActivityIterationId({
        messages,
        activeTurnId: preparation?.activeTurnId,
        sessionState: preparation?.sessionState,
        presentations: activityPlacement,
        tools: entities.tools,
        tasks: entities.tasks,
        feedback,
        injections: injectionPlacement.before,
      }),
    [
      messages,
      preparation?.activeTurnId,
      preparation?.sessionState,
      activityPlacement,
      entities.tools,
      entities.tasks,
      feedback,
      injectionPlacement.before,
    ],
  );
  useMcpAppLiveSet(
    entities.sessionId,
    messages,
    entities.mcpAppRepository,
    !loading && !awaitingFirstPage,
  );
  const surfaceOwnership = useMemo(
    () => collectA2uiSurfaceOwnership(sourceMessages, entities.sessionId),
    [entities.sessionId, sourceMessages],
  );
  const completeTranscript = !earlier?.hasEarlier;
  const detachedSurfaces = useMemo(
    () =>
      Object.values(entities.surfaces)
        .filter((surface) => {
          if (referencedSurfaceIds.has(surface.id)) return false;
          // The pending-response tray renders a surface awaiting the user's
          // answer; a detached copy here would mount the same surface twice.
          if (surfaceAwaitsPendingResponse(entities.interactions, surface.id)) return false;
          if (authoritativeActiveSurfaces) {
            return surface.state !== 'deleted';
          }
          // Legacy servers without `scope=active`: filter preserved
          // rewind-audit carriers (`msg_a2ui_preserved_*`) and raw durable
          // snapshots referencing deleted original messages.
          return (
            !isDiscardedOrPreservedA2uiSurface(surface, surfaceOwnership, {
              completeTranscript,
            }) &&
            !(surface.message_id && !surfaceOwnership.activeMessageIds.has(surface.message_id))
          );
        })
        .sort((left, right) => left.revision - right.revision),
    [
      authoritativeActiveSurfaces,
      completeTranscript,
      entities.interactions,
      entities.surfaces,
      referencedSurfaceIds,
      surfaceOwnership,
    ],
  );
  const surfaceRefusals = useServerSurfaceRefusals(entities.sessionId);
  const activeRunIndex = activeRunId
    ? messages.findLastIndex(
        (message) =>
          message.role !== 'user' &&
          (message.run_id === activeRunId || message.turn_id === activeRunId),
      )
    : -1;
  const activeStreamingIndex = messages.findLastIndex((message) =>
    message.blocks.some(
      (block) => (block.type === 'text' || block.type === 'reasoning') && block.streaming,
    ),
  );
  const activeStreamingMessageId = messages[activeStreamingIndex]?.id;
  const activeActivityIndex = activeStreamingMessageId
    ? messages.findIndex((message) =>
        activityPlacement
          .get(message.id)
          ?.iterations.some((iteration) =>
            iteration.id.startsWith(`${activeStreamingMessageId}:iteration:`),
          ),
      )
    : -1;
  // A paged or text-heavy transcript mounts only its visible tail instead of
  // laying out the whole first page. Latched so loading the last older page
  // does not switch every row back into the document flow.
  const [paged, setPaged] = useState(Boolean(earlier?.hasEarlier));
  if (earlier?.hasEarlier && !paged) setPaged(true);
  const [largeTranscript, setLargeTranscript] = useState(
    () => messages.length >= VIRTUALIZATION_THRESHOLD || hasLargeTranscriptText(messages),
  );
  if (!largeTranscript && (messages.length >= VIRTUALIZATION_THRESHOLD || hasLargeTranscriptText(messages))) {
    setLargeTranscript(true);
  }
  const virtualized = largeTranscript || paged;
  // oxlint-disable-next-line react/incompatible-library -- TanStack owns these functions.
  const virtualizer = useVirtualizer({
    count: messages.length,
    // Attach once rows exist, starting from the estimated tail, so the first
    // rows mounted are the ones the initial scroll-to-end reveals.
    enabled: messages.length > 0,
    initialOffset: () => Math.max(0, messages.length * ESTIMATED_ROW_PX - window.innerHeight),
    initialRect: { width: 0, height: window.innerHeight },
    // Height corrections can scroll during commit; let React batch the range
    // update instead of trying to flush another render inside that commit.
    useFlushSync: false,
    estimateSize: () => ESTIMATED_ROW_PX,
    getItemKey: useCallback((index: number) => messages[index]?.id ?? index, [messages]),
    paddingStart: TRANSCRIPT_TOP_INSET_PX,
    getScrollElement: () => scrollRef.current,
    overscan: 5,
    rangeExtractor: useCallback(
      (range) => {
        const indexes = defaultRangeExtractor(range);
        for (const index of [activeStreamingIndex, activeActivityIndex, activeRunIndex]) {
          if (index >= 0 && !indexes.includes(index)) indexes.push(index);
        }
        const anchor = readingAnchorRef.current;
        // Persisted history may prepend rows after a live message was selected.
        // Its durable identity remains authoritative when its index changes.
        const anchorIndex = anchor
          ? messages.findIndex((message) => `message-${message.id}` === anchor.id)
          : -1;
        if (anchorIndex >= 0 && !indexes.includes(anchorIndex)) {
          indexes.push(anchorIndex);
          indexes.sort((left, right) => left - right);
        }
        return indexes.sort((left, right) => left - right);
      },
      [activeActivityIndex, activeRunIndex, activeStreamingIndex, messages],
    ),
  });
  const virtualRows = virtualizer.getVirtualItems();
  const virtualizerRef = useRef(virtualizer);
  virtualizerRef.current = virtualizer;
  const getMountedRowIndices = useCallback(
    () => virtualizerRef.current.getVirtualItems().map((row) => row.index),
    [],
  );
  const firstVirtualRow = virtualRows[0];
  const lastVirtualRow = virtualRows.at(-1);
  const virtualRangeKey = `${firstVirtualRow?.index ?? -1}:${firstVirtualRow?.start ?? -1}:${lastVirtualRow?.index ?? -1}:${lastVirtualRow?.end ?? -1}`;

  const { messagesContainerRef, virtualizedRowsOverflow } = useVirtualizedRowsOverflow({
    messageCount: messages.length,
    virtualized,
    virtualizer,
    virtualRangeKey,
  });

  const {
    scrollIntentVersionRef,
    captureReadingAnchor,
    captureVirtualReadingAnchor,
    markUserScrollIntent,
  } = useTranscriptReadingPosition({
    messageCount: messages.length,
    setActiveMessageIndex,
    scrollRef,
    pinnedToBottomRef: followingRef,
    readingAnchorRef,
    transcriptScroll,
    virtualized,
    virtualizer,
    virtualRangeKey,
  });

  const onAutoscroll = autoscroll.onScroll;
  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    onAutoscroll();
    const prevTop = lastScrollTopRef.current;
    const nextTop = element.scrollTop;
    lastScrollTopRef.current = nextTop;
    if (
      !followingRef.current ||
      (prevTop !== null && Math.abs(nextTop - prevTop) >= 120)
    ) {
      transcriptScroll.markScrolling();
    }
    // Reaching the top of a paged transcript reads its next older page, once
    // the reader has disengaged from following the bottom (never on initial
    // mount before scroll-to-bottom settles).
    if (
      !followingRef.current &&
      earlier?.hasEarlier &&
      !earlier.loading &&
      !earlier.error &&
      nextTop < EARLIER_LOAD_THRESHOLD_PX
    )
      earlier.load();
    // Reaching the bottom of a scrolled-back window refetches the next newer evicted page.
    if (
      later?.hasLater &&
      !later.loading &&
      !later.error &&
      element.scrollHeight - nextTop - element.clientHeight < EARLIER_LOAD_THRESHOLD_PX
    )
      later.load();
    if (followingRef.current) {
      readingAnchorRef.current = null;
      setActiveMessageIndex(messages.length - 1);
      return;
    }
    const firstVisible = virtualizer.getVirtualItems().find((item) => item.end >= nextTop);
    if (firstVisible) setActiveMessageIndex(firstVisible.index);
    // Layout scrolls after expanding a disclosure must retain its exact row.
    // New wheel/key/pointer navigation clears the anchor before this handler.
    if (!readingAnchorRef.current?.disclosure) {
      const visibleMessage = firstVisible ? messages[firstVisible.index] : undefined;
      if (virtualized && firstVisible && visibleMessage) {
        captureVirtualReadingAnchor(
          firstVisible.index,
          visibleMessage.id,
          firstVisible.start - nextTop,
        );
      } else {
        captureReadingAnchor();
      }
    }
  }, [
    messages,
    virtualized,
    virtualizer,
    captureReadingAnchor,
    captureVirtualReadingAnchor,
    onAutoscroll,
    followingRef,
    earlier,
    later,
    setActiveMessageIndex,
    transcriptScroll,
  ]);

  const jumpToMessage = useCallback(
    (index: number) => {
      const message = messages[index];
      if (!message) return;
      markUserScrollIntent();
      // A message landmark is a reading position, not a claim that the reader
      // reached the end of that message. This matters for a single tall turn,
      // such as a compaction summary: its only message is also the latest one,
      // but jumping to it must still move to the row's beginning.
      disengage();
      setActiveMessageIndex(index);
      if (virtualized) virtualizer.scrollToIndex(index, { align: 'start' });
      else document.getElementById(`message-${message.id}`)?.scrollIntoView({ block: 'start' });
      window.requestAnimationFrame(() => {
        document.getElementById(`message-${message.id}`)?.focus({ preventScroll: true });
      });
    },
    [disengage, markUserScrollIntent, messages, setActiveMessageIndex, virtualized, virtualizer],
  );

  useAttentionHighlights(
    scrollRef,
    entities.attentionData,
    messages,
    entities.tools,
    entities.attentionView,
  );
  useSurfaceQuestionNavigation({
    messages,
    sessionId: entities.sessionId,
    scrollRef,
    virtualized,
    virtualizer,
    markUserScrollIntent,
    disengage,
    revealActivity: disclosure?.revealActivity,
    tools: entities.tools,
    subagents: entities.subagents,
    later,
  });

  const conversationViewportWidth = useTranscriptWidth({
    virtualized,
    scrollRef,
    messagesContainerRef,
    pinnedToBottomRef: followingRef,
    readingAnchorRef,
    scrollIntentVersionRef,
    virtualizer,
  });
  const minimapVisible = conversationViewportWidth >= 760;
  // Grow only into the unused margin, leaving a gap before the transcript column.
  const minimapMarkerWidth = Math.min(
    56,
    Math.max(
      24,
      (conversationViewportWidth - (conversationWidth === 'wide' ? 1152 : 896)) / 2 - 12,
    ),
  );
  useConversationColumn(scrollRef, conversationWidth === 'wide' ? 1152 : 896);

  useLayoutEffect(() => {
    if (initialScrollComplete.current || messages.length === 0) return;
    initialScrollComplete.current = true;
    if (virtualized) {
      setActiveMessageIndex(messages.length - 1);
      virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
    } else scrollToBottom('instant');
  }, [messages.length, scrollToBottom, setActiveMessageIndex, virtualized, virtualizer]);

  useTranscriptSearchFocus({
    messages,
    virtualized,
    virtualizer,
    scrollRef,
    engaged: autoscroll.engaged,
    followingRef,
    markUserScrollIntent,
    disengage,
    revealDisclosure,
    revealActivity: disclosure?.revealActivity,
    clearActivityReveal: disclosure?.clearActivityReveal,
    tools: entities.tools,
    subagents: entities.subagents,
    activityPlacement,
    earlier,
    later,
    searchHash,
    searchKey,
    setTurnDisplayMode,
  });

  // Streamed deltas and a changed composer inset follow before paint while
  // engaged; the autoscroll hook's ResizeObserver catches later layout growth.
  useLayoutEffect(() => {
    if (followingRef.current && messages.length > 0) scrollToBottom('instant');
  }, [bottomInset, messages, scrollToBottom, followingRef]);

  const { jumpVisible, holdPress } = useTranscriptJumpLane({
    engaged: autoscroll.engaged,
    adrift: autoscroll.adrift,
    scrollable: autoscroll.scrollable,
    hasMessages: messages.length > 0,
    scrollRef,
    captureReadingAnchor,
  });
  const effectiveJumpVisible = jumpVisible || Boolean(later?.hasLater);
  const handleJumpToLatest = useCallback(() => {
    if (later?.hasLater) {
      void later.jumpToLatest().then(() => autoscroll.engage());
      return;
    }
    autoscroll.engage();
  }, [autoscroll, later]);
  // A dialog that stepped aside for a page waits in the lane, clear of the
  // composer, whatever the conversation shows (a surface alone included).
  const returnTo = useDialogReturnHost();
  const laneShown = (messages.length > 0 && effectiveJumpVisible) || returnTo !== undefined;

  // An empty list is only "no messages" once the transcript actually arrived.
  // A load error outranks everything, including a running turn's preparation.
  const turnStarting =
    preparation?.sessionState === 'queued' || preparation?.sessionState === 'running';
  const emptyFetching = useQueryFetching(loadingQueryKey, messages.length === 0);
  const hasEarlierActivity = Boolean(
    earlier && (earlier.hasEarlier || earlier.loading || earlier.error),
  );
  const emptyTranscript =
    messages.length > 0 || hasEarlierActivity
      ? null
      : error
        ? 'error'
        : awaitingFirstPage || ((loading || emptyFetching) && !turnStarting)
          ? 'loading'
          : turnStarting
            ? 'preparing'
            : 'empty';

  return (
    <TranscriptScrollContext.Provider value={transcriptScroll}>
      <div className="relative h-full min-h-0">
        {messages.length > 0 ? (
          <TranscriptMinimapHost
            activeIndexStore={activeIndexStore}
            attention={entities.attentionData}
            messages={messages}
            markedMessageIds={entities.markedMessageIds}
            markingMessageId={entities.markingMessageId}
            onMarkMessage={entities.onMarkMessage}
            onJump={jumpToMessage}
            visible={minimapVisible}
            maxMarkerWidth={minimapMarkerWidth}
          />
        ) : null}
      {/* `overflow-anchor: none`: the virtualizer and the autoscroll hook own
          scroll position here. With the browser's own scroll anchoring on, it
          picked an anchor near the bottom and, each time the virtualizer
          re-positioned rows, silently moved the reader back to the bottom right
          after they scrolled up, even on a finished conversation. */}
      <div
        aria-label={t`Conversation`}
        className={cn(
          // A column so the control lane rests at the foot of a short
          // transcript; its rows keep their own heights rather than shrinking.
          'clio-scrollbar flex h-full flex-col overflow-y-auto overscroll-contain [overflow-anchor:none] *:shrink-0',
          !minimapVisible && 'pl-3',
        )}
        data-minimap-visible={minimapVisible || undefined}
        onKeyDown={(event) => {
          const target = event.target as HTMLElement;
          if (['Enter', ' '].includes(event.key) && target.closest('button[aria-expanded]')) {
            markUserScrollIntent();
            disengage();
            captureReadingAnchor(target);
          }
          const ownsKey = target.closest(
            'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"], [role="tablist"], [role="radiogroup"]',
          );
          if (
            !event.defaultPrevented &&
            !ownsKey &&
            !(event.key === ' ' && target.closest('button, [role="button"]')) &&
            ['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp', ' '].includes(event.key)
          ) {
            // Native navigation keys also scroll when a plain transcript
            // button has focus. That reading intent must survive a resize.
            markUserScrollIntent();
            autoscroll.onScrollKey(event);
          }
        }}
        onScroll={handleScroll}
        onPointerDown={(event) => {
          const disclosure =
            event.target instanceof Element ? event.target.closest('button[aria-expanded]') : null;
          if (disclosure) {
            if (autoscroll.engaged) {
              holdPress(disclosure);
            }
            markUserScrollIntent();
            disengage();
            // A streaming row can finish before a native scroll event fires.
            // Keep the visible reader anchor mounted through that transition.
            captureReadingAnchor(disclosure);
          }
          if (event.target === event.currentTarget) markUserScrollIntent();
          autoscroll.onPointerDown(event);
        }}
        onTouchStart={autoscroll.onTouchStart}
        onTouchMove={(event) => {
          markUserScrollIntent();
          autoscroll.onTouchMove(event);
        }}
        onTouchEnd={autoscroll.onTouchEnd}
        onTouchCancel={autoscroll.onTouchEnd}
        onWheel={(event) => {
          markUserScrollIntent();
          autoscroll.onWheel(event);
        }}
        ref={scrollRef}
        role="log"
        style={{
          paddingBottom: bottomInset + TRANSCRIPT_BOTTOM_INSET_PX,
          scrollPaddingBottom:
            bottomInset +
            TRANSCRIPT_BOTTOM_INSET_PX +
            (laneShown ? TRANSCRIPT_CONTROL_LANE_PX : 0),
        }}
        tabIndex={0}
      >
        {messages.length > 0 && !laneShown ? (
          <TranscriptSyncStatus
            catchUp={catchUpSyncing}
            loading={loading}
            queryKey={loadingQueryKey}
          />
        ) : null}
        {emptyTranscript === 'error' && error ? (
          <TranscriptLoadError error={error} onRetry={onReload} />
        ) : emptyTranscript === 'loading' ? (
          <TranscriptLoading />
        ) : emptyTranscript === 'preparing' ? null : emptyTranscript === 'empty' ? (
          <>
            {entities.forkOrigin?.message_count === 0 ? (
              <div className="mx-auto w-full max-w-4xl px-(--conversation-gutter)">
                <ConversationForkCheckpoint
                  origin={entities.forkOrigin}
                  workspaceId={entities.workspaceId}
                />
              </div>
            ) : null}
            <ConversationEmptyState
              className="h-full"
              description={t`Send a message to begin. Live reasoning, tools, approvals, and artifacts will stay in causal order here.`}
              icon={<GitBranchIcon className="size-7" />}
              title={t`This conversation has no messages`}
            />
          </>
        ) : (
          <>
            {earlier && (earlier.hasEarlier || earlier.loading || earlier.error) ? (
              <EarlierMessagesRow
                className={conversationWidth === 'wide' ? 'max-w-6xl' : 'max-w-4xl'}
                earlier={earlier}
              />
            ) : null}
            <div
              ref={(node) => {
                autoscroll.observeContent(node);
                messagesContainerRef.current = node;
              }}
              data-slot="transcript-column"
              className={`${virtualized ? 'relative' : ''} mx-auto w-full ${conversationWidth === 'wide' ? 'max-w-6xl' : 'max-w-4xl'}`}
              style={
                virtualized
                  ? { height: virtualizer.getTotalSize() + virtualizedRowsOverflow }
                  : { paddingTop: TRANSCRIPT_TOP_INSET_PX }
              }
            >
              {(virtualized
                ? virtualRows.map((virtualRow) => ({
                    index: virtualRow.index,
                    start: virtualRow.start,
                  }))
                : messages.map((_, index) => ({ index, start: undefined }))
              ).map(({ index, start }) => {
                const message = messages[index];
                if (!message) return null;
                const signIn = turnSignInProvider(message.error_info);
                const showSignInCard =
                  !signIn || lastSignInMessageByProvider.get(signIn.id) === message.id;
                return (
                  <ConversationMessageRow
                    showSignInCard={showSignInCard}
                    liveActivityId={liveActivityId}
                    feedbackMessages={feedback.get(message.id)}
                    injectionMessages={injectionPlacement.before.get(message.id)}
                    injectionsGrouped={injectionPlacement.grouped.has(message.id)}
                    responseContinued={responseContinuity.continued.has(message.id)}
                    responseContinuation={responseContinuity.continuations.has(message.id)}
                    resumedBy={resumed.get(message.id)}
                    userContinuation={
                      canGroupUserMessages(messages[index - 1], message) &&
                      !modelBoundaries.has(message.id)
                    }
                    userContinued={Boolean(
                      messages[index + 1] &&
                        canGroupUserMessages(message, messages[index + 1]) &&
                        !modelBoundaries.has(messages[index + 1].id),
                    )}
                    turnPresentation={activityPlacement.get(message.id)}
                    active={
                      sessionLive &&
                      (activeRunId
                        ? message.run_id === activeRunId || message.turn_id === activeRunId
                        : message.role === 'assistant' &&
                          !message.completed_at &&
                          !message.stop_reason &&
                          index > latestPromptIndex)
                    }
                    {...entities}
                    displayMode={turnDisplayModes[message.id] ?? 'chain'}
                    index={index}
                    key={message.id}
                    measureElement={virtualizer.measureElement}
                    message={message}
                    mcpAppResponse={mcpAppResponses.get(message.id)}
                    messageCompactions={compactionPlacement.byMessage.get(message.id)}
                    modelBoundary={modelBoundaries.get(message.id)}
                    replyRecovery={replyRecovery.get(message.id)}
                    onDisplayModeChange={
                      displayModeHandlers.get(message.id) ??
                      ((mode) => setTurnDisplayMode(message.id, mode))
                    }
                    recent={index >= messages.length - 2}
                    start={start}
                    virtualized={virtualized}
                  />
                );
              })}
            </div>
            {later && (later.hasLater || later.loading || later.error) ? (
              <LaterMessagesRow
                className={conversationWidth === 'wide' ? 'max-w-6xl' : 'max-w-4xl'}
                later={later}
              />
            ) : null}
          </>
        )}
        {detachedSurfaces.length > 0 || surfaceRefusals.length > 0 ? (
          <div
            ref={autoscroll.observeContent}
            className={`mx-auto w-full px-(--conversation-gutter) pb-4 ${conversationWidth === 'wide' ? 'max-w-6xl' : 'max-w-4xl'}`}
            data-slot="trailing-surfaces"
          >
            {/* The message column: a view lines up with the turn's file cards. */}
            <div className="grid w-full min-w-0 gap-4">
              {detachedSurfaces.map((surface) => (
                <DeferredA2UISurface
                  actionLifecycle={entities.actionLifecycles?.[surface.id]}
                  key={surface.id}
                  surface={surface}
                />
              ))}
              {surfaceRefusals.map((refusal) => (
                <ServerSurfaceRefusalRow key={refusal.id} refusal={refusal} />
              ))}
            </div>
          </div>
        ) : null}
        {virtualized ? (
          <VirtualizedA2uiCaptureBridge
            actionLifecycles={entities.actionLifecycles}
            getMountedRowIndices={getMountedRowIndices}
            interactions={entities.interactions}
            referencedSurfaceRowIndices={referencedSurfaceRowIndices}
            scrollContainerRef={scrollRef}
            surfaces={entities.surfaces}
          />
        ) : null}
        {preparation && emptyTranscript !== 'error' && emptyTranscript !== 'loading' ? (
          <div
            className={`mx-auto w-full px-(--conversation-gutter) ${conversationWidth === 'wide' ? 'max-w-6xl' : 'max-w-4xl'}`}
            ref={autoscroll.observeContent}
          >
            <ClioTurnPreparation {...preparation} messages={sourceMessages} />
            <SessionResponseFeedback sessionId={entities.sessionId}>
              <ClioTurnWaitFeedback
                {...preparation}
                messages={sourceMessages}
                tools={entities.tools}
                tasks={entities.tasks}
                subagents={entities.subagents}
                awaitingUser={entities.interactions?.some(
                  (interaction) => interaction.status === 'pending',
                )}
              />
            </SessionResponseFeedback>
          </div>
        ) : null}
        {compactionPlacement.trailing.length > 0 ? (
          <div
            className={`mx-auto grid w-full gap-3 px-(--conversation-gutter) pb-4 ${conversationWidth === 'wide' ? 'max-w-6xl' : 'max-w-4xl'}`}
            data-slot="trailing-compactions"
            ref={autoscroll.observeContent}
          >
            {compactionPlacement.trailing.map((compaction) => (
              <ClioCompactionProgress compaction={compaction} key={compaction.compaction_id} />
            ))}
          </div>
        ) : null}
      </div>
      {laneShown ? (
        <TranscriptControls
          bottomInset={bottomInset}
          catchUp={catchUpSyncing}
          loading={loading}
          onJump={messages.length > 0 && effectiveJumpVisible ? handleJumpToLatest : undefined}
          queryKey={loadingQueryKey}
          returnTo={returnTo}
        />
      ) : null}
    </div>
    </TranscriptScrollContext.Provider>
  );
}
