import { messageSnapshotCursors, type Message } from '@clio/core/v3';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchActiveA2uiSurfacesSnapshot,
  mergePagedA2uiSurfaces,
  resolveActiveA2uiSurfaces,
} from '@/lib/a2ui/rewind-guard';
import { connectionScope } from '@/lib/connection-scope';
import { recordById } from '@/lib/entities';
import {
  MAX_TRANSCRIPT_WINDOW_MESSAGES,
  TRANSCRIPT_PAGE_SIZE,
  TRANSCRIPT_WINDOW_MAX_PAGES,
} from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { transcriptReconcileToken, useLiveStore } from '@/store/live-store';
import { useRepository } from './use-repository';

/** What the conversation view needs to load older messages on scroll. */
export interface EarlierMessages {
  hasEarlier: boolean;
  loading: boolean;
  error?: string;
  load: () => void;
}

/** What the conversation view needs to reload newer evicted pages on scroll-down. */
export interface LaterMessages {
  hasLater: boolean;
  loading: boolean;
  error?: string;
  load: () => void;
  jumpToLatest: () => Promise<void>;
}

interface LoadedPage {
  /** `before` cursor that fetches this page (`undefined` = live tail). */
  before?: string;
  /** Message IDs owned by this page (oldest first). */
  messageIds: string[];
}

interface EvictedNewerPage {
  /** `before` cursor to refetch this page (`undefined` = live tail). */
  before?: string;
}

interface WindowState {
  windowKey: string;
  epoch: number;
  /** True once the server reported `next_cursor: null` (conversation start reached). */
  startReached: boolean;
  /**
   * Authoritative `before` cursor for the next older page (`undefined` = fall back
   * to `initialNextCursor` / `oldestMessageId`; `null` = no more older pages).
   */
  nextCursor?: string | null;
  /** Cursors already requested in this window epoch (prevents pagination loops). */
  seenCursors: string[];
  /** Set true once an older page was evicted from the top (so earlier messages exist even if firstPageHasMore was false). */
  evictedOlder: boolean;
  loadingOlder: boolean;
  errorOlder?: string;
  /** Ordered list of loaded pages (oldest first, newest last). Empty until first page shift. */
  loadedPages: LoadedPage[];
  /** Stack of evicted newer pages (top = immediately newer than the current window). */
  evictedNewer: EvictedNewerPage[];
  loadingNewer: boolean;
  errorNewer?: string;
}

function emptyWindowState(windowKey: string, epoch: number): WindowState {
  return {
    windowKey,
    epoch,
    startReached: false,
    seenCursors: [],
    evictedOlder: false,
    loadingOlder: false,
    loadedPages: [],
    evictedNewer: [],
    loadingNewer: false,
  };
}

function sortedSessionMessages(sessionId: string): Message[] {
  const all = useLiveStore.getState().entities.messages;
  return Object.values(all)
    .filter((message): message is Message => message.session_id === sessionId)
    .sort((left, right) => left.created_at.localeCompare(right.created_at));
}

function collectKeepIds(pages: readonly LoadedPage[]): Set<string> {
  const ids = new Set<string>();
  for (const page of pages) {
    for (const id of page.messageIds) ids.add(id);
  }
  return ids;
}

/**
 * Maintains a bounded sliding window of transcript pages in the live store.
 *
 * Opening a conversation reads only its newest page. Scrolling up fetches older
 * pages and evicts the farthest newer pages once the window exceeds
 * `TRANSCRIPT_WINDOW_MAX_PAGES` (4 pages, or `MAX_TRANSCRIPT_WINDOW_MESSAGES`),
 * freeing their messages and unreferenced tool/task/subagent/surface records.
 * Because `clio-agent` bounds each page by both count and character budget,
 * bounding by page count also evicts single-message multi-megabyte turns after
 * 4 pages of scroll. Scrolling back down (or jumping to latest) refetches
 * evicted newer pages using their saved `before` cursors and evicts far older
 * pages in turn, keeping memory flat across 1×, 10×, and 72-hour sessions.
 */
export function useTranscriptWindow(
  sessionId: string | undefined,
  firstPageHasMore: boolean,
  oldestMessageId: string | undefined,
  loadedMessageCount: number,
  initialNextCursor?: string | null,
): { earlier: EarlierMessages; later: LaterMessages } {
  const { settings } = useConnectionSettings();
  const repository = useRepository();
  const scope = connectionScope(settings);
  const reconcileToken = useLiveStore((state) => transcriptReconcileToken(state, sessionId));
  const sessionWindowKey = sessionId ? `${scope}\0${sessionId}` : '';
  const windowKey = sessionId ? `${sessionWindowKey}\0${reconcileToken}` : '';
  const addSnapshots = useLiveStore((state) => state.addSnapshots);
  const pruneSessionTranscript = useLiveStore((state) => state.pruneSessionTranscript);
  const setTranscriptWindowDetached = useLiveStore((state) => state.setTranscriptWindowDetached);
  const [raw, setState] = useState<WindowState>(() => emptyWindowState(windowKey, 0));
  const state = useMemo<WindowState>(
    () => (raw.windowKey === windowKey ? raw : emptyWindowState(windowKey, 0)),
    [raw, windowKey],
  );
  const stateRef = useRef(state);
  const epochRef = useRef(0);
  const activeRequestRef = useRef<{ requestId: number; controller: AbortController } | null>(null);
  const nextRequestIdRef = useRef(0);

  const cancelActiveRequest = useCallback(() => {
    const active = activeRequestRef.current;
    activeRequestRef.current = null;
    active?.controller.abort();
  }, []);

  const beginRequest = useCallback(() => {
    cancelActiveRequest();
    const controller = new AbortController();
    const requestId = ++nextRequestIdRef.current;
    const epoch = epochRef.current;
    const reconcileTokenAtStart = transcriptReconcileToken(useLiveStore.getState(), sessionId);
    activeRequestRef.current = { requestId, controller };
    const isCurrent = () =>
      epochRef.current === epoch &&
      !controller.signal.aborted &&
      activeRequestRef.current?.requestId === requestId &&
      transcriptReconcileToken(useLiveStore.getState(), sessionId) === reconcileTokenAtStart;
    const finish = () => {
      if (activeRequestRef.current?.requestId === requestId) {
        activeRequestRef.current = null;
      }
    };
    return { controller, epoch, isCurrent, finish };
  }, [cancelActiveRequest, sessionId]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Invalidate and abort any in-flight paging request, and reset page/eviction metadata,
  // on session/connection switch, authoritative transcript replacement, or unmount.
  useEffect(() => {
    const nextEpoch = ++epochRef.current;
    cancelActiveRequest();
    const reset = emptyWindowState(windowKey, nextEpoch);
    stateRef.current = reset;
    setState(reset);
    return () => {
      epochRef.current += 1;
      cancelActiveRequest();
    };
  }, [cancelActiveRequest, repository, windowKey]);

  const hasLater = Boolean(sessionId) && state.evictedNewer.length > 0;
  const olderRequestCursor =
    state.nextCursor !== undefined
      ? (state.nextCursor ?? undefined)
      : state.evictedOlder
        ? oldestMessageId
        : (initialNextCursor ?? (firstPageHasMore ? oldestMessageId : undefined));
  const hasEarlier =
    Boolean(sessionId) &&
    !state.startReached &&
    olderRequestCursor !== undefined &&
    !state.seenCursors.includes(olderRequestCursor);

  // Keep the store's detached flag aligned with whether newer pages are evicted.
  useEffect(() => {
    if (!sessionId) return;
    setTranscriptWindowDetached(sessionId, hasLater);
    return () => setTranscriptWindowDetached(sessionId, false);
  }, [hasLater, sessionId, sessionWindowKey, setTranscriptWindowDetached]);

  // Bound live-tail growth during long 72-hour streaming runs while sitting at the bottom.
  useEffect(() => {
    if (!sessionId || hasLater) return;
    if (loadedMessageCount <= MAX_TRANSCRIPT_WINDOW_MESSAGES + TRANSCRIPT_PAGE_SIZE) return;
    const sorted = sortedSessionMessages(sessionId);
    if (sorted.length <= MAX_TRANSCRIPT_WINDOW_MESSAGES) return;
    const targetKey = windowKey;
    const targetEpoch = epochRef.current;
    const keep = sorted.slice(-MAX_TRANSCRIPT_WINDOW_MESSAGES);
    pruneSessionTranscript(sessionId, new Set(keep.map((message) => message.id)));
    queueMicrotask(() => {
      if (epochRef.current !== targetEpoch) return;
      setState((current) =>
        current.windowKey === targetKey && current.epoch === targetEpoch
          ? {
              ...current,
              evictedOlder: true,
              startReached: false,
              nextCursor: undefined,
              seenCursors: [],
              loadedPages: [],
            }
          : current,
      );
    });
  }, [hasLater, loadedMessageCount, pruneSessionTranscript, sessionId, windowKey]);

  const loadEarlier = useCallback(() => {
    const current =
      stateRef.current.windowKey === windowKey
        ? stateRef.current
        : emptyWindowState(windowKey, epochRef.current);
    const requestCursor = olderRequestCursor;
    if (!sessionId || !requestCursor || !hasEarlier || current.loadingOlder || current.loadingNewer)
      return;
    // Snapshot the initial tail page if this is the first scroll-up from the tail.
    const basePages: LoadedPage[] =
      current.loadedPages.length > 0
        ? current.loadedPages
        : [{ before: undefined, messageIds: sortedSessionMessages(sessionId).map((m) => m.id) }];

    const { controller, epoch, isCurrent, finish } = beginRequest();
    const loadingState: WindowState = {
      ...current,
      epoch,
      loadingOlder: true,
      errorOlder: undefined,
    };
    stateRef.current = loadingState;
    setState(loadingState);
    repository
      .transcript(sessionId, controller.signal, {
        limit: TRANSCRIPT_PAGE_SIZE,
        before: requestCursor,
        scope: 'active',
      })
      .then((page) => {
        if (!isCurrent()) return;
        finish();
        const entities = useLiveStore.getState().entities;
        const held = entities.messages;
        const adds = page.messages.some((message) => !(message.id in held));
        if (page.messages.length > 0 || page.surfaces.length > 0) {
          addSnapshots({
            messages: recordById(page.messages),
            tools: recordById(page.tools),
            tasks: recordById(page.tasks),
            subagents: recordById(page.subagents),
            surfaces: mergePagedA2uiSurfaces(
              entities.surfaces,
              page,
              sessionId,
              entities.deleted_message_cursors,
            ),
            message_snapshot_cursors: messageSnapshotCursors(page.messages, page.cursor),
          });
        }

        let nextPages = basePages;
        const newlyEvicted: EvictedNewerPage[] = [];
        if (page.messages.length > 0) {
          const newPage: LoadedPage = {
            before: requestCursor,
            messageIds: page.messages.map((message) => message.id),
          };
          nextPages = [newPage, ...basePages];
          while (nextPages.length > TRANSCRIPT_WINDOW_MAX_PAGES) {
            const evicted = nextPages.pop();
            if (evicted) newlyEvicted.push({ before: evicted.before });
          }
          if (newlyEvicted.length > 0) {
            setTranscriptWindowDetached(sessionId, true);
            pruneSessionTranscript(sessionId, collectKeepIds(nextPages));
          }
        }

        const nextPageCursor = page.next_cursor ?? null;
        setState((prev) => {
          if (prev.windowKey !== windowKey || prev.epoch !== epoch) return prev;
          const seenAfterRequest = prev.seenCursors.includes(requestCursor)
            ? prev.seenCursors
            : [...prev.seenCursors, requestCursor];
          const cursorRepeated =
            nextPageCursor !== null && seenAfterRequest.includes(nextPageCursor);
          const stalledOnDuplicatePage =
            !adds && page.messages.length > 0 && nextPageCursor !== null;
          return {
            ...prev,
            loadingOlder: false,
            errorOlder: undefined,
            loadedPages: nextPages,
            evictedNewer:
              newlyEvicted.length > 0
                ? [...prev.evictedNewer, ...newlyEvicted]
                : prev.evictedNewer,
            seenCursors: seenAfterRequest,
            nextCursor: nextPageCursor,
            startReached: nextPageCursor === null || cursorRepeated || stalledOnDuplicatePage,
          };
        });
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return;
        finish();
        setState((prev) => {
          if (prev.windowKey !== windowKey || prev.epoch !== epoch) return prev;
          return {
            ...prev,
            loadingOlder: false,
            errorOlder: error instanceof Error ? error.message : String(error),
          };
        });
      });
  }, [
    addSnapshots,
    beginRequest,
    hasEarlier,
    olderRequestCursor,
    pruneSessionTranscript,
    repository,
    sessionId,
    setTranscriptWindowDetached,
    windowKey,
  ]);

  const loadLater = useCallback(() => {
    const current =
      stateRef.current.windowKey === windowKey
        ? stateRef.current
        : emptyWindowState(windowKey, epochRef.current);
    if (!sessionId || current.evictedNewer.length === 0 || current.loadingNewer || current.loadingOlder)
      return;
    const target = current.evictedNewer[current.evictedNewer.length - 1];
    if (!target) return;
    const basePages = current.loadedPages;
    const evictedNewerBefore = current.evictedNewer;
    const { controller, epoch, isCurrent, finish } = beginRequest();
    const loadingState: WindowState = {
      ...current,
      epoch,
      loadingNewer: true,
      errorNewer: undefined,
    };
    stateRef.current = loadingState;
    setState(loadingState);
    repository
      .transcript(
        sessionId,
        controller.signal,
        target.before
          ? { limit: TRANSCRIPT_PAGE_SIZE, before: target.before, scope: 'active' }
          : { limit: TRANSCRIPT_PAGE_SIZE, scope: 'active' },
      )
      .then((page) => {
        if (!isCurrent()) return;
        finish();
        const entities = useLiveStore.getState().entities;
        addSnapshots({
          messages: recordById(page.messages),
          tools: recordById(page.tools),
          tasks: recordById(page.tasks),
          subagents: recordById(page.subagents),
          surfaces: mergePagedA2uiSurfaces(
            entities.surfaces,
            page,
            sessionId,
            entities.deleted_message_cursors,
          ),
          message_snapshot_cursors: messageSnapshotCursors(page.messages, page.cursor),
        });

        const newPage: LoadedPage = {
          before: target.before,
          messageIds: page.messages.map((message) => message.id),
        };
        const nextPages = [...basePages, newPage];
        let evictedAnyOlder = false;
        while (nextPages.length > TRANSCRIPT_WINDOW_MAX_PAGES) {
          nextPages.shift();
          evictedAnyOlder = true;
        }
        if (evictedAnyOlder) {
          pruneSessionTranscript(sessionId, collectKeepIds(nextPages));
        }
        const remainingEvicted = evictedNewerBefore.slice(0, -1);
        if (remainingEvicted.length === 0) setTranscriptWindowDetached(sessionId, false);

        setState((prev) => {
          if (prev.windowKey !== windowKey || prev.epoch !== epoch) return prev;
          return {
            ...prev,
            loadingNewer: false,
            errorNewer: undefined,
            loadedPages: nextPages,
            evictedNewer: prev.evictedNewer.slice(0, -1),
            evictedOlder: prev.evictedOlder || evictedAnyOlder,
            startReached: evictedAnyOlder ? false : prev.startReached,
            nextCursor: evictedAnyOlder ? undefined : prev.nextCursor,
            seenCursors: evictedAnyOlder ? [] : prev.seenCursors,
          };
        });
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return;
        finish();
        setState((prev) => {
          if (prev.windowKey !== windowKey || prev.epoch !== epoch) return prev;
          return {
            ...prev,
            loadingNewer: false,
            errorNewer: error instanceof Error ? error.message : String(error),
          };
        });
      });
  }, [
    addSnapshots,
    beginRequest,
    pruneSessionTranscript,
    repository,
    sessionId,
    setTranscriptWindowDetached,
    windowKey,
  ]);

  const jumpToLatest = useCallback(async () => {
    if (!sessionId) return;
    const current =
      stateRef.current.windowKey === windowKey
        ? stateRef.current
        : emptyWindowState(windowKey, epochRef.current);
    const { controller, epoch, isCurrent, finish } = beginRequest();
    const loadingState: WindowState = {
      ...current,
      epoch,
      loadingOlder: false,
      errorOlder: undefined,
      loadingNewer: true,
      errorNewer: undefined,
    };
    stateRef.current = loadingState;
    setState(loadingState);
    try {
      const page = await repository.transcript(sessionId, controller.signal, {
        limit: TRANSCRIPT_PAGE_SIZE,
        scope: 'active',
      });
      if (!isCurrent()) return;
      const surfacesSnapshot = await fetchActiveA2uiSurfacesSnapshot(
        repository,
        sessionId,
        controller.signal,
      );
      if (!isCurrent()) return;
      finish();
      const tailIds = page.messages.map((message) => message.id);
      const entities = useLiveStore.getState().entities;
      addSnapshots({
        messages: recordById(page.messages),
        tools: recordById(page.tools),
        tasks: recordById(page.tasks),
        subagents: recordById(page.subagents),
        surfaces: resolveActiveA2uiSurfaces(
          page,
          surfacesSnapshot,
          sessionId,
          entities.deleted_message_cursors,
        ),
        message_snapshot_cursors: messageSnapshotCursors(page.messages, page.cursor),
      });
      pruneSessionTranscript(sessionId, new Set(tailIds));
      setTranscriptWindowDetached(sessionId, false);
      setState({
        ...emptyWindowState(windowKey, epoch),
        loadedPages: [{ before: undefined, messageIds: tailIds }],
        evictedOlder: Boolean(page.next_cursor),
        nextCursor: page.next_cursor ?? null,
        startReached: !page.next_cursor,
      });
    } catch (error: unknown) {
      if (!isCurrent()) return;
      finish();
      setState((prev) => {
        if (prev.windowKey !== windowKey || prev.epoch !== epoch) return prev;
        return {
          ...prev,
          loadingNewer: false,
          errorNewer: error instanceof Error ? error.message : String(error),
        };
      });
    }
  }, [
    addSnapshots,
    beginRequest,
    pruneSessionTranscript,
    repository,
    sessionId,
    setTranscriptWindowDetached,
    windowKey,
  ]);

  const earlier = useMemo<EarlierMessages>(
    () => ({ hasEarlier, loading: state.loadingOlder, error: state.errorOlder, load: loadEarlier }),
    [hasEarlier, loadEarlier, state.errorOlder, state.loadingOlder],
  );
  const later = useMemo<LaterMessages>(
    () => ({
      hasLater,
      loading: state.loadingNewer,
      error: state.errorNewer,
      load: loadLater,
      jumpToLatest,
    }),
    [hasLater, jumpToLatest, loadLater, state.errorNewer, state.loadingNewer],
  );
  return { earlier, later };
}

/** Backwards-compatible wrapper returning only the earlier-messages control. */
export function useEarlierMessages(
  sessionId: string | undefined,
  firstPageHasMore: boolean,
  oldestMessageId: string | undefined,
): EarlierMessages {
  return useTranscriptWindow(sessionId, firstPageHasMore, oldestMessageId, 0).earlier;
}
