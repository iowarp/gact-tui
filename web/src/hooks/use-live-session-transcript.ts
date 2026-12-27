import {
  createEntityState,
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
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import {
  dispatchA2uiVisualRequestFrame,
  notifyA2uiViewersReconnected,
} from '@/components/clio/a2ui-viewer-reporter';
import { recordById } from '@/lib/entities';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { STREAM_RECONNECT_BASE_MS, TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { FrameBatcher } from '@/lib/streaming/frame-batcher';
import { reduceFramesContained } from '@/lib/streaming/frame-reduction';
import { abortableDelay, streamReconnectStep } from '@/lib/streaming/reconnect';
import { useConnectionSettings } from '@/providers/connection-provider';
import { MAX_RETAINED_FRAME_GAPS } from '@/store/live-store';
import type { EarlierMessages } from './use-earlier-messages';
import { useRepository } from './use-repository';

export type LiveTranscriptHistory =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'complete' }
  | { status: 'partial'; reason: 'tail' | 'stalled' | 'gap'; error?: string };

const MAX_RETAINED_GAPS = MAX_RETAINED_FRAME_GAPS;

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

export function useLiveSessionTranscript(
  workspaceId: string,
  sessionId: string | undefined,
  view: string,
  options?: LiveSessionTranscriptOptions,
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const stateKey = `${scope}\u0000${sessionId ?? ''}\u0000${view}`;
  const onAuthoritativeRestoreRef = useRef(options?.onAuthoritativeRestore);
  const transcript = useQuery({
    queryKey: queryKeys.key('transcript', scope, sessionId, view),
    queryFn: ({ signal }) =>
      repository.transcript(sessionId!, signal, { limit: TRANSCRIPT_PAGE_SIZE }),
    enabled: Boolean(sessionId),
  });
  const refetchTranscriptRef = useRef(transcript.refetch);
  useLayoutEffect(() => {
    onAuthoritativeRestoreRef.current = options?.onAuthoritativeRestore;
    refetchTranscriptRef.current = transcript.refetch;
  });
  const queryRevision = transcript.data ? transcript.dataUpdatedAt : 0;
  const querySnapshotRevision = transcript.data ? `q:${queryRevision}` : '';
  const initialStateForQuery = useMemo<TranscriptState>(
    () =>
      createTranscriptState(
        stateKey,
        sessionId,
        transcript.data,
        queryRevision,
        transcript.data,
        querySnapshotRevision,
      ),
    [queryRevision, querySnapshotRevision, sessionId, stateKey, transcript.data],
  );
  const reconnectRevisionRef = useRef(0);
  const [rawState, setTranscriptState] = useState<TranscriptState>(initialStateForQuery);
  const state = matchesQueryState(rawState, stateKey, transcript.data, queryRevision)
    ? rawState
    : initialStateForQuery;
  const { activeSnapshot, activeRevision, historyMutationVersion, entities, pagination } = state;

  useEffect(() => {
    if (!sessionId || !transcript.data) return;
    const controller = new AbortController();
    const snapshot = transcript.data;
    const snapshotRevision = `q:${queryRevision}`;
    let cursor = snapshot.cursor;
    let latestSnapshot = snapshot;
    let reconciledFloor = parseSnapshotCursor(snapshot.cursor);
    let currentAttemptRevision = snapshotRevision;
    let activeBatcher: FrameBatcher<TransportFrame> | null = null;
    let restoreQueued = false;
    let restorePending = false;

    const scheduleAuthoritativeRestore = (refetchTranscript: boolean) => {
      restorePending = true;
      if (restoreQueued || controller.signal.aborted) return;
      restoreQueued = true;
      queueMicrotask(() => {
        restoreQueued = false;
        if (controller.signal.aborted) return;
        onAuthoritativeRestoreRef.current?.();
        if (refetchTranscript) {
          void refetchTranscriptRef.current({ cancelRefetch: true });
        }
      });
    };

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
      activeBatcher?.stop({ flush: false });
      const batcher = new FrameBatcher<TransportFrame>((frames) => {
        if (controller.signal.aborted || currentAttemptRevision !== attemptRevision) return;
        updateForCurrentAttempt(attemptRevision, (base) =>
          reduceTranscriptBatch(base, frames, sessionId),
        );
      });
      activeBatcher = batcher;
      return batcher;
    };

    void (async () => {
      let reconnectDelay = STREAM_RECONNECT_BASE_MS;
      while (!controller.signal.aborted) {
        const attemptRevision = currentAttemptRevision;
        const attemptBatcher = startAttemptBatcher(attemptRevision);
        let lastError: unknown;
        try {
          for await (const frame of repository.stream(
            { connection_id: 'active', workspace_id: workspaceId, session_id: sessionId },
            cursor,
            controller.signal,
          )) {
            reconnectDelay = STREAM_RECONNECT_BASE_MS;
            if (frame.cursor) cursor = frame.cursor;
            updateForCurrentAttempt(attemptRevision, (base) =>
              base.entities.stream === 'live' || base.entities.stream === 'gapped'
                ? base
                : { ...base, entities: { ...base.entities, stream: 'live' } },
            );
            attemptBatcher.push(frame);
            if (
              frame.eventName === 'message.deleted' ||
              frame.eventName === 'session.undo' ||
              frame.eventName === 'session.rewind' ||
              frame.eventName === 'stream.gap'
            ) {
              attemptBatcher.flush();
            }
            if (
              (frame.eventName === 'session.rewind' || frame.eventName === 'session.undo') &&
              isLiveHistoryEventForSession(frame, sessionId, reconciledFloor)
            ) {
              scheduleAuthoritativeRestore(true);
            }
            // An A2UI surface in this panel claims the capture requests named for it.
            dispatchA2uiVisualRequestFrame(frame);
          }
        } catch (error) {
          if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
            attemptBatcher.stop({ flush: false });
            if (activeBatcher === attemptBatcher) activeBatcher = null;
            break;
          }
          lastError = error;
        }
        if (controller.signal.aborted) {
          attemptBatcher.stop({ flush: false });
          if (activeBatcher === attemptBatcher) activeBatcher = null;
          break;
        }
        // Flush any valid frames still queued behind a suspended rAF (e.g. hidden tab)
        // now that cursor already advanced past them. Stopping the batcher here keeps
        // those frames if reconnect refetch fails, while preventing any late rAF callback
        // from firing after an authoritative reconnect snapshot replaces this attempt.
        attemptBatcher.stop({ flush: true });
        if (activeBatcher === attemptBatcher) activeBatcher = null;
        updateForCurrentAttempt(attemptRevision, (base) => ({
          ...base,
          entities: { ...base.entities, stream: 'reconnecting' },
        }));
        const step = streamReconnectStep(reconnectDelay, lastError);
        await abortableDelay(controller, step.waitMs);
        reconnectDelay = step.nextBackoffMs;
        if (controller.signal.aborted) break;
        try {
          const [fresh, surfaces] = await Promise.all([
            repository.transcript(sessionId, controller.signal, { limit: TRANSCRIPT_PAGE_SIZE }),
            repository.surfaces(sessionId, controller.signal),
          ]);
          if (controller.signal.aborted) break;
          cursor = fresh.cursor ?? cursor;
          const reconciledSnapshot: TranscriptSnapshot = {
            ...fresh,
            surfaces: Object.values({
              ...recordById(fresh.surfaces),
              ...recordById(surfaces),
            }),
          };
          const snapshotChanged = snapshotDiffers(latestSnapshot, reconciledSnapshot);
          latestSnapshot = reconciledSnapshot;
          reconciledFloor = parseSnapshotCursor(reconciledSnapshot.cursor) ?? reconciledFloor;
          reconnectRevisionRef.current += 1;
          const nextRevision = `r:${reconnectRevisionRef.current}`;
          currentAttemptRevision = nextRevision;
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
            return {
              ...createTranscriptState(
                stateKey,
                sessionId,
                snapshot,
                queryRevision,
                reconciledSnapshot,
                nextRevision,
                base.entities.stream === 'gapped' ? 'reconnecting' : base.entities.stream,
              ),
              // A clean server snapshot replaces the pre-reconnect view and clears
              // earlier stream parse gaps; pagination evidence resets with activeRevision.
              historyMutationVersion: base.historyMutationVersion + 1,
            };
          });
          if (snapshotChanged || restorePending) {
            restorePending = false;
            onAuthoritativeRestoreRef.current?.();
          }
        } catch {
          if (controller.signal.aborted) break;
          // If the service is still down, the next stream attempt will back off and retry.
        }
        notifyA2uiViewersReconnected();
      }
    })();

    return () => {
      controller.abort();
      activeBatcher?.stop({ flush: false });
      activeBatcher = null;
    };
  }, [queryRevision, repository, sessionId, stateKey, transcript.data, workspaceId]);

  const olderRequestRef = useRef<{ id: number; controller: AbortController } | null>(null);
  const nextOlderRequestIdRef = useRef(0);
  const activeContextRef = useRef({
    key: stateKey,
    querySnapshot: transcript.data,
    queryRevision,
    revision: activeRevision,
    snapshot: activeSnapshot,
    historyMutationVersion,
  });

  useEffect(() => {
    activeContextRef.current = {
      key: stateKey,
      querySnapshot: transcript.data,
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
    stateKey,
    transcript.data,
  ]);

  const messages = useMemo(
    () =>
      Object.values(entities.messages)
        .filter((message): message is Message => message.session_id === sessionId)
        .sort((left, right) => left.created_at.localeCompare(right.created_at)),
    [sessionId, entities.messages],
  );

  const reload = useCallback(() => {
    if (!sessionId) return;
    void transcript.refetch({ cancelRefetch: true });
  }, [sessionId, transcript]);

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
    const requestQuerySnapshot = transcript.data;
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
            // A page that adds no earlier messages must never unlock startReached or spin.
            return {
              ...current,
              pagination: {
                ...current.pagination,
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
    reload,
    repository,
    sessionId,
    stateKey,
    transcript.data,
  ]);

  const earlier = useMemo<EarlierMessages | undefined>(
    () =>
      activeSnapshot?.next_cursor || pagination.cursorInvalidated
        ? {
            hasEarlier,
            loading: pagination.loading || (pagination.cursorInvalidated && transcript.isFetching),
            error: pagination.error,
            load: loadEarlier,
          }
        : undefined,
    [
      activeSnapshot?.next_cursor,
      hasEarlier,
      loadEarlier,
      pagination.cursorInvalidated,
      pagination.error,
      pagination.loading,
      transcript.isFetching,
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
      (entities.streamGaps ?? 0) > 0
    ) {
      return { status: 'partial', reason: 'gap' };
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
    pagination.error,
    pagination.stalled,
    pagination.startReached,
    sessionId,
    transcript.error?.message,
    transcript.isFetching,
    transcript.isPending,
  ]);

  return { entities, messages, transcript, earlier, history, reload };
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
  if (removal.deletedIds.size === 0 && !removal.unverifiedRollback) {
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
  previous: Pick<TranscriptSnapshot, 'cursor' | 'messages'>,
  next: Pick<TranscriptSnapshot, 'cursor' | 'messages'>,
): boolean {
  if (previous.cursor !== next.cursor || previous.messages.length !== next.messages.length) {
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
): { deletedIds: Set<string>; upsertedInBatch: Set<string>; unverifiedRollback: boolean } {
  const refusedKeys =
    gaps.length > 0 ? new Set(gaps.map((gap) => `${gap.event_name}\0${gap.cursor}`)) : null;
  const processedCursors = new Set(base.processed_cursors);
  const reconciledFloor = base.reconciled_session_cursors?.[sessionId];
  const deletedIds = new Set<string>();
  const upsertedInBatch = new Set<string>();
  let unverifiedRollback = false;

  for (const frame of frames) {
    if (refusedKeys?.has(`${frame.eventName}\0${frame.cursor}`)) continue;
    if (frame.cursor && processedCursors.has(frame.cursor)) continue;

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

    if (
      frame.eventName !== 'message.deleted' &&
      frame.eventName !== 'session.undo' &&
      frame.eventName !== 'session.rewind'
    ) {
      continue;
    }

    const frameTimelinePos = parseTimelineCursor(frame.cursor);
    if (
      reconciledFloor !== undefined &&
      frameTimelinePos !== null &&
      frameTimelinePos <= reconciledFloor
    ) {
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
    if (entityId && entityRevision !== undefined && entityRevision <= (base.revisions[entityId] ?? -1)) {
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

    const framePos = parseTimelineCursor(frame.cursor, entityRevision);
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

  return { deletedIds, upsertedInBatch, unverifiedRollback };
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

function maxDeletedCursorForSession(
  deletedCursors: Record<string, number> | undefined,
  sessionId: string,
): number | null {
  if (!deletedCursors) return null;
  const prefix = `${sessionId}\0`;
  let maxCursor: number | null = null;
  for (const [key, cursor] of Object.entries(deletedCursors)) {
    if (!key.startsWith(prefix)) continue;
    if (maxCursor === null || cursor > maxCursor) maxCursor = cursor;
  }
  return maxCursor;
}

function mergeOlderPageIntoEntities(
  base: EntityState,
  page: TranscriptSnapshot,
  sessionId: string,
): { entities: EntityState; newlyAddedCount: number; staleRollbackPage: boolean } {
  const existingDeleted = base.deleted_message_cursors ?? {};
  const maxDeletedCursor = maxDeletedCursorForSession(existingDeleted, sessionId);
  const pageCursor = parseSnapshotCursor(page.cursor);
  // A page whose snapshot cursor predates (or cannot be proved at/after) a
  // recorded rollback in this session belongs to a pre-rollback timeline: never
  // merge its rows or unlock completeness.
  if (maxDeletedCursor !== null && (pageCursor === null || pageCursor < maxDeletedCursor)) {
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
    surfaces: { ...recordById(page.surfaces), ...base.surfaces },
    ...(snapshotCursorsChanged && nextSnapshotCursors
      ? { message_snapshot_cursors: nextSnapshotCursors }
      : {}),
    ...(deletedCursorsChanged && nextDeletedCursors
      ? { deleted_message_cursors: nextDeletedCursors }
      : {}),
  };

  return { entities: next, newlyAddedCount, staleRollbackPage: false };
}
