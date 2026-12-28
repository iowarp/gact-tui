import {
  createEntityState,
  isActiveWorkEntity,
  messageSnapshotCursors,
  parseSnapshotCursor,
  parseTimelineCursor,
  sessionMessageCursorKey,
  type EntityState,
  type Message,
  type TranscriptSnapshot,
  type TransportFrame,
  type TransportGap,
} from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ph, t } from '@lingui/core/macro';
import {
  dispatchA2uiVisualRequestFrame,
  notifyA2uiViewersReconnected,
} from '@/components/clio/a2ui-viewer-reporter';
import { recordById } from '@/lib/entities';
import { resetA2uiSessionProcessors } from '@/lib/a2ui/registry-store';
import {
  didSessionRewindOnReconcile,
  fetchActiveA2uiSurfacesSnapshot,
  frameResetsA2uiSession,
  mergePagedA2uiSurfaces,
  withResolvedActiveA2uiSurfaces,
} from '@/lib/a2ui/rewind-guard';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { STREAM_RECONNECT_BASE_MS, TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { FrameBatcher } from '@/lib/streaming/frame-batcher';
import { reduceFramesContained } from '@/lib/streaming/frame-reduction';
import {
  isCursorEpochResetGap,
  isRegressedTranscriptSnapshot,
  isReplayablePostGapFrame,
  MAX_GAP_OVERFLOW_RESYNCS,
  MAX_GAP_RECOVERY_ATTEMPTS,
  maxDeletedCursorForSession,
  missedPostGapOverflow,
  PostGapFrameBuffer,
  resolveStreamResumeCursor,
  type SessionCursorState,
} from '@/lib/streaming/gap-recovery';
import { abortableDelay, nextReconnectDelay, streamReconnectStep } from '@/lib/streaming/reconnect';
import { useConnectionSettings } from '@/providers/connection-provider';
import { MAX_RETAINED_FRAME_GAPS } from '@/store/live-store';
import type { EarlierMessages } from './use-earlier-messages';
import { useRepository } from './use-repository';

export type LiveTranscriptHistory =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'complete' }
  | { status: 'partial'; reason: 'tail' | 'stalled' | 'gap'; error?: string };

export interface TranscriptRecoveryState {
  hasGap: boolean;
  gapWarning: boolean;
  gapError?: string;
  transcriptError?: string;
  showAlert: boolean;
  conversationError?: string;
}

/**
 * Shared display state for secondary transcript recovery alerts so each panel
 * surfaces gaps or populated load errors without duplicating empty-state Retry.
 */
export function resolveTranscriptRecoveryState({
  active,
  history,
  isReloading,
  transcriptError,
  hasMessages,
}: {
  active: boolean;
  history: LiveTranscriptHistory;
  isReloading: boolean;
  transcriptError?: string;
  hasMessages: boolean;
}): TranscriptRecoveryState {
  const hasGap = history.status === 'partial' && history.reason === 'gap';
  const gapError = hasGap ? history.error : undefined;
  const gapWarning = Boolean(gapError) || (hasGap && !isReloading);
  const showAlert = Boolean(active && (gapWarning || (transcriptError && hasMessages)));
  return {
    hasGap,
    gapWarning,
    gapError,
    transcriptError,
    showAlert,
    conversationError: showAlert ? undefined : transcriptError,
  };
}

const MAX_RETAINED_GAPS = MAX_RETAINED_FRAME_GAPS;

interface AcceptedQuerySeed {
  key: string;
  snapshot?: TranscriptSnapshot;
  revision: number;
}

function resolveAcceptedQuerySeed(
  current: AcceptedQuerySeed,
  stateKey: string,
  rawSnapshot: TranscriptSnapshot | undefined,
  rawRevision: number,
  liveState: TranscriptState | undefined,
): AcceptedQuerySeed {
  if (current.key !== stateKey) {
    return { key: stateKey, snapshot: rawSnapshot, revision: rawRevision };
  }
  if (!rawSnapshot) {
    return current.snapshot === undefined && current.revision === 0
      ? current
      : { key: stateKey, snapshot: undefined, revision: 0 };
  }
  if (!current.snapshot) {
    return { key: stateKey, snapshot: rawSnapshot, revision: rawRevision };
  }
  if (current.snapshot === rawSnapshot && current.revision === rawRevision) {
    return current;
  }
  const recoveryInProgress = Boolean(
    liveState?.recoveryPending ||
      liveState?.recovering ||
      liveState?.gapError ||
      liveState?.entities.stream === 'gapped' ||
      (liveState?.entities.gaps.length ?? 0) > 0 ||
      (liveState?.entities.streamGaps ?? 0) > 0,
  );
  if (recoveryInProgress) {
    return current;
  }
  if (
    liveState?.settledQueryRevision !== undefined &&
    liveState.settledQueryRevision === rawRevision &&
    liveState.settledQuerySnapshot === rawSnapshot
  ) {
    return current;
  }
  return { key: stateKey, snapshot: rawSnapshot, revision: rawRevision };
}

interface PaginationState {
  nextCursor: string | null;
  seenCursors: readonly string[];
  loading: boolean;
  startReached: boolean;
  stalled: boolean;
  cursorInvalidated: boolean;
  error?: string;
}

interface TranscriptState {
  key: string;
  querySnapshot?: TranscriptSnapshot;
  queryRevision: number;
  activeSnapshot?: TranscriptSnapshot;
  activeRevision: string;
  historyMutationVersion: number;
  recovering: boolean;
  recoveryPending: boolean;
  settledQuerySnapshot?: TranscriptSnapshot;
  settledQueryRevision?: number;
  gapError?: string;
  entities: EntityState;
  pagination: PaginationState;
}

/**
 * A secondary session's transcript kept live beside the main conversation: a
 * child agent open in the canvas, or a read-only side conversation.
 *
 * Fetches the newest page once (older pages load on request, like the main
 * conversation, so a long child transcript is never read whole), then follows
 * the session's own stream from the snapshot cursor, reconnecting with backoff
 * when the service closes it. Older pages merge into the same EntityState as
 * the live tail so message.deleted / session.undo / session.rewind prune across
 * the whole loaded transcript without resurrecting deleted rows. The main live
 * store is never touched: this state belongs to the panel showing it.
 *
 * @param view - Distinguishes the snapshot cache entry of each surface that
 *   shows the same session (e.g. `'canvas'`, `'aside'`).
 */
export interface LiveSessionTranscriptOptions {
  /**
   * Called when this session's transcript undergoes an authoritative history
   * restore/rewind (live `session.rewind` / `session.undo` or a reconnect
   * snapshot whose cursor/messages changed).
   */
  onAuthoritativeRestore?: () => void;
}

async function fetchTranscriptWithSurfaces(
  repository: ReturnType<typeof useRepository>,
  sessionId: string,
  signal?: AbortSignal,
): Promise<TranscriptSnapshot> {
  // Read transcript first so its cursor is a guaranteed lower bound for
  // surfaces applied alongside it.
  const fresh = await repository.transcript(sessionId, signal, {
    limit: TRANSCRIPT_PAGE_SIZE,
    scope: 'active',
  });
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const surfacesSnapshot = await fetchActiveA2uiSurfacesSnapshot(repository, sessionId, signal);
  return withResolvedActiveA2uiSurfaces(fresh, surfacesSnapshot, sessionId);
}

export function useLiveSessionTranscript(
  workspaceId: string,
  sessionId: string | undefined,
  view: string,
  options?: LiveSessionTranscriptOptions,
) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const stateKey = `${scope}\u0000${sessionId ?? ''}\u0000${view}`;
  const queryKey = useMemo(
    () => queryKeys.key('transcript', scope, sessionId, view),
    [scope, sessionId, view],
  );
  const onAuthoritativeRestoreRef = useRef(options?.onAuthoritativeRestore);
  const transcript = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchTranscriptWithSurfaces(repository, sessionId!, signal),
    enabled: Boolean(sessionId),
  });
  const manualRecoverRef = useRef<((options?: { refreshParent?: boolean }) => void) | null>(null);
  useLayoutEffect(() => {
    onAuthoritativeRestoreRef.current = options?.onAuthoritativeRestore;
  });
  const rawQuerySnapshot = transcript.data;
  const rawQueryRevision = rawQuerySnapshot ? transcript.dataUpdatedAt : 0;
  const [acceptedSeed, setAcceptedSeed] = useState<AcceptedQuerySeed>(() => ({
    key: stateKey,
    snapshot: rawQuerySnapshot,
    revision: rawQueryRevision,
  }));
  const reconnectRevisionRef = useRef(0);
  const [rawState, setTranscriptState] = useState<TranscriptState>(() =>
    createTranscriptState(
      stateKey,
      sessionId,
      rawQuerySnapshot,
      rawQueryRevision,
      rawQuerySnapshot,
      rawQuerySnapshot ? `q:${rawQueryRevision}` : '',
    ),
  );
  const currentLiveState = matchesQueryState(
    rawState,
    acceptedSeed.key,
    acceptedSeed.snapshot,
    acceptedSeed.revision,
  )
    ? rawState
    : undefined;
  const effectiveSeed = resolveAcceptedQuerySeed(
    acceptedSeed,
    stateKey,
    rawQuerySnapshot,
    rawQueryRevision,
    currentLiveState,
  );
  if (effectiveSeed !== acceptedSeed) {
    setAcceptedSeed(effectiveSeed);
  }
  const querySnapshot = effectiveSeed.snapshot;
  const queryRevision = effectiveSeed.revision;
  const querySnapshotRevision = querySnapshot ? `q:${queryRevision}` : '';
  const initialStateForQuery = useMemo<TranscriptState>(
    () =>
      createTranscriptState(
        stateKey,
        sessionId,
        querySnapshot,
        queryRevision,
        querySnapshot,
        querySnapshotRevision,
      ),
    [queryRevision, querySnapshot, querySnapshotRevision, sessionId, stateKey],
  );
  const state = matchesQueryState(rawState, stateKey, querySnapshot, queryRevision)
    ? rawState
    : initialStateForQuery;
  const {
    activeSnapshot,
    activeRevision,
    historyMutationVersion,
    recovering,
    gapError,
    entities,
    pagination,
  } = state;
  const latestEntitiesRef = useRef(entities);
  useLayoutEffect(() => {
    latestEntitiesRef.current = entities;
  }, [entities]);

  useEffect(() => {
    if (!sessionId || !querySnapshot) {
      manualRecoverRef.current = null;
      return;
    }
    const controller = new AbortController();
    const snapshot = querySnapshot;
    const snapshotRevision = `q:${queryRevision}`;
    let cursor: string | undefined =
      snapshot.cursor && snapshot.cursor !== '0' ? snapshot.cursor : undefined;
    let latestSnapshot = snapshot;
    let liveMutatedSinceSnapshot = false;
    let reconciledFloor = parseSnapshotCursor(snapshot.cursor);
    let currentAttemptRevision = snapshotRevision;
    const batcherSlot: { current: FrameBatcher<TransportFrame> | null } = { current: null };
    let restorePending = false;
    let needsAuthoritativeSnapshot = false;
    let gapPendingOnReconnect = false;
    let notifyParentOnGapComplete = false;
    let notifyParentOnReconnect = false;
    let suppressParentForGapGen: number | null = null;
    let reconnectManualAttemptId = 0;
    let suppressedReconnectAttemptId: number | null = null;
    let streamOpen = false;
    let streamConnected = false;
    let reconnectDelay = STREAM_RECONNECT_BASE_MS;
    let reconnectDelayController: AbortController | null = null;
    let triggerDisconnectRestart: (() => void) | null = null;
    let gapReconcileController: AbortController | null = null;
    let gapRetryController: AbortController | null = null;
    let gapGeneration = 0;
    let gapRecoveryPending = false;
    let gapEpochResetPending = false;
    let clearedProtectionCursor: number | null = null;
    let deletedProtectionCursor: number | null = null;
    let gapRetryAttempts = 0;
    let gapOverflowResyncs = 0;
    let gapRetryDelay = STREAM_RECONNECT_BASE_MS;
    const postGapBuffer = new PostGapFrameBuffer();

    const currentCursorState = (): SessionCursorState => ({
      session_cursors: cursor ? { [sessionId]: cursor } : {},
      cleared_session_cursors:
        clearedProtectionCursor !== null ? { [sessionId]: clearedProtectionCursor } : {},
      deleted_message_cursors:
        deletedProtectionCursor !== null
          ? { [sessionMessageCursorKey(sessionId, '*')]: deletedProtectionCursor }
          : {},
      reconciled_session_cursors:
        reconciledFloor !== null ? { [sessionId]: reconciledFloor } : {},
    });

    const isAbortError = (error: unknown) =>
      error instanceof Error && error.name === 'AbortError';

    const gapFailureMessage = (error: unknown) =>
      error instanceof Error
        ? t`Gap recovery failed: ${ph({ reason: error.message })}`
        : t`Gap recovery failed: authoritative snapshot unavailable`;

    const updateForCurrentAttempt = (
      expectedRevision: string,
      project: (base: TranscriptState) => TranscriptState,
    ) => {
      setTranscriptState((current) => {
        if (controller.signal.aborted) return current;
        const base = matchesQueryState(current, stateKey, snapshot, queryRevision)
          ? current
          : createTranscriptState(
              stateKey,
              sessionId,
              snapshot,
              queryRevision,
              snapshot,
              snapshotRevision,
            );
        if (base.activeRevision !== expectedRevision) return base;
        return project(base);
      });
    };

    const startAttemptBatcher = (attemptRevision: string) => {
      batcherSlot.current?.stop({ flush: false });
      const batcher = new FrameBatcher<TransportFrame>((frames) => {
        if (controller.signal.aborted || currentAttemptRevision !== attemptRevision) return;
        updateForCurrentAttempt(attemptRevision, (base) =>
          reduceTranscriptBatch(base, frames, sessionId),
        );
      });
      batcherSlot.current = batcher;
      return batcher;
    };

    const fetchAuthoritativeSnapshot = (signal: AbortSignal): Promise<TranscriptSnapshot> =>
      fetchTranscriptWithSurfaces(repository, sessionId, signal);

    const settleRecoveredCache = (reconciledSnapshot: TranscriptSnapshot) => {
      void queryClient.cancelQueries({ queryKey, exact: true });
      const settledAt = Date.now();
      const cachedSnapshot =
        queryClient.setQueryData<TranscriptSnapshot>(queryKey, reconciledSnapshot, {
          updatedAt: settledAt,
        }) ?? reconciledSnapshot;
      return { cachedSnapshot, settledAt };
    };

    const applyAuthoritativeSnapshot = (
      reconciledSnapshot: TranscriptSnapshot,
      framesToReplay: readonly TransportFrame[],
      nextStream: EntityState['stream'],
      settlement?: {
        recoveryPending: boolean;
        gapError?: string;
        settledQuerySnapshot?: TranscriptSnapshot;
        settledQueryRevision?: number;
        resetTimelineEpoch?: boolean;
      },
    ) => {
      const snapshotFloor = parseSnapshotCursor(reconciledSnapshot.cursor);
      const reconciledCursor =
        reconciledSnapshot.cursor && reconciledSnapshot.cursor !== '0'
          ? reconciledSnapshot.cursor
          : undefined;
      let nextCursor = reconciledCursor;
      for (const replayed of framesToReplay) {
        if (replayed.cursor && replayed.cursor !== '0') nextCursor = replayed.cursor;
      }
      cursor = nextCursor;
      latestSnapshot = reconciledSnapshot;
      liveMutatedSinceSnapshot = framesToReplay.some(
        (frame) => frame.eventName !== 'stream.heartbeat' && frame.eventName !== 'stream.live',
      );
      reconciledFloor = snapshotFloor;
      if (settlement?.resetTimelineEpoch) {
        clearedProtectionCursor = null;
        deletedProtectionCursor = null;
      } else if (
        deletedProtectionCursor !== null &&
        snapshotFloor !== null &&
        snapshotFloor >= deletedProtectionCursor
      ) {
        deletedProtectionCursor = null;
      }
      for (const replayed of framesToReplay) {
        if (replayed.eventName === 'session.cleared') {
          const clearedPos = parseTimelineCursor(replayed.cursor);
          if (
            clearedPos !== null &&
            (clearedProtectionCursor === null || clearedPos > clearedProtectionCursor)
          ) {
            clearedProtectionCursor = clearedPos;
          }
        } else if (
          replayed.eventName === 'message.deleted' ||
          replayed.eventName === 'session.undo' ||
          replayed.eventName === 'session.rewind'
        ) {
          const deletedPos = parseTimelineCursor(replayed.cursor);
          if (
            deletedPos !== null &&
            (deletedProtectionCursor === null || deletedPos > deletedProtectionCursor)
          ) {
            deletedProtectionCursor = deletedPos;
          }
        }
      }
      reconnectRevisionRef.current += 1;
      const nextRevision = `r:${reconnectRevisionRef.current}`;
      currentAttemptRevision = nextRevision;
      startAttemptBatcher(nextRevision);
      if (
        didSessionRewindOnReconcile(
          latestEntitiesRef.current,
          recordById(reconciledSnapshot.messages),
          recordById(reconciledSnapshot.surfaces),
          sessionId,
          !reconciledSnapshot.next_cursor,
          reconciledSnapshot.scope === 'active',
        ) ||
        framesToReplay.some((replayed) => frameResetsA2uiSession(replayed))
      ) {
        resetA2uiSessionProcessors(sessionId, scope);
      }
      setTranscriptState((current) => {
        if (controller.signal.aborted) return current;
        const base = matchesQueryState(current, stateKey, snapshot, queryRevision)
          ? current
          : createTranscriptState(
              stateKey,
              sessionId,
              snapshot,
              queryRevision,
              snapshot,
              snapshotRevision,
            );
        const created = createTranscriptState(
          stateKey,
          sessionId,
          snapshot,
          queryRevision,
          reconciledSnapshot,
          nextRevision,
          nextStream,
        );
        const preserveClearedState =
          !settlement?.resetTimelineEpoch &&
          base.entities.cleared_session_cursors?.[sessionId] !== undefined;
        const retainedEntities = preserveClearedState
          ? {
              ...created.entities,
              cleared_session_cursors: {
                ...created.entities.cleared_session_cursors,
                [sessionId]: base.entities.cleared_session_cursors![sessionId]!,
              },
              tasks: retainActiveEntitiesForSession(
                base.entities.tasks,
                created.entities.tasks,
                sessionId,
              ),
              subagents: retainActiveEntitiesForSession(
                base.entities.subagents,
                created.entities.subagents,
                sessionId,
              ),
              tools: retainActiveEntitiesForSession(
                base.entities.tools,
                created.entities.tools,
                sessionId,
              ),
            }
          : created.entities;
        const replaced: TranscriptState = {
          ...created,
          entities: retainedEntities,
          recoveryPending: settlement?.recoveryPending ?? false,
          gapError: settlement?.gapError,
          settledQuerySnapshot: settlement?.settledQuerySnapshot,
          settledQueryRevision: settlement?.settledQueryRevision,
          // A clean server snapshot replaces the pre-reconnect/pre-gap view and clears
          // earlier stream parse gaps; pagination evidence resets with activeRevision.
          historyMutationVersion: base.historyMutationVersion + 1,
        };
        return framesToReplay.length > 0
          ? reduceTranscriptBatch(replaced, framesToReplay, sessionId)
          : replaced;
      });
    };

    const abortGapReconcile = (clearPending = true, resetBuffer = clearPending) => {
      gapGeneration += 1;
      suppressParentForGapGen = null;
      if (gapReconcileController) {
        gapReconcileController.abort();
        gapReconcileController = null;
      }
      if (gapRetryController) {
        gapRetryController.abort();
        gapRetryController = null;
      }
      if (resetBuffer) {
        postGapBuffer.reset();
      }
      if (clearPending) {
        gapRecoveryPending = false;
        gapEpochResetPending = false;
        gapRetryAttempts = 0;
        gapOverflowResyncs = 0;
        gapRetryDelay = STREAM_RECONNECT_BASE_MS;
      }
    };

    const scheduleGapRetry = (gen: number) => {
      if (gapRetryController) {
        gapRetryController.abort();
        gapRetryController = null;
      }
      const retryController = new AbortController();
      const stopRetry = () => retryController.abort();
      controller.signal.addEventListener('abort', stopRetry, { once: true });
      gapRetryController = retryController;
      const delay = gapRetryDelay;
      gapRetryDelay = nextReconnectDelay(gapRetryDelay);
      void abortableDelay(retryController, delay).then(() => {
        controller.signal.removeEventListener('abort', stopRetry);
        if (gapRetryController === retryController) {
          gapRetryController = null;
        }
        if (retryController.signal.aborted || controller.signal.aborted || gen !== gapGeneration) {
          return;
        }
        launchGapReconcile(false, false);
      });
    };

    const reconcileGap = async (gapController: AbortController, gen: number) => {
      try {
        const reconciledSnapshot = await fetchAuthoritativeSnapshot(gapController.signal);
        if (gapController.signal.aborted || controller.signal.aborted || gen !== gapGeneration) {
          return;
        }
        gapReconcileController = null;
        const snapshotFloor = parseSnapshotCursor(reconciledSnapshot.cursor);
        const resetTimelineEpoch = gapEpochResetPending;
        const regressedWithoutEpochReset =
          !resetTimelineEpoch &&
          isRegressedTranscriptSnapshot(currentCursorState(), sessionId, snapshotFloor, cursor);
        if (regressedWithoutEpochReset) {
          // A non-reset gap still requires an authoritative snapshot at or above
          // the current watermark (or an explicit `cursor_epoch_reset`). Never
          // drop the gap back to `'live'` or clear `postGapBuffer` after
          // rejecting a regressed read.
          if (suppressParentForGapGen === gen) {
            suppressParentForGapGen = null;
          }
          cursor = resolveStreamResumeCursor(currentCursorState(), sessionId, cursor);
          gapRecoveryPending = true;
          needsAuthoritativeSnapshot = true;
          notifyParentOnGapComplete = true;
          updateForCurrentAttempt(currentAttemptRevision, (base) => ({
            ...base,
            recovering: false,
            recoveryPending: true,
            gapError: t`Gap recovery failed: authoritative snapshot unavailable`,
            entities: { ...base.entities, stream: 'gapped' },
          }));
          if (gapRetryAttempts < MAX_GAP_RECOVERY_ATTEMPTS) {
            gapRetryAttempts += 1;
            scheduleGapRetry(gen);
          }
          return;
        }
        const pendingBuffer = postGapBuffer.peek();
        if (missedPostGapOverflow(pendingBuffer, snapshotFloor)) {
          postGapBuffer.beginOverflowResync();
          if (suppressParentForGapGen === gen) {
            suppressParentForGapGen = null;
          }
          notifyParentOnGapComplete = true;
          gapRetryAttempts = 0;
          if (gapOverflowResyncs === 0) {
            gapOverflowResyncs = 1;
            gapRetryDelay = STREAM_RECONNECT_BASE_MS;
            launchGapReconcile(false, false);
            return;
          }
          if (gapOverflowResyncs < MAX_GAP_OVERFLOW_RESYNCS) {
            gapOverflowResyncs += 1;
            updateForCurrentAttempt(currentAttemptRevision, (base) =>
              !base.recovering && base.recoveryPending
                ? base
                : { ...base, recovering: false, recoveryPending: true },
            );
            scheduleGapRetry(gen);
            return;
          }
          updateForCurrentAttempt(currentAttemptRevision, (base) => ({
            ...base,
            recovering: false,
            recoveryPending: true,
            gapError: t`Gap recovery failed: authoritative snapshot unavailable`,
            entities: { ...base.entities, stream: 'gapped' },
          }));
          return;
        }
        const buffered = postGapBuffer.take();
        const framesToReplay = buffered.frames.filter((candidate) =>
          isReplayablePostGapFrame(candidate, snapshotFloor, reconciledSnapshot.cursor),
        );
        const suppressParentForThisAttempt = suppressParentForGapGen === gen;
        if (suppressParentForThisAttempt) {
          suppressParentForGapGen = null;
        }
        let replayedAuthoritativeHistory = false;
        for (const replayed of framesToReplay) {
          if (
            (replayed.eventName === 'session.cleared' ||
              replayed.eventName === 'session.rewind' ||
              replayed.eventName === 'session.undo') &&
            isLiveHistoryEventForSession(replayed, sessionId, snapshotFloor)
          ) {
            replayedAuthoritativeHistory = true;
          }
        }
        if (replayedAuthoritativeHistory) {
          const canFollowUpResync = gapOverflowResyncs < MAX_GAP_OVERFLOW_RESYNCS;
          applyAuthoritativeSnapshot(reconciledSnapshot, framesToReplay, 'gapped', {
            recoveryPending: true,
            gapError: canFollowUpResync
              ? undefined
              : t`Gap recovery failed: authoritative snapshot unavailable`,
            resetTimelineEpoch,
          });
          if (resetTimelineEpoch) {
            gapEpochResetPending = false;
          }
          gapRetryAttempts = 0;
          gapRetryDelay = STREAM_RECONNECT_BASE_MS;
          for (const replayed of framesToReplay) {
            dispatchA2uiVisualRequestFrame(replayed);
          }
          gapRecoveryPending = true;
          needsAuthoritativeSnapshot = true;
          notifyParentOnGapComplete = true;
          restorePending = true;
          if (canFollowUpResync) {
            gapOverflowResyncs += 1;
            launchGapReconcile(false, false);
          }
          return;
        }
        const { cachedSnapshot, settledAt } = settleRecoveredCache(reconciledSnapshot);
        const nextStream: EntityState['stream'] = streamConnected ? 'live' : 'connecting';
        applyAuthoritativeSnapshot(reconciledSnapshot, framesToReplay, nextStream, {
          recoveryPending: false,
          settledQuerySnapshot: cachedSnapshot,
          settledQueryRevision: settledAt,
          resetTimelineEpoch,
        });
        if (resetTimelineEpoch) {
          gapEpochResetPending = false;
        }
        gapRetryAttempts = 0;
        gapRetryDelay = STREAM_RECONNECT_BASE_MS;
        for (const replayed of framesToReplay) {
          dispatchA2uiVisualRequestFrame(replayed);
        }
        const shouldNotifyParent =
          !suppressParentForThisAttempt && (notifyParentOnGapComplete || restorePending);
        gapRecoveryPending = false;
        gapOverflowResyncs = 0;
        needsAuthoritativeSnapshot = false;
        notifyParentOnGapComplete = false;
        restorePending = false;
        if (shouldNotifyParent) {
          onAuthoritativeRestoreRef.current?.();
        }
        notifyA2uiViewersReconnected();
      } catch (error) {
        if (gapController.signal.aborted || controller.signal.aborted || gen !== gapGeneration) {
          return;
        }
        if (suppressParentForGapGen === gen) {
          suppressParentForGapGen = null;
        }
        gapReconcileController = null;
        gapRecoveryPending = true;
        needsAuthoritativeSnapshot = true;
        notifyParentOnGapComplete = true;
        const message = gapFailureMessage(error);
        updateForCurrentAttempt(currentAttemptRevision, (base) => ({
          ...base,
          recovering: false,
          recoveryPending: true,
          gapError: message,
          entities: { ...base.entities, stream: 'gapped' },
        }));
        if (gapRetryAttempts < MAX_GAP_RECOVERY_ATTEMPTS) {
          gapRetryAttempts += 1;
          scheduleGapRetry(gen);
        }
      }
    };

    const launchGapReconcile = (suppressParentForAttempt = false, resetBuffer = false) => {
      abortGapReconcile(false, resetBuffer);
      const gen = gapGeneration;
      suppressParentForGapGen = suppressParentForAttempt ? gen : null;
      const gapController = new AbortController();
      const stopGap = () => gapController.abort();
      controller.signal.addEventListener('abort', stopGap, { once: true });
      gapReconcileController = gapController;
      updateForCurrentAttempt(currentAttemptRevision, (base) =>
        base.recovering && base.recoveryPending
          ? base
          : { ...base, recovering: true, recoveryPending: true },
      );
      void reconcileGap(gapController, gen).finally(() => {
        controller.signal.removeEventListener('abort', stopGap);
      });
    };

    const startGapReconcile = (
      notifyParent: boolean,
      suppressParentForAttempt = false,
      epochReset = false,
      resetBuffer = true,
    ) => {
      gapRetryAttempts = 0;
      gapOverflowResyncs = 0;
      gapRetryDelay = STREAM_RECONNECT_BASE_MS;
      gapRecoveryPending = true;
      if (epochReset) {
        gapEpochResetPending = true;
      }
      needsAuthoritativeSnapshot = true;
      void queryClient.cancelQueries({ queryKey, exact: true });
      if (notifyParent) {
        notifyParentOnGapComplete = true;
      }
      launchGapReconcile(suppressParentForAttempt, resetBuffer);
    };

    const waitReconnectDelay = async (waitMs: number, nextBackoffMs: number) => {
      const delayController = new AbortController();
      const stopDelay = () => delayController.abort();
      controller.signal.addEventListener('abort', stopDelay, { once: true });
      reconnectDelayController = delayController;
      await abortableDelay(delayController, waitMs);
      controller.signal.removeEventListener('abort', stopDelay);
      if (reconnectDelayController === delayController) {
        reconnectDelayController = null;
      }
      if (!delayController.signal.aborted) {
        reconnectDelay = nextBackoffMs;
      }
    };

    manualRecoverRef.current = (recoverOptions) => {
      if (controller.signal.aborted) return;
      const refreshParent = recoverOptions?.refreshParent ?? true;
      if (streamOpen) {
        suppressedReconnectAttemptId = null;
        startGapReconcile(refreshParent, !refreshParent, false, !gapRecoveryPending);
        return;
      }
      needsAuthoritativeSnapshot = true;
      void queryClient.cancelQueries({ queryKey, exact: true });
      reconnectDelay = STREAM_RECONNECT_BASE_MS;
      reconnectManualAttemptId += 1;
      if (refreshParent) {
        notifyParentOnReconnect = true;
        suppressedReconnectAttemptId = null;
      } else {
        suppressedReconnectAttemptId = reconnectManualAttemptId;
      }
      updateForCurrentAttempt(currentAttemptRevision, (base) =>
        base.recovering && base.recoveryPending
          ? base
          : { ...base, recovering: true, recoveryPending: true },
      );
      if (triggerDisconnectRestart) {
        triggerDisconnectRestart();
        return;
      }
      if (reconnectDelayController) {
        reconnectDelayController.abort();
      }
    };

    void (async () => {
      while (!controller.signal.aborted) {
        if (needsAuthoritativeSnapshot) {
          const suppressParentForThisAttempt =
            suppressedReconnectAttemptId !== null &&
            suppressedReconnectAttemptId === reconnectManualAttemptId;
          suppressedReconnectAttemptId = null;
          let manualRestart = false;
          const fetchController = new AbortController();
          const stopFetch = () => fetchController.abort();
          controller.signal.addEventListener('abort', stopFetch, { once: true });
          triggerDisconnectRestart = () => {
            manualRestart = true;
            fetchController.abort();
          };
          updateForCurrentAttempt(currentAttemptRevision, (base) =>
            base.recovering && base.recoveryPending
              ? base
              : { ...base, recovering: true, recoveryPending: true },
          );
          try {
            const reconciledSnapshot = await fetchAuthoritativeSnapshot(fetchController.signal);
            controller.signal.removeEventListener('abort', stopFetch);
            triggerDisconnectRestart = null;
            if (controller.signal.aborted) break;
            if (manualRestart) continue;
            const snapshotFloor = parseSnapshotCursor(reconciledSnapshot.cursor);
            if (
              isRegressedTranscriptSnapshot(currentCursorState(), sessionId, snapshotFloor, cursor)
            ) {
              // Preconnect REST runs before SSE opens; preserve the high-water
              // cursor so the SSE handshake can report `cursor_epoch_reset` if
              // the server restarted, without applying an unverified lower read.
              cursor = resolveStreamResumeCursor(currentCursorState(), sessionId, cursor);
              const recoveryStillRequired = gapPendingOnReconnect || restorePending;
              needsAuthoritativeSnapshot = false;
              reconnectDelay = STREAM_RECONNECT_BASE_MS;
              if (recoveryStillRequired) {
                updateForCurrentAttempt(currentAttemptRevision, (base) => ({
                  ...base,
                  recovering: false,
                  recoveryPending: true,
                  gapError: t`Gap recovery failed: authoritative snapshot unavailable`,
                  entities: { ...base.entities, stream: 'gapped' },
                }));
              } else {
                notifyParentOnReconnect = false;
                updateForCurrentAttempt(currentAttemptRevision, (base) => ({
                  ...base,
                  recovering: false,
                  recoveryPending: false,
                  gapError: undefined,
                  entities: { ...base.entities, stream: 'reconnecting' },
                }));
              }
            } else {
              const snapshotChanged =
                liveMutatedSinceSnapshot || snapshotDiffers(latestSnapshot, reconciledSnapshot);
              const { cachedSnapshot, settledAt } = settleRecoveredCache(reconciledSnapshot);
              applyAuthoritativeSnapshot(reconciledSnapshot, [], 'reconnecting', {
                recoveryPending: false,
                settledQuerySnapshot: cachedSnapshot,
                settledQueryRevision: settledAt,
                resetTimelineEpoch: false,
              });
              needsAuthoritativeSnapshot = false;
              const shouldNotifyParent =
                !suppressParentForThisAttempt &&
                (snapshotChanged ||
                  restorePending ||
                  gapPendingOnReconnect ||
                  notifyParentOnReconnect);
              gapPendingOnReconnect = false;
              notifyParentOnReconnect = false;
              restorePending = false;
              reconnectDelay = STREAM_RECONNECT_BASE_MS;
              notifyA2uiViewersReconnected();
              if (shouldNotifyParent) {
                onAuthoritativeRestoreRef.current?.();
              }
            }
          } catch (error) {
            controller.signal.removeEventListener('abort', stopFetch);
            triggerDisconnectRestart = null;
            if (controller.signal.aborted) break;
            if (manualRestart) continue;
            if (isAbortError(error)) break;
            const message = gapFailureMessage(error);
            updateForCurrentAttempt(currentAttemptRevision, (base) => ({
              ...base,
              recovering: false,
              recoveryPending: true,
              gapError: message,
              entities: {
                ...base.entities,
                stream: base.entities.stream === 'gapped' ? 'gapped' : 'reconnecting',
              },
            }));
            const step = streamReconnectStep(reconnectDelay, error);
            await waitReconnectDelay(step.waitMs, step.nextBackoffMs);
            continue;
          }
        }
        startAttemptBatcher(currentAttemptRevision);
        let lastError: unknown;
        streamOpen = true;
        streamConnected = false;
        try {
          for await (const frame of repository.stream(
            { connection_id: 'active', workspace_id: workspaceId, session_id: sessionId },
            cursor,
            controller.signal,
          )) {
            streamConnected = true;
            reconnectDelay = STREAM_RECONNECT_BASE_MS;
            if (frame.eventName === 'stream.gap') {
              gapPendingOnReconnect = false;
              batcherSlot.current?.flush();
              batcherSlot.current?.push(frame);
              batcherSlot.current?.flush();
              startGapReconcile(true, false, isCursorEpochResetGap(frame));
              continue;
            }
            if (gapRecoveryPending) {
              // Keep 'gapped' until an authoritative snapshot settles cleanly;
              // always buffer bounded post-gap frames while recovery is pending
              // (including during retry backoff) so newer events survive while
              // older queued frames and heartbeats cannot clear the gap.
              if (
                (frame.eventName === 'session.cleared' ||
                  frame.eventName === 'session.rewind' ||
                  frame.eventName === 'session.undo') &&
                isLiveHistoryEventForSession(frame, sessionId, reconciledFloor)
              ) {
                suppressParentForGapGen = null;
                notifyParentOnGapComplete = true;
                restorePending = true;
              }
              postGapBuffer.push(frame);
              continue;
            }
            if (gapPendingOnReconnect || restorePending) {
              // Preconnect REST returned a regressed snapshot while an earlier
              // gap or history restore was unresolved and the reconnected stream
              // did not emit `stream.gap` (`cursor_epoch_reset`). Keep gapped
              // recovery active instead of flipping the view to `'live'`.
              gapPendingOnReconnect = false;
              startGapReconcile(true, false, false);
              postGapBuffer.push(frame);
              continue;
            }
            const framePos = parseTimelineCursor(frame.cursor);
            if (
              frame.eventName !== 'stream.live' &&
              frame.eventName !== 'stream.heartbeat' &&
              reconciledFloor !== null &&
              framePos !== null &&
              framePos <= reconciledFloor
            ) {
              continue;
            }
            if (frame.cursor && frame.cursor !== '0') cursor = frame.cursor;
            updateForCurrentAttempt(currentAttemptRevision, (base) =>
              base.entities.stream === 'live' || base.entities.stream === 'gapped'
                ? base
                : { ...base, gapError: undefined, entities: { ...base.entities, stream: 'live' } },
            );
            if (frame.eventName !== 'stream.heartbeat' && frame.eventName !== 'stream.live') {
              liveMutatedSinceSnapshot = true;
            }
            batcherSlot.current?.push(frame);
            if (
              frame.eventName === 'message.deleted' ||
              frame.eventName === 'session.cleared' ||
              frame.eventName === 'session.undo' ||
              frame.eventName === 'session.rewind'
            ) {
              batcherSlot.current?.flush();
            }
            if (
              frameResetsA2uiSession(frame) &&
              isLiveHistoryEventForSession(frame, sessionId, reconciledFloor)
            ) {
              resetA2uiSessionProcessors(sessionId, scope);
            }
            if (
              frame.eventName === 'message.deleted' &&
              isLiveHistoryEventForSession(frame, sessionId, reconciledFloor)
            ) {
              const deletedPos = parseTimelineCursor(frame.cursor);
              if (
                deletedPos !== null &&
                (deletedProtectionCursor === null || deletedPos > deletedProtectionCursor)
              ) {
                deletedProtectionCursor = deletedPos;
              }
            }
            if (
              (frame.eventName === 'session.cleared' ||
                frame.eventName === 'session.rewind' ||
                frame.eventName === 'session.undo') &&
              isLiveHistoryEventForSession(frame, sessionId, reconciledFloor)
            ) {
              if (frame.eventName === 'session.cleared') {
                const clearedPos = parseTimelineCursor(frame.cursor);
                if (
                  clearedPos !== null &&
                  (clearedProtectionCursor === null || clearedPos > clearedProtectionCursor)
                ) {
                  clearedProtectionCursor = clearedPos;
                }
              } else {
                const deletedPos = parseTimelineCursor(frame.cursor);
                if (
                  deletedPos !== null &&
                  (deletedProtectionCursor === null || deletedPos > deletedProtectionCursor)
                ) {
                  deletedProtectionCursor = deletedPos;
                }
              }
              restorePending = true;
              startGapReconcile(true);
            }
            // An A2UI surface in this panel claims the capture requests named for it.
            dispatchA2uiVisualRequestFrame(frame);
          }
        } catch (error) {
          if (controller.signal.aborted || isAbortError(error)) {
            abortGapReconcile();
            batcherSlot.current?.stop({ flush: false });
            batcherSlot.current = null;
            break;
          }
          lastError = error;
        } finally {
          streamOpen = false;
          streamConnected = false;
        }
        if (controller.signal.aborted) {
          abortGapReconcile();
          batcherSlot.current?.stop({ flush: false });
          batcherSlot.current = null;
          break;
        }
        const hadPendingGap = gapRecoveryPending || gapPendingOnReconnect;
        if (notifyParentOnGapComplete) {
          notifyParentOnReconnect = true;
          notifyParentOnGapComplete = false;
        }
        abortGapReconcile();
        if (hadPendingGap) gapPendingOnReconnect = true;
        // Flush any valid frames still queued behind a suspended rAF (e.g. hidden tab)
        // now that cursor already advanced past them. Stopping the batcher here keeps
        // those frames if reconnect refetch fails, while preventing any late rAF callback
        // from firing after an authoritative reconnect snapshot replaces this attempt.
        batcherSlot.current?.stop({ flush: true });
        batcherSlot.current = null;
        needsAuthoritativeSnapshot = true;
        void queryClient.cancelQueries({ queryKey, exact: true });
        updateForCurrentAttempt(currentAttemptRevision, (base) => ({
          ...base,
          recovering: false,
          recoveryPending: true,
          entities: {
            ...base.entities,
            stream: hadPendingGap || base.entities.stream === 'gapped' ? 'gapped' : 'reconnecting',
          },
        }));
        const step = streamReconnectStep(reconnectDelay, lastError);
        await waitReconnectDelay(step.waitMs, step.nextBackoffMs);
      }
    })();

    return () => {
      if (gapRecoveryPending || needsAuthoritativeSnapshot) {
        void queryClient.cancelQueries({ queryKey, exact: true });
      }
      manualRecoverRef.current = null;
      triggerDisconnectRestart = null;
      if (reconnectDelayController) {
        reconnectDelayController.abort();
        reconnectDelayController = null;
      }
      abortGapReconcile();
      controller.abort();
      batcherSlot.current?.stop({ flush: false });
      batcherSlot.current = null;
    };
  }, [
    queryClient,
    queryKey,
    queryRevision,
    querySnapshot,
    repository,
    scope,
    sessionId,
    stateKey,
    workspaceId,
  ]);

  const olderRequestRef = useRef<{ id: number; controller: AbortController } | null>(null);
  const nextOlderRequestIdRef = useRef(0);
  const activeContextRef = useRef({
    key: stateKey,
    querySnapshot,
    queryRevision,
    revision: activeRevision,
    snapshot: activeSnapshot,
    historyMutationVersion,
  });

  useEffect(() => {
    activeContextRef.current = {
      key: stateKey,
      querySnapshot,
      queryRevision,
      revision: activeRevision,
      snapshot: activeSnapshot,
      historyMutationVersion,
    };
    olderRequestRef.current?.controller.abort();
    olderRequestRef.current = null;
    return () => {
      olderRequestRef.current?.controller.abort();
      olderRequestRef.current = null;
    };
  }, [
    activeRevision,
    activeSnapshot,
    historyMutationVersion,
    queryRevision,
    querySnapshot,
    stateKey,
  ]);

  const messages = useMemo(
    () =>
      Object.values(entities.messages)
        .filter((message): message is Message => message.session_id === sessionId)
        .sort((left, right) => left.created_at.localeCompare(right.created_at)),
    [sessionId, entities.messages],
  );

  const reload = useCallback(
    (recoverOptions?: { refreshParent?: boolean }) => {
      if (!sessionId) return;
      if (manualRecoverRef.current) {
        manualRecoverRef.current(recoverOptions);
        return;
      }
      void transcript.refetch({ cancelRefetch: true });
    },
    [sessionId, transcript],
  );
  const isReloading = transcript.isFetching || recovering;

  const hasEarlier = Boolean(
    sessionId &&
      activeSnapshot?.next_cursor &&
      pagination.nextCursor &&
      !pagination.startReached &&
      !pagination.cursorInvalidated,
  );
  const loadEarlier = useCallback(() => {
    if (pagination.cursorInvalidated) {
      reload();
      return;
    }
    const requestCursor = pagination.nextCursor;
    if (
      !sessionId ||
      !activeSnapshot ||
      !requestCursor ||
      !hasEarlier ||
      pagination.loading ||
      olderRequestRef.current
    ) {
      return;
    }
    const requestKey = stateKey;
    const requestQuerySnapshot = querySnapshot;
    const requestQueryRevision = queryRevision;
    const requestRevision = activeRevision;
    const requestSnapshot = activeSnapshot;
    const requestHistoryMutationVersion = historyMutationVersion;
    const controller = new AbortController();
    nextOlderRequestIdRef.current += 1;
    const requestId = nextOlderRequestIdRef.current;
    olderRequestRef.current = { id: requestId, controller };

    setTranscriptState((current) => {
      const base = matchesQueryState(current, requestKey, requestQuerySnapshot, requestQueryRevision)
        ? current
        : createTranscriptState(
            requestKey,
            sessionId,
            requestQuerySnapshot,
            requestQueryRevision,
            requestSnapshot,
            requestRevision,
          );
      if (
        base.activeRevision !== requestRevision ||
        base.activeSnapshot !== requestSnapshot ||
        base.historyMutationVersion !== requestHistoryMutationVersion ||
        base.pagination.nextCursor !== requestCursor
      ) {
        return base;
      }
      return {
        ...base,
        pagination: { ...base.pagination, loading: true, error: undefined },
      };
    });

    repository
      .transcript(sessionId, controller.signal, {
        limit: TRANSCRIPT_PAGE_SIZE,
        before: requestCursor,
        scope: 'active',
      })
      .then((page) => {
        const active = activeContextRef.current;
        if (
          controller.signal.aborted ||
          olderRequestRef.current?.id !== requestId ||
          active.key !== requestKey ||
          active.querySnapshot !== requestQuerySnapshot ||
          active.queryRevision !== requestQueryRevision ||
          active.revision !== requestRevision ||
          active.snapshot !== requestSnapshot ||
          active.historyMutationVersion !== requestHistoryMutationVersion
        ) {
          return;
        }
        olderRequestRef.current = null;
        setTranscriptState((current) => {
          if (
            !matchesQueryState(current, requestKey, requestQuerySnapshot, requestQueryRevision) ||
            current.activeRevision !== requestRevision ||
            current.activeSnapshot !== requestSnapshot ||
            current.historyMutationVersion !== requestHistoryMutationVersion ||
            current.pagination.nextCursor !== requestCursor
          ) {
            return current;
          }

          const mergedPage = mergeOlderPageIntoEntities(current.entities, page, sessionId);
          if (mergedPage.staleRollbackPage) {
            return {
              ...current,
              pagination: {
                ...current.pagination,
                loading: false,
                startReached: false,
                stalled: true,
                cursorInvalidated: true,
                error: t`Earlier messages came from before a transcript rollback. Reload the transcript to load current history.`,
              },
            };
          }

          const nextPageCursor = page.next_cursor ?? null;
          const seenAfterRequest = current.pagination.seenCursors.includes(requestCursor)
            ? current.pagination.seenCursors
            : [...current.pagination.seenCursors, requestCursor];

          if (mergedPage.newlyAddedCount === 0) {
            // An empty active-filtered intermediate page (e.g. a server page
            // consisting solely of stripped rollback carriers) can still carry
            // a strictly advancing `next_cursor` or reach the ledger start.
            if (page.messages.length === 0) {
              if (!nextPageCursor) {
                return {
                  ...current,
                  entities: mergedPage.entities,
                  pagination: {
                    ...current.pagination,
                    nextCursor: null,
                    seenCursors: seenAfterRequest,
                    loading: false,
                    startReached: true,
                    stalled: false,
                    cursorInvalidated: false,
                    error: undefined,
                  },
                };
              }
              if (!seenAfterRequest.includes(nextPageCursor)) {
                return {
                  ...current,
                  entities: mergedPage.entities,
                  pagination: {
                    ...current.pagination,
                    nextCursor: nextPageCursor,
                    seenCursors: seenAfterRequest,
                    loading: false,
                    startReached: false,
                    stalled: false,
                    cursorInvalidated: false,
                    error: undefined,
                  },
                };
              }
            }
            // A non-empty duplicate page or repeated cursor must never unlock startReached or spin.
            return {
              ...current,
              pagination: {
                ...current.pagination,
                seenCursors: seenAfterRequest,
                loading: false,
                startReached: false,
                stalled: true,
                error: t`Earlier messages did not advance toward the start of the transcript.`,
              },
            };
          }

          if (nextPageCursor && seenAfterRequest.includes(nextPageCursor)) {
            return {
              ...current,
              entities: mergedPage.entities,
              pagination: {
                ...current.pagination,
                seenCursors: seenAfterRequest,
                loading: false,
                startReached: false,
                stalled: true,
                error: t`Earlier message pagination repeated a cursor before reaching the start.`,
              },
            };
          }

          return {
            ...current,
            entities: mergedPage.entities,
            pagination: {
              ...current.pagination,
              nextCursor: nextPageCursor,
              seenCursors: seenAfterRequest,
              loading: false,
              startReached: !nextPageCursor,
              stalled: false,
              cursorInvalidated: false,
              error: undefined,
            },
          };
        });
      })
      .catch((error: unknown) => {
        const active = activeContextRef.current;
        if (
          controller.signal.aborted ||
          olderRequestRef.current?.id !== requestId ||
          active.key !== requestKey ||
          active.querySnapshot !== requestQuerySnapshot ||
          active.queryRevision !== requestQueryRevision ||
          active.revision !== requestRevision ||
          active.snapshot !== requestSnapshot ||
          active.historyMutationVersion !== requestHistoryMutationVersion
        ) {
          return;
        }
        olderRequestRef.current = null;
        setTranscriptState((current) => {
          if (
            !matchesQueryState(current, requestKey, requestQuerySnapshot, requestQueryRevision) ||
            current.activeRevision !== requestRevision ||
            current.activeSnapshot !== requestSnapshot ||
            current.historyMutationVersion !== requestHistoryMutationVersion
          ) {
            return current;
          }
          return {
            ...current,
            pagination: {
              ...current.pagination,
              loading: false,
              error: error instanceof Error ? error.message : String(error),
            },
          };
        });
      });
  }, [
    activeRevision,
    activeSnapshot,
    hasEarlier,
    historyMutationVersion,
    pagination.cursorInvalidated,
    pagination.loading,
    pagination.nextCursor,
    queryRevision,
    querySnapshot,
    reload,
    repository,
    sessionId,
    stateKey,
  ]);

  const earlier = useMemo<EarlierMessages | undefined>(
    () =>
      activeSnapshot?.next_cursor || pagination.cursorInvalidated
        ? {
            hasEarlier,
            loading: pagination.loading || (pagination.cursorInvalidated && isReloading),
            error: pagination.error,
            load: loadEarlier,
          }
        : undefined,
    [
      activeSnapshot?.next_cursor,
      hasEarlier,
      isReloading,
      loadEarlier,
      pagination.cursorInvalidated,
      pagination.error,
      pagination.loading,
    ],
  );

  const history = useMemo<LiveTranscriptHistory>(() => {
    if (!sessionId) return { status: 'unavailable' };
    if (!activeSnapshot) {
      return transcript.isFetching || transcript.isPending
        ? { status: 'loading' }
        : { status: 'unavailable' };
    }
    if (
      entities.gaps.length > 0 ||
      entities.stream === 'gapped' ||
      (entities.streamGaps ?? 0) > 0 ||
      Boolean(gapError)
    ) {
      return { status: 'partial', reason: 'gap', error: gapError };
    }
    if (pagination.stalled) {
      return {
        status: 'partial',
        reason: 'stalled',
        error: transcript.error?.message || pagination.error,
      };
    }
    if (!pagination.startReached) {
      return { status: 'partial', reason: 'tail', error: pagination.error };
    }
    return { status: 'complete' };
  }, [
    activeSnapshot,
    entities.gaps.length,
    entities.stream,
    entities.streamGaps,
    gapError,
    pagination.error,
    pagination.stalled,
    pagination.startReached,
    sessionId,
    transcript.error?.message,
    transcript.isFetching,
    transcript.isPending,
  ]);

  return { entities, messages, transcript, earlier, history, isReloading, reload };
}

function matchesQueryState(
  state: TranscriptState,
  key: string,
  querySnapshot: TranscriptSnapshot | undefined,
  queryRevision: number,
): boolean {
  return (
    state.key === key &&
    state.querySnapshot === querySnapshot &&
    state.queryRevision === queryRevision
  );
}

function emptyPagination(snapshot?: TranscriptSnapshot): PaginationState {
  return {
    nextCursor: snapshot?.next_cursor ?? null,
    seenCursors: [],
    loading: false,
    startReached: Boolean(snapshot && !snapshot.next_cursor),
    stalled: false,
    cursorInvalidated: false,
  };
}

function createTranscriptState(
  key: string,
  sessionId: string | undefined,
  querySnapshot: TranscriptSnapshot | undefined,
  queryRevision: number,
  activeSnapshot: TranscriptSnapshot | undefined,
  activeRevision: string,
  stream: EntityState['stream'] = 'connecting',
): TranscriptState {
  return {
    key,
    querySnapshot,
    queryRevision,
    activeSnapshot,
    activeRevision,
    historyMutationVersion: 0,
    recovering: false,
    recoveryPending: false,
    entities: activeSnapshot
      ? stateFromSnapshot(activeSnapshot, sessionId, stream)
      : createEntityState(),
    pagination: emptyPagination(activeSnapshot),
  };
}

function stateFromSnapshot(
  snapshot: TranscriptSnapshot,
  sessionId: string | undefined,
  stream: EntityState['stream'] = 'connecting',
): EntityState {
  const snapshotFloor = parseSnapshotCursor(snapshot.cursor);
  return {
    ...createEntityState(),
    stream,
    cursor: snapshot.cursor,
    messages: recordById(snapshot.messages),
    tools: recordById(snapshot.tools),
    tasks: recordById(snapshot.tasks),
    subagents: recordById(snapshot.subagents),
    artifacts: recordById(snapshot.artifacts),
    surfaces: recordById(snapshot.surfaces),
    message_snapshot_cursors: messageSnapshotCursors(snapshot.messages, snapshot.cursor),
    reconciled_session_cursors:
      sessionId && snapshotFloor !== null ? { [sessionId]: snapshotFloor } : {},
    deleted_message_cursors: {},
    cleared_session_cursors: {},
  };
}

function reduceTranscriptBatch(
  base: TranscriptState,
  frames: readonly TransportFrame[],
  sessionId: string,
): TranscriptState {
  // Contained per frame: one unreadable frame becomes a typed gap instead
  // of discarding its batch and throwing into the workspace error boundary.
  const { entities: reduced, gaps } = reduceFramesContained(base.entities, frames);
  const nextEntities = gaps.length
    ? { ...reduced, gaps: [...reduced.gaps, ...gaps].slice(-MAX_RETAINED_GAPS) }
    : reduced;

  const removal = analyzeHistoryRemovalFrames(base.entities, frames, gaps, sessionId);
  if (removal.deletedIds.size === 0 && !removal.unverifiedRollback && !removal.cleared) {
    return { ...base, entities: nextEntities };
  }

  const nextHistoryMutationVersion = base.historyMutationVersion + 1;
  const rollbackError = t`Transcript history changed after a rollback. Reload the transcript to verify earlier messages.`;

  if (removal.unverifiedRollback) {
    return {
      ...base,
      historyMutationVersion: nextHistoryMutationVersion,
      entities: nextEntities,
      pagination: {
        ...base.pagination,
        nextCursor: null,
        loading: false,
        startReached: false,
        stalled: true,
        cursorInvalidated: true,
        error: rollbackError,
      },
    };
  }

  if (removal.cleared) {
    return {
      ...base,
      historyMutationVersion: nextHistoryMutationVersion,
      entities: nextEntities,
      pagination: {
        nextCursor: null,
        seenCursors: [],
        loading: false,
        startReached: true,
        stalled: false,
        cursorInvalidated: false,
        error: undefined,
      },
    };
  }

  const actuallyRemoved = [...removal.deletedIds].filter(
    (id) => !(id in nextEntities.messages) && !removal.upsertedInBatch.has(id),
  );
  if (!base.pagination.startReached) {
    const cursorDeleted =
      base.pagination.nextCursor !== null &&
      (removal.deletedIds.has(base.pagination.nextCursor) ||
        (base.pagination.nextCursor in base.entities.messages &&
          !(base.pagination.nextCursor in nextEntities.messages)));
    if (cursorDeleted) {
      return {
        ...base,
        historyMutationVersion: nextHistoryMutationVersion,
        entities: nextEntities,
        pagination: {
          ...base.pagination,
          nextCursor: null,
          loading: false,
          startReached: false,
          stalled: true,
          cursorInvalidated: true,
          error: rollbackError,
        },
      };
    }
    return {
      ...base,
      historyMutationVersion: nextHistoryMutationVersion,
      entities: nextEntities,
      pagination: base.pagination.loading
        ? { ...base.pagination, loading: false }
        : base.pagination,
    };
  }

  // On a previously complete history, only a contiguous suffix rollback of
  // messages we actually held preserves complete turn-history continuity.
  if (
    actuallyRemoved.length > 0 &&
    !isContiguousTailRemoval(base.entities.messages, nextEntities.messages, sessionId, actuallyRemoved)
  ) {
    return {
      ...base,
      historyMutationVersion: nextHistoryMutationVersion,
      entities: nextEntities,
      pagination: {
        ...base.pagination,
        nextCursor: null,
        loading: false,
        startReached: false,
        stalled: true,
        cursorInvalidated: true,
        error: rollbackError,
      },
    };
  }

  return {
    ...base,
    historyMutationVersion: nextHistoryMutationVersion,
    entities: nextEntities,
    pagination: base.pagination.loading ? { ...base.pagination, loading: false } : base.pagination,
  };
}

function snapshotDiffers(
  previous: Pick<TranscriptSnapshot, 'cursor' | 'next_cursor' | 'messages'>,
  next: Pick<TranscriptSnapshot, 'cursor' | 'next_cursor' | 'messages'>,
): boolean {
  if (
    previous.cursor !== next.cursor ||
    previous.next_cursor !== next.next_cursor ||
    previous.messages.length !== next.messages.length
  ) {
    return true;
  }
  return previous.messages.some((message, index) => {
    const candidate = next.messages[index];
    return (
      !candidate ||
      message.id !== candidate.id ||
      message.run_id !== candidate.run_id ||
      message.completed_at !== candidate.completed_at ||
      message.stop_reason !== candidate.stop_reason ||
      Boolean(message.error_info) !== Boolean(candidate.error_info)
    );
  });
}

function isLiveHistoryEventForSession(
  frame: TransportFrame,
  sessionId: string,
  reconciledFloor: number | null,
): boolean {
  const framePos = parseTimelineCursor(frame.cursor);
  if (reconciledFloor !== null && framePos !== null && framePos <= reconciledFloor) {
    return false;
  }
  const data = frame.data as
    | {
        entity_id?: unknown;
        scope?: { session_id?: unknown };
        payload?: { id?: unknown; session_id?: unknown };
      }
    | null
    | undefined;
  const targetSessionId =
    (typeof data?.payload?.session_id === 'string' && data.payload.session_id) ||
    (typeof data?.payload?.id === 'string' && data.payload.id.length > 0 ? data.payload.id : '') ||
    (typeof data?.scope?.session_id === 'string' && data.scope.session_id) ||
    (typeof data?.entity_id === 'string' ? data.entity_id : '');
  return targetSessionId === sessionId;
}

function analyzeHistoryRemovalFrames(
  base: EntityState,
  frames: readonly TransportFrame[],
  gaps: readonly TransportGap[],
  sessionId: string,
): {
  deletedIds: Set<string>;
  upsertedInBatch: Set<string>;
  unverifiedRollback: boolean;
  cleared: boolean;
} {
  const refusedKeys =
    gaps.length > 0 ? new Set(gaps.map((gap) => `${gap.event_name}\0${gap.cursor}`)) : null;
  const processedCursors = new Set(base.processed_cursors);
  const reconciledFloor = base.reconciled_session_cursors?.[sessionId];
  const deletedIds = new Set<string>();
  const upsertedInBatch = new Set<string>();
  let unverifiedRollback = false;
  let cleared = false;

  for (const frame of frames) {
    if (refusedKeys?.has(`${frame.eventName}\0${frame.cursor}`)) continue;
    if (
      frame.cursor &&
      (processedCursors.has(frame.cursor) || processedCursors.has(`${sessionId}\0${frame.cursor}`))
    ) {
      continue;
    }

    if (frame.eventName === 'message.upserted') {
      const data = frame.data as
        | { payload?: { id?: unknown; session_id?: unknown } }
        | null
        | undefined;
      if (
        data?.payload?.session_id === sessionId &&
        typeof data.payload.id === 'string' &&
        data.payload.id.length > 0
      ) {
        upsertedInBatch.add(data.payload.id);
      }
      continue;
    }

    const isSessionHistoryMutation =
      frame.eventName === 'session.cleared' ||
      frame.eventName === 'session.undo' ||
      frame.eventName === 'session.rewind';
    if (!isSessionHistoryMutation && frame.eventName !== 'message.deleted') {
      continue;
    }

    const data = frame.data as
      | {
          entity_id?: unknown;
          entity_revision?: unknown;
          scope?: { session_id?: unknown };
          payload?: {
            id?: unknown;
            message_id?: unknown;
            session_id?: unknown;
            deleted_message_ids?: unknown;
          };
        }
      | null
      | undefined;

    const entityId = typeof data?.entity_id === 'string' ? data.entity_id : undefined;
    const entityRevision =
      typeof data?.entity_revision === 'number' ? data.entity_revision : undefined;
    const framePos = parseTimelineCursor(frame.cursor, entityRevision);
    const floorPos = isSessionHistoryMutation ? framePos : parseTimelineCursor(frame.cursor);
    if (reconciledFloor !== undefined && floorPos !== null && floorPos <= reconciledFloor) {
      continue;
    }
    if (
      !isSessionHistoryMutation &&
      entityId &&
      entityRevision !== undefined &&
      entityRevision <= (base.revisions[entityId] ?? -1)
    ) {
      continue;
    }

    const targetSessionId =
      (typeof data?.payload?.session_id === 'string' && data.payload.session_id) ||
      (frame.eventName.startsWith('session.') &&
      typeof data?.payload?.id === 'string' &&
      data.payload.id.length > 0
        ? data.payload.id
        : '') ||
      (typeof data?.scope?.session_id === 'string' && data.scope.session_id) ||
      (frame.eventName.startsWith('session.') && entityId ? entityId : '');
    if (targetSessionId !== sessionId) continue;

    const previousCleared = base.cleared_session_cursors?.[sessionId];
    if (
      isSessionHistoryMutation &&
      framePos !== null &&
      previousCleared !== undefined &&
      framePos <= previousCleared
    ) {
      continue;
    }

    const isAliveAtOrAfter = (messageId: string): boolean => {
      if (framePos === null) return false;
      const aliveCursor =
        base.message_snapshot_cursors?.[sessionMessageCursorKey(sessionId, messageId)];
      return aliveCursor !== undefined && framePos <= aliveCursor;
    };

    if (frame.eventName === 'message.deleted') {
      const messageId =
        (typeof data?.payload?.message_id === 'string' && data.payload.message_id) ||
        (typeof data?.payload?.id === 'string' && data.payload.id) ||
        entityId ||
        '';
      if (!messageId) {
        unverifiedRollback = true;
      } else if (!isAliveAtOrAfter(messageId)) {
        deletedIds.add(messageId);
      }
      continue;
    }

    if (frame.eventName === 'session.cleared') {
      cleared = true;
      continue;
    }

    const rawIds = Array.isArray(data?.payload?.deleted_message_ids)
      ? data.payload.deleted_message_ids.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        )
      : [];
    if (rawIds.length === 0) {
      unverifiedRollback = true;
      continue;
    }
    for (const id of rawIds) {
      if (!isAliveAtOrAfter(id)) deletedIds.add(id);
    }
  }

  return { deletedIds, upsertedInBatch, unverifiedRollback, cleared };
}

function isContiguousTailRemoval(
  baseMessages: EntityState['messages'],
  nextMessages: EntityState['messages'],
  sessionId: string,
  removedIds: readonly string[],
): boolean {
  const ordered = Object.values(baseMessages)
    .filter((message): message is Message => message.session_id === sessionId)
    .sort((left, right) => left.created_at.localeCompare(right.created_at));
  const indexById = new Map(ordered.map((message, index) => [message.id, index]));
  let earliestRemovedIndex = ordered.length;
  for (const id of removedIds) {
    const index = indexById.get(id);
    if (index === undefined) return false;
    if (index < earliestRemovedIndex) earliestRemovedIndex = index;
  }
  const removedSet = new Set(removedIds);
  for (let index = earliestRemovedIndex; index < ordered.length; index += 1) {
    const candidate = ordered[index]!;
    if (!removedSet.has(candidate.id) && candidate.id in nextMessages) {
      return false;
    }
  }
  return true;
}

function retainActiveEntitiesForSession<T>(
  current: Readonly<Record<string, T>>,
  incoming: Readonly<Record<string, T>>,
  sessionId: string,
): Record<string, T> {
  let merged: Record<string, T> | undefined;
  for (const [id, entity] of Object.entries(current)) {
    if (id in incoming) continue;
    const entitySessionId =
      entity && typeof entity === 'object' && 'session_id' in entity
        ? (entity as { session_id?: unknown }).session_id
        : undefined;
    if (entitySessionId !== sessionId) continue;
    if (!isActiveWorkEntity(entity)) continue;
    merged ??= { ...incoming };
    merged[id] = entity;
  }
  return merged ?? { ...incoming };
}

function mergeOlderPageIntoEntities(
  base: EntityState,
  page: TranscriptSnapshot,
  sessionId: string,
): { entities: EntityState; newlyAddedCount: number; staleRollbackPage: boolean } {
  const existingDeleted = base.deleted_message_cursors ?? {};
  const maxDeletedCursor = maxDeletedCursorForSession(existingDeleted, sessionId);
  const clearedCursor = base.cleared_session_cursors?.[sessionId];
  const rollbackFloor =
    maxDeletedCursor !== null && clearedCursor !== undefined
      ? Math.max(maxDeletedCursor, clearedCursor)
      : maxDeletedCursor !== null
        ? maxDeletedCursor
        : (clearedCursor ?? null);
  const pageCursor = parseSnapshotCursor(page.cursor);
  // A page whose snapshot cursor predates (or cannot be proved at/after) a
  // recorded rollback or clear in this session belongs to an older timeline:
  // never merge its rows or unlock completeness.
  if (rollbackFloor !== null && (pageCursor === null || pageCursor < rollbackFloor)) {
    return { entities: base, newlyAddedCount: 0, staleRollbackPage: true };
  }

  const incomingCursors = messageSnapshotCursors(page.messages, page.cursor);
  const acceptedMessages: EntityState['messages'] = {};
  let nextSnapshotCursors = base.message_snapshot_cursors
    ? { ...base.message_snapshot_cursors }
    : undefined;
  let nextDeletedCursors: Record<string, number> | undefined;
  let snapshotCursorsChanged = false;
  let deletedCursorsChanged = false;
  let newlyAddedCount = 0;

  for (const message of page.messages) {
    const key = sessionMessageCursorKey(message.session_id, message.id);
    const snapCursor = incomingCursors[key];
    const delCursor = existingDeleted[key];
    if (delCursor !== undefined && (snapCursor === undefined || snapCursor < delCursor)) {
      return { entities: base, newlyAddedCount: 0, staleRollbackPage: true };
    }
    acceptedMessages[message.id] = message;
    if (message.session_id === sessionId && !(message.id in base.messages)) {
      newlyAddedCount += 1;
    }
    if (snapCursor !== undefined) {
      nextSnapshotCursors ??= {};
      const prevSnap = nextSnapshotCursors[key];
      if (prevSnap === undefined || snapCursor > prevSnap) {
        nextSnapshotCursors[key] = snapCursor;
        snapshotCursorsChanged = true;
      }
      if (delCursor !== undefined) {
        nextDeletedCursors ??= { ...existingDeleted };
        delete nextDeletedCursors[key];
        deletedCursorsChanged = true;
      }
    }
  }

  if (newlyAddedCount === 0) {
    return { entities: base, newlyAddedCount: 0, staleRollbackPage: false };
  }

  // Older page rows sit under live/newer rows so live updates win.
  const next: EntityState = {
    ...base,
    messages: { ...acceptedMessages, ...base.messages },
    tools: { ...recordById(page.tools), ...base.tools },
    tasks: { ...recordById(page.tasks), ...base.tasks },
    subagents: { ...recordById(page.subagents), ...base.subagents },
    artifacts: { ...recordById(page.artifacts), ...base.artifacts },
    surfaces: {
      ...mergePagedA2uiSurfaces(base.surfaces, page, sessionId, base.deleted_message_cursors),
      ...base.surfaces,
    },
    ...(snapshotCursorsChanged && nextSnapshotCursors
      ? { message_snapshot_cursors: nextSnapshotCursors }
      : {}),
    ...(deletedCursorsChanged && nextDeletedCursors
      ? { deleted_message_cursors: nextDeletedCursors }
      : {}),
  };

  return { entities: next, newlyAddedCount, staleRollbackPage: false };
}
