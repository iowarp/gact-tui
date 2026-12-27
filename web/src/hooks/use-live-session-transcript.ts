import {
  createEntityState,
  type EntityState,
  type Message,
  type TranscriptSnapshot,
  type TransportFrame,
} from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

/**
 * A secondary session's transcript kept live beside the main conversation: a
 * child agent open in the canvas, or a read-only side conversation.
 *
 * Fetches the newest page once (older pages load on request, like the main
 * conversation, so a long child transcript is never read whole), then follows the session's own stream from the
 * snapshot cursor, reconnecting with backoff when the service closes it. The
 * main live store is never touched: this state belongs to the panel showing it.
 *
 * @param view - Distinguishes the snapshot cache entry of each surface that
 *   shows the same session (e.g. `'canvas'`, `'aside'`).
 */
export function useLiveSessionTranscript(
  workspaceId: string,
  sessionId: string | undefined,
  view: string,
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const transcript = useQuery({
    queryKey: queryKeys.key('transcript', scope, sessionId, view),
    queryFn: ({ signal }) =>
      repository.transcript(sessionId!, signal, { limit: TRANSCRIPT_PAGE_SIZE }),
    enabled: Boolean(sessionId),
  });
  const queryRevision = transcript.data ? transcript.dataUpdatedAt : 0;
  const querySnapshotRevision = transcript.data ? `q:${queryRevision}` : '';
  const snapshotEntities = useMemo(
    () => (transcript.data ? stateFromSnapshot(transcript.data) : createEntityState()),
    [transcript.data],
  );
  const reconnectRevisionRef = useRef(0);
  const [liveState, setLiveState] = useState<{
    scope: string;
    querySnapshot?: TranscriptSnapshot;
    queryRevision: number;
    activeSnapshot?: TranscriptSnapshot;
    activeRevision: string;
    entities: EntityState;
  }>(() => ({
    scope,
    querySnapshot: transcript.data,
    queryRevision,
    activeSnapshot: transcript.data,
    activeRevision: querySnapshotRevision,
    entities: snapshotEntities,
  }));
  const liveMatchesQuery =
    liveState.scope === scope &&
    liveState.querySnapshot === transcript.data &&
    liveState.queryRevision === queryRevision;
  const activeSnapshot = liveMatchesQuery ? liveState.activeSnapshot : transcript.data;
  const activeRevision = liveMatchesQuery ? liveState.activeRevision : querySnapshotRevision;
  const liveEntities = liveMatchesQuery ? liveState.entities : snapshotEntities;

  useEffect(() => {
    if (!sessionId || !transcript.data) return;
    const controller = new AbortController();
    const snapshot = transcript.data;
    const snapshotRevision = `q:${queryRevision}`;
    let cursor = snapshot.cursor;
    const updateEntities = (project: (base: EntityState) => EntityState) => {
      setLiveState((current) => {
        const matches =
          current.scope === scope &&
          current.querySnapshot === snapshot &&
          current.queryRevision === queryRevision;
        const base = matches ? current.entities : snapshotEntities;
        return {
          scope,
          querySnapshot: snapshot,
          queryRevision,
          activeSnapshot: matches ? current.activeSnapshot : snapshot,
          activeRevision: matches ? current.activeRevision : snapshotRevision,
          entities: project(base),
        };
      });
    };
    const batcher = new FrameBatcher<TransportFrame>((frames) => {
      updateEntities((base) => {
        // Contained per frame: one unreadable frame becomes a typed gap instead
        // of discarding its batch and throwing into the workspace error boundary.
        const { entities, gaps } = reduceFramesContained(base, frames);
        return gaps.length
          ? { ...entities, gaps: [...entities.gaps, ...gaps].slice(-MAX_RETAINED_FRAME_GAPS) }
          : entities;
      });
    });

    void (async () => {
      let reconnectDelay = STREAM_RECONNECT_BASE_MS;
      while (!controller.signal.aborted) {
        let lastError: unknown;
        try {
          for await (const frame of repository.stream(
            { connection_id: 'active', workspace_id: workspaceId, session_id: sessionId },
            cursor,
            controller.signal,
          )) {
            reconnectDelay = STREAM_RECONNECT_BASE_MS;
            if (frame.cursor) cursor = frame.cursor;
            updateEntities((base) => (base.stream === 'live' ? base : { ...base, stream: 'live' }));
            batcher.push(frame);
            // An A2UI surface in this panel claims the capture requests named for it.
            dispatchA2uiVisualRequestFrame(frame);
          }
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error instanceof Error && error.name === 'AbortError') break;
          lastError = error;
        }
        if (controller.signal.aborted) break;
        updateEntities((base) => ({ ...base, stream: 'reconnecting' }));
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
          const reconciled = stateFromSnapshot(reconciledSnapshot);
          reconnectRevisionRef.current += 1;
          const nextRevision = `r:${reconnectRevisionRef.current}`;
          setLiveState((current) => {
            const matches =
              current.scope === scope &&
              current.querySnapshot === snapshot &&
              current.queryRevision === queryRevision;
            const base = matches ? current.entities : snapshotEntities;
            return {
              scope,
              querySnapshot: snapshot,
              queryRevision,
              activeSnapshot: reconciledSnapshot,
              activeRevision: nextRevision,
              entities: {
                ...reconciled,
                stream: base.stream,
                // A clean server snapshot replaces the pre-reconnect view and clears
                // earlier stream parse gaps; pagination evidence resets with activeRevision.
                gaps: [],
              },
            };
          });
        } catch {
          // If the service is still down, the next stream attempt will back off and retry.
        }
        notifyA2uiViewersReconnected();
      }
    })();

    return () => {
      controller.abort();
      batcher.stop({ flush: false });
    };
  }, [queryRevision, scope, sessionId, repository, snapshotEntities, transcript.data, workspaceId]);

  const olderKey = `${scope}\u0000${sessionId ?? ''}\u0000${view}`;
  const [rawOlder, setOlder] = useState<OlderPages>(() =>
    emptyOlderPages(olderKey, activeRevision, activeSnapshot),
  );
  const older =
    rawOlder.key === olderKey &&
    rawOlder.revision === activeRevision &&
    rawOlder.snapshot === activeSnapshot
      ? rawOlder
      : emptyOlderPages(olderKey, activeRevision, activeSnapshot);

  const olderRequestRef = useRef<{ id: number; controller: AbortController } | null>(null);
  const nextOlderRequestIdRef = useRef(0);
  const activeContextRef = useRef({
    key: olderKey,
    revision: activeRevision,
    snapshot: activeSnapshot,
  });
  const liveMessagesRef = useRef(liveEntities.messages);

  useEffect(() => {
    activeContextRef.current = {
      key: olderKey,
      revision: activeRevision,
      snapshot: activeSnapshot,
    };
    olderRequestRef.current?.controller.abort();
    olderRequestRef.current = null;
    return () => {
      olderRequestRef.current?.controller.abort();
      olderRequestRef.current = null;
    };
  }, [activeRevision, activeSnapshot, olderKey]);

  useEffect(() => {
    liveMessagesRef.current = liveEntities.messages;
  }, [liveEntities.messages]);

  // Older pages sit under the live state: a live update of a message wins.
  const entities = useMemo(
    () =>
      older.messages === EMPTY_RECORD
        ? liveEntities
        : {
            ...liveEntities,
            messages: { ...older.messages, ...liveEntities.messages },
            tools: { ...older.tools, ...liveEntities.tools },
            tasks: { ...older.tasks, ...liveEntities.tasks },
            subagents: { ...older.subagents, ...liveEntities.subagents },
            artifacts: { ...older.artifacts, ...liveEntities.artifacts },
            surfaces: { ...older.surfaces, ...liveEntities.surfaces },
          },
    [liveEntities, older],
  );

  const messages = useMemo(
    () =>
      Object.values(entities.messages)
        .filter((message): message is Message => message.session_id === sessionId)
        .sort((left, right) => left.created_at.localeCompare(right.created_at)),
    [sessionId, entities.messages],
  );

  const hasEarlier = Boolean(
    sessionId && activeSnapshot?.next_cursor && older.nextCursor && !older.startReached,
  );
  const loadEarlier = useCallback(() => {
    const requestCursor = older.nextCursor;
    if (
      !sessionId ||
      !activeSnapshot ||
      !requestCursor ||
      !hasEarlier ||
      older.loading ||
      olderRequestRef.current
    ) {
      return;
    }
    const requestKey = olderKey;
    const requestRevision = activeRevision;
    const requestSnapshot = activeSnapshot;
    const controller = new AbortController();
    nextOlderRequestIdRef.current += 1;
    const requestId = nextOlderRequestIdRef.current;
    olderRequestRef.current = { id: requestId, controller };

    setOlder((current) => {
      const base =
        current.key === requestKey &&
        current.revision === requestRevision &&
        current.snapshot === requestSnapshot
          ? current
          : emptyOlderPages(requestKey, requestRevision, requestSnapshot);
      return { ...base, loading: true, error: undefined };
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
          active.revision !== requestRevision ||
          active.snapshot !== requestSnapshot
        ) {
          return;
        }
        olderRequestRef.current = null;
        setOlder((current) => {
          const base =
            current.key === requestKey &&
            current.revision === requestRevision &&
            current.snapshot === requestSnapshot
              ? current
              : emptyOlderPages(requestKey, requestRevision, requestSnapshot);
          if (base.nextCursor !== requestCursor) return current;

          const liveMessages = liveMessagesRef.current;
          const sessionPageMessages = page.messages.filter(
            (message) => message.session_id === sessionId,
          );
          const newlyAdded = sessionPageMessages.filter(
            (message) => !(message.id in base.messages) && !(message.id in liveMessages),
          );
          const nextPageCursor = page.next_cursor ?? null;
          const seenAfterRequest = base.seenCursors.includes(requestCursor)
            ? base.seenCursors
            : [...base.seenCursors, requestCursor];

          if (newlyAdded.length === 0) {
            // A page that adds no earlier messages must never unlock startReached or spin.
            return {
              ...base,
              loading: false,
              startReached: false,
              stalled: true,
              error: t`Earlier messages did not advance toward the start of the transcript.`,
            };
          }

          const merged = {
            messages: { ...base.messages, ...recordById(page.messages) },
            tools: { ...base.tools, ...recordById(page.tools) },
            tasks: { ...base.tasks, ...recordById(page.tasks) },
            subagents: { ...base.subagents, ...recordById(page.subagents) },
            artifacts: { ...base.artifacts, ...recordById(page.artifacts) },
            surfaces: { ...base.surfaces, ...recordById(page.surfaces) },
          };

          if (nextPageCursor && seenAfterRequest.includes(nextPageCursor)) {
            return {
              ...base,
              ...merged,
              seenCursors: seenAfterRequest,
              loading: false,
              startReached: false,
              stalled: true,
              error: t`Earlier message pagination repeated a cursor before reaching the start.`,
            };
          }

          return {
            ...base,
            ...merged,
            nextCursor: nextPageCursor,
            seenCursors: seenAfterRequest,
            loading: false,
            startReached: !nextPageCursor,
            stalled: false,
            error: undefined,
          };
        });
      })
      .catch((error: unknown) => {
        const active = activeContextRef.current;
        if (
          controller.signal.aborted ||
          olderRequestRef.current?.id !== requestId ||
          active.key !== requestKey ||
          active.revision !== requestRevision ||
          active.snapshot !== requestSnapshot
        ) {
          return;
        }
        olderRequestRef.current = null;
        setOlder((current) => {
          if (
            current.key !== requestKey ||
            current.revision !== requestRevision ||
            current.snapshot !== requestSnapshot
          ) {
            return current;
          }
          return {
            ...current,
            loading: false,
            error: error instanceof Error ? error.message : String(error),
          };
        });
      });
  }, [activeRevision, activeSnapshot, hasEarlier, older.loading, older.nextCursor, olderKey, repository, sessionId]);

  const earlier = useMemo<EarlierMessages | undefined>(
    () =>
      activeSnapshot?.next_cursor
        ? { hasEarlier, loading: older.loading, error: older.error, load: loadEarlier }
        : undefined,
    [activeSnapshot?.next_cursor, hasEarlier, loadEarlier, older.error, older.loading],
  );

  const history = useMemo<LiveTranscriptHistory>(() => {
    if (!sessionId) return { status: 'unavailable' };
    if (!activeSnapshot) {
      return transcript.isFetching || transcript.isPending
        ? { status: 'loading' }
        : { status: 'unavailable' };
    }
    if (entities.gaps.length > 0) {
      return { status: 'partial', reason: 'gap' };
    }
    if (older.stalled) {
      return { status: 'partial', reason: 'stalled', error: older.error };
    }
    if (!older.startReached) {
      return { status: 'partial', reason: 'tail', error: older.error };
    }
    return { status: 'complete' };
  }, [
    activeSnapshot,
    entities.gaps.length,
    older.error,
    older.stalled,
    older.startReached,
    sessionId,
    transcript.isFetching,
    transcript.isPending,
  ]);

  const reload = useCallback(() => {
    if (!sessionId) return;
    void transcript.refetch();
  }, [sessionId, transcript]);

  return { entities, messages, transcript, earlier, history, reload };
}

const EMPTY_RECORD: Record<string, never> = {};

interface OlderPages {
  key: string;
  revision: string;
  snapshot?: TranscriptSnapshot;
  nextCursor: string | null;
  seenCursors: readonly string[];
  loading: boolean;
  startReached: boolean;
  stalled: boolean;
  error?: string;
  messages: EntityState['messages'];
  tools: EntityState['tools'];
  tasks: EntityState['tasks'];
  subagents: EntityState['subagents'];
  artifacts: EntityState['artifacts'];
  surfaces: EntityState['surfaces'];
}

function emptyOlderPages(
  key: string,
  revision: string,
  snapshot?: TranscriptSnapshot,
): OlderPages {
  return {
    key,
    revision,
    snapshot,
    nextCursor: snapshot?.next_cursor ?? null,
    seenCursors: [],
    loading: false,
    startReached: Boolean(snapshot && !snapshot.next_cursor),
    stalled: false,
    messages: EMPTY_RECORD,
    tools: EMPTY_RECORD,
    tasks: EMPTY_RECORD,
    subagents: EMPTY_RECORD,
    artifacts: EMPTY_RECORD,
    surfaces: EMPTY_RECORD,
  };
}

function stateFromSnapshot(snapshot: TranscriptSnapshot): EntityState {
  return {
    ...createEntityState(),
    stream: 'connecting',
    messages: recordById(snapshot.messages),
    tools: recordById(snapshot.tools),
    tasks: recordById(snapshot.tasks),
    subagents: recordById(snapshot.subagents),
    artifacts: recordById(snapshot.artifacts),
    surfaces: recordById(snapshot.surfaces),
  };
}
