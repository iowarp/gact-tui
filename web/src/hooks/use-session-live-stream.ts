import { createElement, useEffect, useRef, useState } from 'react';
import {
  flowRunActive,
  messageSnapshotCursors,
  parseSnapshotCursor,
  parseTimelineCursor,
  resetA2uiClientCapabilities,
  TransportError,
  type AgentTaskRecord,
  type FlowRun,
  type TransportFrame,
} from '@clio/core/v3';
import { useQueryClient, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ToastDetailsDescription } from '@/components/ui/sonner';
import { recordById } from '@/lib/entities';
import { CONNECTOR_DEPENDENT_READS } from '@/hooks/use-connectors';
import {
  invalidateFlowRunsForHistoryRestore,
  knownParentSessionId,
} from '@/hooks/use-flow-run';
import { takePluginReviewFrame } from '@/hooks/use-plugin-question';
import { scienceLogQueryKey } from '@/hooks/use-science-log';
import { resetA2uiSessionProcessors } from '@/lib/a2ui/registry-store';
import {
  didSessionRewindOnReconcile,
  fetchActiveA2uiSurfacesSnapshot,
  frameResetsA2uiSession,
  resolveActiveA2uiSurfaces,
  withResolvedActiveA2uiSurfaces,
} from '@/lib/a2ui/rewind-guard';
import { queryKeys } from '@/lib/query-keys';
import { retireReloadTranscript } from '@/lib/session-reload-cache';
import {
  CONNECTION_PROBE_TIMEOUT_MS,
  LIVE_PROVENANCE_REFRESH_MS,
  LIVE_SESSION_LIST_REFRESH_MS,
  STREAM_OFFLINE_AFTER_MS,
  STREAM_RECONNECT_BASE_MS,
  TRANSCRIPT_PAGE_SIZE,
} from '@/lib/runtime-limits';
import {
  serviceStartFailed,
  serviceStillStarting,
  serviceUnreachable,
} from '@/lib/connection-attempt';
import { useFollowedInBackground } from '@/lib/streaming/background-followers';
import { FrameBatcher } from '@/lib/streaming/frame-batcher';
import {
  isCursorEpochResetGap,
  isRegressedTranscriptSnapshot,
  isReplayablePostGapFrame,
  MAX_GAP_OVERFLOW_RESYNCS,
  MAX_GAP_RECOVERY_ATTEMPTS,
  missedPostGapOverflow,
  PostGapFrameBuffer,
  resolveStreamResumeCursor,
} from '@/lib/streaming/gap-recovery';
import {
  abortableDelay,
  nextReconnectDelay,
  streamReconnectStep,
} from '@/lib/streaming/reconnect';
import { frameGapNotice, streamNoticeForFrame } from '@/lib/streaming/stream-notices';
import { LiveSourceRefresher } from '@/lib/streaming/live-source-updates';
import { ScienceEntryMerger } from '@/lib/streaming/science-log-updates';
import { dispatchSessionUiFrames } from '@/lib/streaming/session-ui-frames';
import { taskUpdateForFrame } from '@/lib/streaming/task-updates';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { listenForDesktopResume } from '@/tauri/desktop-lifecycle';
import { notifyA2uiViewersReconnected } from '@/components/clio/a2ui-viewer-reporter';
import { settledTaskStatus } from '@/components/clio/flow-run-presentation';
import {
  resetConditionalInteractions,
  resetSessionActivityQueries,
} from '@/lib/conditional-poll';
import { connectionScope } from '@/lib/connection-scope';
import {
  externalAgentQueryKeys,
  handleExternalAgentSettingsUpdatedEvent,
} from '@/lib/external-agents';
import { pluginsUpdatedByFrame, rereadPluginTabs } from '@/lib/a2ui/plugin-tab-store';
import { invalidatePluginPages } from '@/lib/a2ui/plugin-pages';
import { rereadServerResourcesForFrame } from '@/lib/server-resource';
import {
  invalidateA2uiSessionCatalogs,
  renegotiateA2uiSessionCapabilities,
} from '@/lib/a2ui/processor-store';
import { useRepository } from './use-repository';
import { ph, t } from '@lingui/core/macro';

interface SessionLiveStreamInput {
  enabled: boolean;
  /**
   * The route will open this session's stream once its prerequisites (the transcript's
   * cursor) are read. Until then the connection reads "Connecting", not the service
   * probe's "Live": updates sent in that window only arrive once the stream opens.
   */
  expected?: boolean;
  /** Where the first connection resumes. A later snapshot cursor never reconnects. */
  initialCursor?: string;
  sessionId: string;
  workspaceId: string;
}

/** Owns focused-session streaming, reconnect backoff, and gap reconciliation. */
export function useSessionLiveStream({
  enabled,
  expected = false,
  initialCursor,
  sessionId,
  workspaceId,
}: SessionLiveStreamInput): string | undefined {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const streamError = useLiveStore((state) => state.error);
  const applyFrames = useLiveStore((state) => state.applyFrames);
  const mergeSnapshots = useLiveStore((state) => state.mergeSnapshots);
  const reconcileSnapshots = useLiveStore((state) => state.reconcileSnapshots);
  const setStreamError = useLiveStore((state) => state.setStreamError);
  const setStreamState = useLiveStore((state) => state.setStreamState);
  const [reconnectEpoch, setReconnectEpoch] = useState(0);
  const [documentVisible, setDocumentVisible] = useState(
    () => document.visibilityState === 'visible',
  );
  const inBackground = useFollowedInBackground();
  const followed = documentVisible || inBackground;
  // Every transcript refetch carries a newer cursor. Read only when a connection
  // starts: as a dependency it aborted and reopened the stream on each refetch.
  const initialCursorRef = useRef(initialCursor);
  useEffect(() => {
    initialCursorRef.current = initialCursor;
  }, [initialCursor]);
  // Remember the session stream that has already opened so any effect restart
  // for the same session (online, visibilitychange, desktop resume) reconciles
  // missed state before resuming instead of skipping disconnect recovery.
  const openedStreamKeyRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    let lastReconnectAt = Number.NEGATIVE_INFINITY;
    const reconnect = () => {
      const now = performance.now();
      if (now - lastReconnectAt < STREAM_RECONNECT_BASE_MS) return;
      lastReconnectAt = now;
      setReconnectEpoch((value) => value + 1);
    };
    const reconnectWhenVisible = () => {
      const visible = document.visibilityState === 'visible';
      setDocumentVisible(visible);
      if (visible) reconnect();
    };
    window.addEventListener('online', reconnect);
    document.addEventListener('visibilitychange', reconnectWhenVisible);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForDesktopResume(reconnect).then(
      (dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      },
      () => undefined,
    );
    return () => {
      disposed = true;
      window.removeEventListener('online', reconnect);
      document.removeEventListener('visibilitychange', reconnectWhenVisible);
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!expected || !sessionId || !followed) return;
    const { claimStream, releaseStream } = useLiveStore.getState();
    claimStream();
    return releaseStream;
  }, [expected, followed, sessionId]);

  useEffect(() => {
    if (!enabled || !sessionId || !followed) return;
    const { claimStream, releaseStream } = useLiveStore.getState();
    claimStream();
    const controller = new AbortController();
    const batcher = new FrameBatcher<TransportFrame>((frames) => {
      const gaps = applyFrames(frames);
      if (gaps.length === 0) return;
      for (const gap of gaps) console.error('Live update refused', gap);
      const notice = frameGapNotice(sessionId, gaps);
      if (notice) {
        toast.error(notice.title, {
          id: notice.id,
          description: createElement(ToastDetailsDescription, {
            description: notice.description,
            detail: notice.detail,
          }),
        });
      }
    });
    const invalidations = new QueryInvalidationBatcher(queryClient);
    // Science log entries merge into the study read once per display frame.
    const science = new ScienceEntryMerger(queryClient, scope, sessionId);
    const liveSources = new LiveSourceRefresher(queryClient, scope, sessionId);
    let pendingHistoryResetTimer: number | undefined;
    let pendingHistoryTargetSessionId: string | undefined;
    const isHistoryRemovalEvent = (eventName: string) =>
      eventName === 'message.deleted' ||
      eventName === 'session.cleared' ||
      eventName === 'session.undo' ||
      eventName === 'session.rewind';
    const retireSessionTranscript = (targetSessionId: string) => {
      retireReloadTranscript(
        scope,
        targetSessionId,
        queryClient.getQueryData(queryKeys.transcriptPage(scope, targetSessionId)),
      );
    };
    const runAuthoritativeHistoryRefresh = (affectedSessionId = sessionId) => {
      if (pendingHistoryResetTimer !== undefined) {
        window.clearTimeout(pendingHistoryResetTimer);
        pendingHistoryResetTimer = undefined;
      }
      pendingHistoryTargetSessionId = undefined;
      if (controller.signal.aborted) return;
      retireSessionTranscript(sessionId);
      if (affectedSessionId !== sessionId) retireSessionTranscript(affectedSessionId);
      const streamPredicate = (query: Query) => refreshedByStream(query, queryClient);
      invalidations.dropKey(queryKeys.sessionObservabilityDetail(scope, sessionId, 'processes'));
      invalidations.dropKey(queryKeys.sessionObservability(scope, sessionId));
      invalidations.dropKey(queryKeys.key('execution-provenance', scope));
      void resetSessionActivityQueries(queryClient, settings.endpoint, sessionId, {
        scope,
        includeFamilyProvenance: true,
        predicate: streamPredicate,
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.sessionObservability(scope, sessionId),
        predicate: (query) => query.queryKey[3] !== 'processes' && streamPredicate(query),
      });
      // Explicit history restore/rewind bypasses `refreshedByStream`'s settled
      // flow exclusion only for the affected session and its known parent.
      void invalidateFlowRunsForHistoryRestore(queryClient, scope, {
        sessionId: affectedSessionId,
        parentSessionId: knownParentSessionId(queryClient, settings.endpoint, affectedSessionId, true),
      });
      invalidations.push(
        ...queryInvalidationKeysForEvent({
          endpoint: settings.endpoint,
          scope,
          eventName: 'session.undo',
          sessionId,
          workspaceId,
        }),
      );
      if (affectedSessionId !== sessionId) {
        invalidations.push(
          queryKeys.transcript(scope, affectedSessionId),
          scienceLogQueryKey(scope, affectedSessionId),
        );
      }
      invalidations.flushThrottled();
    };
    const scheduleAuthoritativeHistoryRefresh = (affectedSessionId = sessionId) => {
      pendingHistoryTargetSessionId = affectedSessionId;
      if (pendingHistoryResetTimer !== undefined) {
        window.clearTimeout(pendingHistoryResetTimer);
      }
      pendingHistoryResetTimer = window.setTimeout(
        () => runAuthoritativeHistoryRefresh(pendingHistoryTargetSessionId ?? sessionId),
        STANDALONE_MESSAGE_DELETE_COALESCE_MS,
      );
    };
    let reconnectDelay = STREAM_RECONNECT_BASE_MS;
    let resumeCursor = initialCursorRef.current;
    const streamKey = `${scope}:${workspaceId}:${sessionId}`;
    let reconcileBeforeConnect = openedStreamKeyRef.current === streamKey;
    let everConnected = reconcileBeforeConnect;
    openedStreamKeyRef.current = streamKey;
    let gapReconcileController: AbortController | null = null;
    let gapRetryController: AbortController | null = null;
    let gapGeneration = 0;
    let gapRecoveryPending = false;
    let gapPendingOnReconnect = false;
    let gapEpochResetPending = false;
    let gapRetryAttempts = 0;
    let gapOverflowResyncs = 0;
    let gapRetryDelay = STREAM_RECONNECT_BASE_MS;
    const postGapBuffer = new PostGapFrameBuffer();
    let activeConnectedAt = 0;
    let activeStreamLive = false;
    const abortGapReconcile = (clearPending = true, resetBuffer = clearPending) => {
      gapGeneration += 1;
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
    let failingSince: number | undefined;
    // Whether /v1/health could not be reached or reported an outage or failed runtime.
    // A health check that is merely slow (a warming agent can take many seconds) or
    // confirms startup is still in progress is not an outage.
    const serviceDown = async () => {
      const probe = new AbortController();
      const stop = () => probe.abort();
      controller.signal.addEventListener('abort', stop, { once: true });
      const timer = window.setTimeout(stop, CONNECTION_PROBE_TIMEOUT_MS);
      try {
        const health = await repository.serviceHealth(probe.signal);
        return health.readiness === 'failed';
      } catch (error) {
        if (probe.signal.aborted) return false;
        const err = error instanceof Error ? error : undefined;
        if (serviceStillStarting(err)) return false;
        if (
          err instanceof TransportError &&
          typeof err.status === 'number' &&
          err.status >= 400 &&
          err.status < 500
        ) {
          return false;
        }
        // Network failures, typed startup failures, 5xx responses, and non-CLIO
        // proxy 503 bodies (accepted by `acceptStatuses: [503]` then rejected by
        // JSON/schema decoding) all indicate /v1/health is failing.
        return true;
      } finally {
        window.clearTimeout(timer);
        controller.signal.removeEventListener('abort', stop);
      }
    };
    // A drop reads "Resuming updates" at first. Once it has lasted past the
    // reconnect window, a retry that could not reach the service, a typed startup
    // failure, or a failed /v1/health probe after any other drop reads offline
    // until it answers.
    let isOffline = false;
    const reportDrop = async (error?: unknown) => {
      const hadPendingGap =
        gapRecoveryPending ||
        gapPendingOnReconnect ||
        useLiveStore.getState().entities.stream === 'gapped';
      abortGapReconcile();
      if (hadPendingGap) {
        gapPendingOnReconnect = true;
      }
      const err = error instanceof Error ? error : undefined;
      const initialStartup = !everConnected && serviceStillStarting(err);
      // Do not trigger a 4-endpoint disconnect reconciliation on initial confirmed
      // startup refusals before the stream has ever connected.
      if (!initialStartup) {
        reconcileBeforeConnect = true;
      }
      failingSince ??= performance.now();
      if (isOffline) return;
      const startFailed = serviceStartFailed(err);
      if (!startFailed && performance.now() - failingSince < STREAM_OFFLINE_AFTER_MS) {
        setStreamState(hadPendingGap ? 'gapped' : 'reconnecting');
        return;
      }
      const down = startFailed || serviceUnreachable(err) || (await serviceDown());
      if (!controller.signal.aborted) {
        if (down) isOffline = true;
        setStreamState(down ? 'offline' : hadPendingGap ? 'gapped' : 'reconnecting');
      }
    };
    const invalidatePendingInteractionsUnconditionally = () => {
      resetConditionalInteractions(queryClient, scope);
      return Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: queryKeys.sessionsWaiting(settings.endpoint) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingInteractions(scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingApprovals(scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingQuestions(scope),
        }),
      ]);
    };
    const reconcileAfterDisconnect = async () => {
      // Read transcript first so its cursor is a lower bound for companion
      // snapshots applied under `reconciled_session_cursors[sessionId]`.
      // Starting `sessionFamily` and `surfaces` after `transcript` resolves
      // guarantees a state change at or before `transcript.cursor` (whose
      // event will not be replayed past `Last-Event-ID`) is already reflected.
      const transcript = await repository.transcript(sessionId, controller.signal, {
        limit: TRANSCRIPT_PAGE_SIZE,
        scope: 'active',
      });
      if (controller.signal.aborted) return;
      const [workspaces, sessions, surfacesSnapshot] = await Promise.all([
        repository.workspaces(controller.signal),
        repository.sessionFamily(sessionId, controller.signal),
        // The active-scoped surfaces route folds every active part across the
        // session, so older active surfaces survive reconnect while rewound
        // rows stay excluded even when their carrier is paged out.
        fetchActiveA2uiSurfacesSnapshot(repository, sessionId, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const snapshotFloor = parseSnapshotCursor(transcript.cursor);
      const reconciledCursor =
        transcript.cursor && transcript.cursor !== '0' ? transcript.cursor : undefined;
      const priorEntities = useLiveStore.getState().entities;
      const regressedSnapshot = isRegressedTranscriptSnapshot(
        priorEntities,
        sessionId,
        snapshotFloor,
        resumeCursor,
      );
      queryClient.setQueryData(queryKeys.workspaces(settings.endpoint), workspaces);
      queryClient.setQueryData(queryKeys.sessionFamily(settings.endpoint, sessionId), sessions);
      if (regressedSnapshot) {
        // Preconnect REST runs before SSE opens, so a lower snapshot cursor
        // cannot distinguish an agent restart (`cursor_epoch_reset`) from an
        // ordinary stale read. Keep transcript state and the high-water resume
        // cursor intact so the immediately-following SSE handshake sends the
        // prior `Last-Event-ID` and receives `stream.gap` (`cursor_epoch_reset`)
        // if the server restarted.
        mergeSnapshots({
          workspaces: recordById(workspaces),
          sessions: recordById(sessions),
        });
        resumeCursor = resolveStreamResumeCursor(priorEntities, sessionId, resumeCursor);
        if (gapPendingOnReconnect) {
          setStreamError(t`Gap recovery failed: authoritative snapshot unavailable`);
        }
      } else {
        const nextFloors = nextReconciledSessionCursors(
          priorEntities.reconciled_session_cursors,
          sessionId,
          snapshotFloor,
        );
        const nextCursors = nextSessionCursors(
          priorEntities.session_cursors,
          sessionId,
          reconciledCursor,
        );
        void queryClient.cancelQueries({
          queryKey: queryKeys.transcriptPage(scope, sessionId),
          exact: true,
        });
        const reconciledTranscript = withResolvedActiveA2uiSurfaces(
          transcript,
          surfacesSnapshot,
          sessionId,
          priorEntities.deleted_message_cursors,
        );
        queryClient.setQueryData(queryKeys.transcriptPage(scope, sessionId), reconciledTranscript);
        const reconciledMessages = recordById(transcript.messages);
        const reconciledSurfaces = resolveActiveA2uiSurfaces(
          transcript,
          surfacesSnapshot,
          sessionId,
          priorEntities.deleted_message_cursors,
        );
        if (
          didSessionRewindOnReconcile(
            priorEntities,
            reconciledMessages,
            reconciledSurfaces,
            sessionId,
            !transcript.next_cursor,
            transcript.scope === 'active' || surfacesSnapshot?.scope === 'active',
          )
        ) {
          resetA2uiSessionProcessors(sessionId, scope);
        }
        reconcileSnapshots(
          {
            workspaces: recordById(workspaces),
            sessions: recordById(sessions),
            messages: reconciledMessages,
            tools: recordById(transcript.tools),
            tasks: recordById(transcript.tasks),
            subagents: recordById(transcript.subagents),
            artifacts: recordById(transcript.artifacts),
            surfaces: reconciledSurfaces,
            message_snapshot_cursors: messageSnapshotCursors(
              transcript.messages,
              transcript.cursor,
            ),
            reconciled_session_cursors: nextFloors,
            session_cursors: nextCursors,
            cursor: reconciledCursor,
            revisions: {},
          },
          {
            sessionId,
            resetTimelineEpoch: false,
            partialArtifacts: Boolean(transcript.next_cursor) || transcript.messages.length > 0,
          },
        );
        gapPendingOnReconnect = false;
        if (transcript.cursor !== undefined) {
          resumeCursor = reconciledCursor;
        }
      }
      // Open plugin tabs may have missed updates while the stream was down.
      rereadPluginTabs(sessionId);
      // So may A2UI viewers a capture request event named, or live WebGL viewports.
      notifyA2uiViewersReconnected();
      // Backend may have detached live renderer capabilities while the SSE stream was down.
      renegotiateA2uiSessionCapabilities(queryClient, scope, sessionId);
      const streamPredicate = (query: Query) => refreshedByStream(query, queryClient);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('mcp-server-resource', settings.endpoint, scope, sessionId),
      });
      void Promise.allSettled([
        queryClient.invalidateQueries({
          queryKey: queryKeys.capabilities(settings.endpoint, scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.languageModelConfiguration(settings.endpoint, scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.providerModels(settings.endpoint, scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.providerCatalog(settings.endpoint, scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionArtifacts(scope, sessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: scienceLogQueryKey(scope, sessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionObservability(scope, sessionId),
          predicate: (query) => query.queryKey[3] !== 'processes' && streamPredicate(query),
        }),
        resetSessionActivityQueries(queryClient, settings.endpoint, sessionId, {
          scope,
          includeFamilyProvenance: true,
          predicate: streamPredicate,
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionContext(scope, sessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.diff(scope, sessionId),
        }),
        // A disconnect snapshot absorbs any rewind/restore at or below its
        // cursor with no replay, so refresh settled task-flow reads for the
        // affected session and its known parent without broad settled polling.
        invalidateFlowRunsForHistoryRestore(queryClient, scope, {
          sessionId,
          parentSessionId: knownParentSessionId(queryClient, settings.endpoint, sessionId, true),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('flow-questions', scope, sessionId),
          predicate: (query) => refreshedByStream(query, queryClient),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('flow-task-record', scope, sessionId),
          predicate: (query) => refreshedByStream(query, queryClient),
        }),
        // A queued message or pending steer drained while the stream was down leaves no event to replay.
        queryClient.invalidateQueries({
          queryKey: queryKeys.queuedMessages(settings.endpoint, scope, sessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingSteers(settings.endpoint, scope, sessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.settings(scope, sessionId),
          exact: true,
        }),
        // Retry any mesh artifact read that failed while the service was unreachable.
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('artifact-mesh', scope),
          predicate: (query) => query.state.status === 'error',
        }),
        // Pending asks/approvals opened or resolved while the stream was down must
        // re-sync unconditionally (bypassing stale ETags/cursors).
        invalidatePendingInteractionsUnconditionally(),
      ]);
    };
    const reconcileGap = async (
      gapController: AbortController,
      gen: number,
      connectedAt: number,
      streamLive: boolean,
    ) => {
      try {
        // Read transcript first so `snapshotFloor` (`transcript.cursor`) never
        // sits ahead of the `sessionFamily` or `surfaces` snapshots applied
        // alongside it; events at `<= snapshotFloor` are filtered as stale.
        const transcript = await repository.transcript(sessionId, gapController.signal, {
          limit: TRANSCRIPT_PAGE_SIZE,
          scope: 'active',
        });
        if (gapController.signal.aborted || controller.signal.aborted || gen !== gapGeneration) {
          return;
        }
        const [workspaces, sessions, surfacesSnapshot] = await Promise.all([
          repository.workspaces(gapController.signal),
          repository.sessionFamily(sessionId, gapController.signal),
          fetchActiveA2uiSurfacesSnapshot(repository, sessionId, gapController.signal),
        ]);
        if (gapController.signal.aborted || controller.signal.aborted || gen !== gapGeneration) {
          return;
        }
        batcher.flush();
        gapReconcileController = null;
        const snapshotFloor = parseSnapshotCursor(transcript.cursor);
        const reconciledCursor =
          transcript.cursor && transcript.cursor !== '0' ? transcript.cursor : undefined;
        const resetTimelineEpoch = gapEpochResetPending;
        const priorEntities = useLiveStore.getState().entities;
        const regressedWithoutEpochReset =
          !resetTimelineEpoch &&
          isRegressedTranscriptSnapshot(priorEntities, sessionId, snapshotFloor, resumeCursor);
        queryClient.setQueryData(queryKeys.workspaces(settings.endpoint), workspaces);
        queryClient.setQueryData(queryKeys.sessionFamily(settings.endpoint, sessionId), sessions);
        if (regressedWithoutEpochReset) {
          // A non-reset gap still requires an authoritative snapshot at or above
          // the current watermark (or an explicit `cursor_epoch_reset`). Never
          // drop the gap back to `'live'` or clear `postGapBuffer` after
          // rejecting a regressed read.
          mergeSnapshots({
            workspaces: recordById(workspaces),
            sessions: recordById(sessions),
          });
          resumeCursor = resolveStreamResumeCursor(priorEntities, sessionId, resumeCursor);
          gapRecoveryPending = true;
          setStreamError(t`Gap recovery failed: authoritative snapshot unavailable`);
          if (gapRetryAttempts < MAX_GAP_RECOVERY_ATTEMPTS) {
            gapRetryAttempts += 1;
            scheduleGapRetry(gen, activeConnectedAt || connectedAt, activeStreamLive || streamLive);
          }
          return;
        }
        const pendingBuffer = postGapBuffer.peek();
        if (missedPostGapOverflow(pendingBuffer, snapshotFloor)) {
          postGapBuffer.beginOverflowResync();
          gapRetryAttempts = 0;
          if (gapOverflowResyncs === 0) {
            gapOverflowResyncs = 1;
            gapRetryDelay = STREAM_RECONNECT_BASE_MS;
            launchGapReconcile(
              activeConnectedAt || connectedAt,
              activeStreamLive || streamLive,
              false,
            );
            return;
          }
          if (gapOverflowResyncs < MAX_GAP_OVERFLOW_RESYNCS) {
            gapOverflowResyncs += 1;
            scheduleGapRetry(gen, activeConnectedAt || connectedAt, activeStreamLive || streamLive);
            return;
          }
          setStreamError(t`Gap recovery failed: authoritative snapshot unavailable`);
          return;
        }
        const buffered = postGapBuffer.take();
        const nextFloors = nextReconciledSessionCursors(
          priorEntities.reconciled_session_cursors,
          sessionId,
          snapshotFloor,
        );
        const nextCursors = nextSessionCursors(
          priorEntities.session_cursors,
          sessionId,
          reconciledCursor,
        );
        void queryClient.cancelQueries({
          queryKey: queryKeys.transcriptPage(scope, sessionId),
          exact: true,
        });
        const reconciledTranscript = withResolvedActiveA2uiSurfaces(
          transcript,
          surfacesSnapshot,
          sessionId,
          priorEntities.deleted_message_cursors,
        );
        queryClient.setQueryData(queryKeys.transcriptPage(scope, sessionId), reconciledTranscript);
        const reconciledMessages = recordById(transcript.messages);
        const reconciledSurfaces = resolveActiveA2uiSurfaces(
          transcript,
          surfacesSnapshot,
          sessionId,
          priorEntities.deleted_message_cursors,
        );
        if (
          didSessionRewindOnReconcile(
            priorEntities,
            reconciledMessages,
            reconciledSurfaces,
            sessionId,
            !transcript.next_cursor,
            transcript.scope === 'active' || surfacesSnapshot?.scope === 'active',
          )
        ) {
          resetA2uiSessionProcessors(sessionId, scope);
        }
        reconcileSnapshots(
          {
            workspaces: recordById(workspaces),
            sessions: recordById(sessions),
            messages: reconciledMessages,
            tools: recordById(transcript.tools),
            tasks: recordById(transcript.tasks),
            subagents: recordById(transcript.subagents),
            artifacts: recordById(transcript.artifacts),
            surfaces: reconciledSurfaces,
            message_snapshot_cursors: messageSnapshotCursors(
              transcript.messages,
              transcript.cursor,
            ),
            reconciled_session_cursors: nextFloors,
            session_cursors: nextCursors,
            cursor: reconciledCursor,
            revisions: {},
          },
          {
            sessionId,
            resetTimelineEpoch,
            partialArtifacts: Boolean(transcript.next_cursor) || transcript.messages.length > 0,
          },
        );
        if (resetTimelineEpoch) {
          gapEpochResetPending = false;
        }
        const framesToReplay = buffered.frames.filter((candidate) =>
          isReplayablePostGapFrame(candidate, snapshotFloor, transcript.cursor),
        );
        const replayedFlowRefreshSessionIds = new Set<string>();
        if (framesToReplay.length > 0) {
          applyFrames(framesToReplay);
          for (const replayed of framesToReplay) {
            science.push(replayed);
            liveSources.push(replayed);
            dispatchSessionUiFrames(replayed, sessionId, {
              live: streamLive,
              connectedAt,
              scope,
            });
            rereadServerResourcesForFrame(
              queryClient,
              settings.endpoint,
              scope,
              replayed,
              sessionId,
            );
            if (replayed.eventName === 'external_agent.settings_updated') {
              handleExternalAgentSettingsUpdatedEvent(queryClient, scope, sessionId, replayed);
            }
            if (pluginsUpdatedByFrame(replayed)) {
              void queryClient.invalidateQueries({
                queryKey: ['plugin-tabs', scope, sessionId],
              });
              invalidatePluginPages(queryClient, scope);
              invalidateA2uiSessionCatalogs(queryClient, scope, sessionId);
            }
            if (frameResetsA2uiSession(replayed)) {
              resetA2uiSessionProcessors(frameScopeSessionId(replayed) ?? sessionId, scope);
            }
            if (
              replayed.eventName === 'session.cleared' ||
              replayed.eventName === 'session.undo' ||
              replayed.eventName === 'session.rewind'
            ) {
              const targetSessionId = frameScopeSessionId(replayed) ?? sessionId;
              if (!replayedFlowRefreshSessionIds.has(targetSessionId)) {
                replayedFlowRefreshSessionIds.add(targetSessionId);
                runAuthoritativeHistoryRefresh(targetSessionId);
              }
            }
          }
        }
        const postReplayCursor = useLiveStore.getState().entities.session_cursors?.[sessionId];
        if (postReplayCursor !== undefined) {
          resumeCursor = postReplayCursor;
        } else if (transcript.cursor !== undefined) {
          resumeCursor = reconciledCursor;
        }
        const streamPredicate = (query: Query) => refreshedByStream(query, queryClient);
        invalidations.dropKey(queryKeys.sessionObservabilityDetail(scope, sessionId, 'processes'));
        invalidations.dropKey(queryKeys.sessionObservability(scope, sessionId));
        invalidations.dropKey(queryKeys.key('execution-provenance', scope));
        rereadPluginTabs(sessionId);
        notifyA2uiViewersReconnected();
        renegotiateA2uiSessionCapabilities(queryClient, scope, sessionId);
        resetConditionalInteractions(queryClient, scope);
        const replayedHistorySessionIds = new Set<string>();
        for (const candidate of framesToReplay) {
          if (isHistoryRemovalEvent(candidate.eventName)) {
            replayedHistorySessionIds.add(frameScopeSessionId(candidate) ?? sessionId);
          }
        }
        const replayedHistoryMutation = replayedHistorySessionIds.size > 0;
        for (const affectedSessionId of replayedHistorySessionIds) {
          retireSessionTranscript(affectedSessionId);
        }
        void Promise.allSettled([
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('mcp-server-resource', settings.endpoint, scope, sessionId),
          }),
          resetSessionActivityQueries(queryClient, settings.endpoint, sessionId, {
            scope,
            includeFamilyProvenance: true,
            predicate: streamPredicate,
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionObservability(scope, sessionId),
            predicate: (query) => query.queryKey[3] !== 'processes' && streamPredicate(query),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionContext(scope, sessionId),
          }),
          queryClient.invalidateQueries({
            queryKey: externalAgentQueryKeys.diff(scope, sessionId),
          }),
          ...(replayedHistoryMutation
            ? [
                queryClient.invalidateQueries({
                  queryKey: queryKeys.transcript(scope, sessionId),
                }),
              ]
            : []),
          queryClient.invalidateQueries({ queryKey: queryKeys.sessionsWaiting(settings.endpoint) }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.pendingInteractions(scope),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.pendingApprovals(scope),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.pendingQuestions(scope),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionArtifacts(scope, sessionId),
          }),
          queryClient.invalidateQueries({
            queryKey: scienceLogQueryKey(scope, sessionId),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.queuedMessages(settings.endpoint, scope, sessionId),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.pendingSteers(settings.endpoint, scope, sessionId),
          }),
          queryClient.invalidateQueries({
            queryKey: externalAgentQueryKeys.settings(scope, sessionId),
            exact: true,
          }),
          // A gap snapshot absorbs any rewind/restore at or below its cursor
          // with no replay, so refresh settled task-flow reads for the affected
          // session and its known parent unless a replayed history event for
          // this session already triggered it above.
          ...(!replayedFlowRefreshSessionIds.has(sessionId)
            ? [
                invalidateFlowRunsForHistoryRestore(queryClient, scope, {
                  sessionId,
                  parentSessionId: knownParentSessionId(
                    queryClient,
                    settings.endpoint,
                    sessionId,
                    true,
                  ),
                }),
              ]
            : []),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('flow-questions', scope, sessionId),
            predicate: (query) => refreshedByStream(query, queryClient),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('flow-task-record', scope, sessionId),
            predicate: (query) => refreshedByStream(query, queryClient),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('artifact-mesh', scope),
            predicate: (query) => query.state.status === 'error',
          }),
        ]);
        gapRecoveryPending = false;
        gapPendingOnReconnect = false;
        gapRetryAttempts = 0;
        gapOverflowResyncs = 0;
        gapRetryDelay = STREAM_RECONNECT_BASE_MS;
        setStreamState('live', sessionId);
      } catch (error) {
        if (gapController.signal.aborted || controller.signal.aborted || gen !== gapGeneration) {
          return;
        }
        gapReconcileController = null;
        gapRecoveryPending = true;
        setStreamError(
          error instanceof Error
            ? t`Gap recovery failed: ${ph({ reason: error.message })}`
            : t`Gap recovery failed: authoritative snapshot unavailable`,
        );
        if (gapRetryAttempts < MAX_GAP_RECOVERY_ATTEMPTS) {
          gapRetryAttempts += 1;
          scheduleGapRetry(gen, activeConnectedAt || connectedAt, activeStreamLive || streamLive);
        }
      }
    };
    const scheduleGapRetry = (gen: number, connectedAt: number, streamLive: boolean) => {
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
        launchGapReconcile(activeConnectedAt || connectedAt, activeStreamLive || streamLive, false);
      });
    };
    const launchGapReconcile = (
      connectedAt: number,
      streamLive: boolean,
      resetBuffer = false,
    ) => {
      abortGapReconcile(false, resetBuffer);
      const gen = gapGeneration;
      const gapController = new AbortController();
      const stopGap = () => gapController.abort();
      controller.signal.addEventListener('abort', stopGap, { once: true });
      gapReconcileController = gapController;
      void reconcileGap(gapController, gen, connectedAt, streamLive).finally(() => {
        controller.signal.removeEventListener('abort', stopGap);
      });
    };
    const startGapReconcile = (
      connectedAt: number,
      streamLive: boolean,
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
      launchGapReconcile(connectedAt, streamLive, resetBuffer);
    };
    const consume = async () => {
      setStreamState('connecting');
      while (!controller.signal.aborted) {
        let lastError: unknown;
        try {
          let reconciledBeforeOpen = false;
          if (reconcileBeforeConnect) {
            await reconcileAfterDisconnect();
            if (controller.signal.aborted) break;
            reconcileBeforeConnect = false;
            reconciledBeforeOpen = true;
          }
          const cursor = resolveStreamResumeCursor(
            useLiveStore.getState().entities,
            sessionId,
            resumeCursor,
          );
          const connectedAt = Date.now();
          let streamLive = false;
          activeConnectedAt = connectedAt;
          activeStreamLive = false;
          for await (const frame of repository.stream(
            { connection_id: 'active', workspace_id: workspaceId, session_id: sessionId },
            cursor,
            controller.signal,
          )) {
            everConnected = true;
            reconnectDelay = STREAM_RECONNECT_BASE_MS;
            failingSince = undefined;
            isOffline = false;
            if (frame.eventName === 'stream.gap') {
              gapPendingOnReconnect = false;
              if (pendingHistoryResetTimer !== undefined) {
                window.clearTimeout(pendingHistoryResetTimer);
                pendingHistoryResetTimer = undefined;
              }
              batcher.flush();
              batcher.push(frame);
              batcher.flush();
              rereadPluginTabs(sessionId);
              notifyA2uiViewersReconnected();
              resetA2uiClientCapabilities(sessionId, scope, { clearPutUnsupported: true });
              startGapReconcile(connectedAt, streamLive, isCursorEpochResetGap(frame));
              const notice = streamNoticeForFrame(frame);
              if (notice)
                toast.error(notice.title, { id: notice.id, description: notice.description });
              continue;
            }
            if (frame.eventName === 'stream.live') {
              streamLive = true;
              activeStreamLive = true;
              if (reconciledBeforeOpen) {
                reconciledBeforeOpen = false;
                // Close any tiny race between pre-connect snapshot and stream attach.
                void invalidatePendingInteractionsUnconditionally();
              }
            }
            if (gapRecoveryPending) {
              // Keep 'gapped' until an authoritative snapshot settles cleanly.
              // Always buffer bounded following frames while recovery is
              // pending (including during retry backoff) so updates arriving
              // before an acceptable retry snapshot are not dropped, without
              // flipping back to 'live' or triggering per-frame reads.
              postGapBuffer.push(frame);
              const notice = streamNoticeForFrame(frame);
              if (notice)
                toast.error(notice.title, { id: notice.id, description: notice.description });
              continue;
            }
            if (gapPendingOnReconnect) {
              // Preconnect REST returned a regressed snapshot while a prior gap
              // was unresolved and the reconnected stream did not emit an
              // explicit `stream.gap` (`cursor_epoch_reset`). Keep `'gapped'`
              // recovery active instead of marking the stream live.
              gapPendingOnReconnect = false;
              setStreamState('gapped');
              startGapReconcile(connectedAt, streamLive, false);
              postGapBuffer.push(frame);
              const notice = streamNoticeForFrame(frame);
              if (notice)
                toast.error(notice.title, { id: notice.id, description: notice.description });
              continue;
            }
            setStreamState('live', sessionId);
            const frameSid = frameScopeSessionId(frame);
            const reconciledFloor =
              frameSid !== undefined
                ? useLiveStore.getState().entities.reconciled_session_cursors?.[frameSid]
                : undefined;
            const framePos = parseTimelineCursor(frame.cursor);
            const supersededByReconcile =
              frame.eventName !== 'stream.live' &&
              reconciledFloor !== undefined &&
              framePos !== null &&
              framePos <= reconciledFloor;
            batcher.push(frame);
            if (supersededByReconcile) continue;
            science.push(frame);
            liveSources.push(frame);
            dispatchSessionUiFrames(frame, sessionId, { live: streamLive, connectedAt, scope });
            rereadServerResourcesForFrame(queryClient, settings.endpoint, scope, frame, sessionId);
            if (frame.eventName === 'external_agent.settings_updated') {
              handleExternalAgentSettingsUpdatedEvent(queryClient, scope, sessionId, frame);
            }
            if (
              frame.eventName === 'external_agent.tool_call' ||
              frame.eventName === 'external_agent.permission_declined' ||
              frame.eventName === 'turn.completed' ||
              frame.eventName === 'message.completed' ||
              frame.eventName === 'session.rewind'
            ) {
              void queryClient.invalidateQueries({
                queryKey: externalAgentQueryKeys.diff(scope, sessionId),
              });
            }
            takePluginReviewFrame(queryClient, settings.endpoint, frame);
            if (pluginsUpdatedByFrame(frame)) {
              void queryClient.invalidateQueries({
                queryKey: ['plugin-tabs', scope, sessionId],
              });
              invalidatePluginPages(queryClient, scope);
              invalidateA2uiSessionCatalogs(queryClient, scope, sessionId);
            }
            if (
              frame.eventName === 'message.completed' ||
              frame.eventName === 'session.cleared' ||
              frame.eventName === 'session.undo' ||
              frame.eventName === 'session.rewind'
            ) {
              batcher.flush();
            }
            if (frameResetsA2uiSession(frame)) {
              resetA2uiSessionProcessors(frameScopeSessionId(frame) ?? sessionId, scope);
            }
            if (frame.eventName === 'message.deleted') {
              const targetSessionId = frameScopeSessionId(frame) ?? sessionId;
              retireSessionTranscript(targetSessionId);
              scheduleAuthoritativeHistoryRefresh(targetSessionId);
            } else if (
              frame.eventName === 'session.cleared' ||
              frame.eventName === 'session.undo' ||
              frame.eventName === 'session.rewind'
            ) {
              const targetSessionId = frameScopeSessionId(frame) ?? sessionId;
              retireSessionTranscript(targetSessionId);
              runAuthoritativeHistoryRefresh(targetSessionId);
            } else {
              const taskUpdate = taskUpdateForFrame(frame);
              invalidations.push(
                ...queryInvalidationKeysForEvent({
                  endpoint: settings.endpoint,
                  scope,
                  eventName: frame.eventName,
                  sessionId,
                  workspaceId,
                  taskOwnerSessionId: taskUpdate?.owner_session_id,
                  taskInvocationId: taskUpdate?.invocation_id,
                  cursor: frame.cursor,
                }),
              );
              if (
                frame.eventName === 'message.completed' ||
                frame.eventName === 'turn.completed'
              ) {
                invalidations.flushThrottled();
              }
            }
            const notice = streamNoticeForFrame(frame);
            if (notice)
              toast.error(notice.title, { id: notice.id, description: notice.description });
          }
          // The iterator ended without the consumer aborting it — whether or
          // not a frame ever arrived, the connection is gone (server close,
          // idle timeout, network drop). Reporting 'live' here would be a
          // status lie; the next loop iteration's first frame flips it back.
          if (!controller.signal.aborted) await reportDrop();
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error instanceof Error && error.name === 'AbortError') {
            reconcileBeforeConnect = true;
            setStreamState('reconnecting');
            break;
          }
          lastError = error;
          await reportDrop(error);
        }
        if (controller.signal.aborted) break;
        const step = streamReconnectStep(reconnectDelay, lastError);
        await abortableDelay(controller, step.waitMs);
        reconnectDelay = step.nextBackoffMs;
      }
    };
    void consume();
    return () => {
      abortGapReconcile();
      if (pendingHistoryResetTimer !== undefined) {
        window.clearTimeout(pendingHistoryResetTimer);
        pendingHistoryResetTimer = undefined;
      }
      releaseStream();
      controller.abort();
      batcher.stop({ flush: true });
      invalidations.stop({ flush: true });
      science.stop({ flush: true });
      liveSources.stop({ flush: true });
    };
  }, [
    applyFrames,
    followed,
    enabled,
    mergeSnapshots,
    queryClient,
    reconcileSnapshots,
    reconnectEpoch,
    repository,
    scope,
    sessionId,
    setStreamError,
    setStreamState,
    settings.endpoint,
    workspaceId,
  ]);

  return streamError;
}

/** Whether an event adds, answers or withdraws a question or approval someone must see. */
export function isPendingInteractionEvent(eventName: string): boolean {
  return [
    'permission.',
    'user_question.',
    'approval.',
    'question.',
    'a2ui.',
    'mcp.task.',
    'mcp_task.',
    'agent.task.',
    'agent_task.',
    'task.',
    'agent_elicitation_',
    // A connector's setup card in the conversation (CN5).
    'connector.setup.',
  ].some((prefix) => eventName.startsWith(prefix));
}

function isProcessEvent(eventName: string): boolean {
  return [
    'task.',
    'agent.task.',
    'agent_task.',
    'mcp.task.',
    'mcp_task.',
    'run.',
    'subagent.',
  ].some((prefix) => eventName.startsWith(prefix));
}

function isPendingSteerEvent(eventName: string): boolean {
  return (
    eventName === 'message.accepted' ||
    eventName === 'message.cancelled' ||
    eventName.startsWith('pending_steer.') ||
    eventName === 'message.upserted' ||
    // A promotion submits the queued message, which becomes a pending steer
    // whenever the turn it joins is already running.
    eventName === 'queued_message.promoted'
  );
}

function isQueuedMessageEvent(eventName: string): boolean {
  return (
    eventName.startsWith('queued_message.') ||
    // The service drains a queued message into the next turn as a new user
    // message and sends no queued_message.* event for it.
    eventName === 'message.upserted'
  );
}

function isResourceEvent(eventName: string): boolean {
  return eventName.startsWith('resource.');
}

function isSessionArtifactEvent(eventName: string): boolean {
  return [
    'artifact.created',
    'artifact.version.added',
    'artifact.alias.moved',
    'artifact.used',
    'artifact.enriched',
  ].includes(eventName);
}

/**
 * The extra reads one resource event changes, beyond the workspace list.
 *
 * Kept per event rather than blanket: an upload progress tick must not refetch
 * derivatives, structure and deliveries for the whole workspace.
 */
function resourceInvalidationKeys(
  eventName: string,
  endpoint: string,
  workspaceId: string,
): QueryKey[] {
  // A conversion that ended — completed, failed, or cancelled — settles the
  // derivatives and the structure alike; a cancellation leaves exactly the same
  // reads stale as a failure does.
  if (
    eventName === 'resource.processing_completed' ||
    eventName === 'resource.processing_failed' ||
    eventName === 'resource.processing_cancelled'
  ) {
    return [
      queryKeys.workspaceResourceDerivatives(endpoint, workspaceId),
      queryKeys.workspaceResourceStructure(endpoint, workspaceId),
      queryKeys.workspaceResourceStructureNode(endpoint, workspaceId),
    ];
  }
  if (eventName === 'resource.delivery_resolved') {
    return [queryKeys.workspaceResourceDeliveries(endpoint, workspaceId)];
  }
  return [];
}

interface QueryInvalidationEvent {
  cursor?: string;
  taskOwnerSessionId?: string;
  taskInvocationId?: string;
  endpoint: string;
  scope: string;
  eventName: string;
  sessionId: string;
  workspaceId: string;
}

/** Maps wire events to the authoritative REST snapshots that must be refreshed. */
export function queryInvalidationKeysForEvent({
  endpoint,
  scope,
  eventName,
  sessionId,
  workspaceId,
  taskOwnerSessionId,
  taskInvocationId,
  cursor,
}: QueryInvalidationEvent): QueryKey[] {
  // A background script's live feed sends transient upserts (no cursor) every tick;
  // they change a surface, never a pending interaction, so nothing is refetched.
  if (eventName === 'a2ui.surface.upserted' && cursor === '') return [];
  const keys: QueryKey[] = [];
  if (eventName === 'task.updated' && taskOwnerSessionId === sessionId && taskInvocationId) {
    keys.push(queryKeys.transcript(scope, sessionId));
  }
  if (isPendingInteractionEvent(eventName)) {
    // Approvals and questions are both read across all active sessions per
    // connection scope (a descendant session can raise either), so invalidate
    // the connection-scoped prefix each query is keyed under.
    keys.push(
      // The sessions waiting on a person change with every pending interaction.
      queryKeys.sessionsWaiting(endpoint),
      queryKeys.pendingInteractions(scope),
      queryKeys.pendingApprovals(scope),
      queryKeys.pendingQuestions(scope),
      queryKeys.key('flow-questions', scope, sessionId),
      // Adding an offered plugin changes the agent, and what `@` can name.
      queryKeys.key('session-agent', endpoint, sessionId),
      queryKeys.key('summon-targets', endpoint, sessionId),
      queryKeys.key('mentions', endpoint, sessionId),
    );
  }
  if (isProcessEvent(eventName)) {
    keys.push(
      queryKeys.sessionObservabilityDetail(scope, sessionId, 'processes'),
      queryKeys.allSessionReads(endpoint),
      queryKeys.key('task-flow', scope, sessionId),
      queryKeys.key('flow-task-record', scope, sessionId),
    );
  }
  if (eventName === 'semantic.event') {
    keys.push(queryKeys.sessionObservabilityDetail(scope, sessionId, 'agent-iterations'));
    keys.push(['session-work', endpoint, sessionId]);
  }
  if (eventName === 'session.settings.updated') {
    keys.push(queryKeys.key('session-settings', endpoint, sessionId));
  }
  // The agent wrote its plan or todos: the Work rail refreshes now, not on its next poll.
  if (eventName === 'session.work.updated') {
    keys.push(['session-work', endpoint, sessionId]);
  }
  // A turn ended (a scheduled one included) or work changed: next runs may have moved.
  if (eventName === 'session.work.updated' || eventName === 'message.completed') {
    keys.push(['session-work-schedules', endpoint, sessionId]);
  }
  // A browser page opened, changed or closed: the Browser tabs and the Work rail refresh.
  if (eventName.startsWith('browser.page.')) {
    keys.push(['browser-pages', endpoint, sessionId]);
  }
  // The agent's review of a plugin's code moved on, on the question about that plugin.
  // What it says while it runs comes without a cursor, and is taken from the event itself.
  if (eventName === 'plugin.review.updated' && cursor !== '') {
    keys.push(queryKeys.key('plugin-question', endpoint));
  }
  // The question about a plugin is about a newer version of it now.
  if (eventName === 'permission.updated') {
    keys.push(queryKeys.key('plugin-question', endpoint));
  }
  // A connector's values, state or scope changed (an agent-set value included, CN6):
  // its card and everything it starts refresh.
  if (eventName.startsWith('connector.')) {
    keys.push(...CONNECTOR_DEPENDENT_READS.map((key) => queryKeys.key(key, endpoint)));
  }
  // Global model/defaults/catalog events (`lm.provider.*`, `provider_catalog.*`,
  // `session_defaults.updated`) are owned by `AuthLiveStreamSubscriber` on
  // `/v1/events` so mounted sessions do not double-refetch them.
  if (isPendingSteerEvent(eventName)) {
    keys.push(queryKeys.pendingSteers(endpoint, scope, sessionId));
  }
  if (isQueuedMessageEvent(eventName)) {
    keys.push(queryKeys.queuedMessages(endpoint, scope, sessionId));
  }
  if (isResourceEvent(eventName)) {
    keys.push(
      queryKeys.workspaceResources(endpoint, scope, workspaceId),
      ...resourceInvalidationKeys(eventName, endpoint, workspaceId),
    );
  }
  if (isSessionArtifactEvent(eventName)) {
    keys.push(queryKeys.sessionArtifacts(scope, sessionId));
  }
  if (
    eventName === 'session.cleared' ||
    eventName === 'session.undo' ||
    eventName === 'session.rewind'
  ) {
    keys.push(
      queryKeys.transcript(scope, sessionId),
      queryKeys.allSessionReads(endpoint),
      queryKeys.sessionArtifacts(scope, sessionId),
      scienceLogQueryKey(scope, sessionId),
      queryKeys.sessionContext(scope, sessionId),
      queryKeys.pendingSteers(endpoint, scope, sessionId),
      queryKeys.sessionsWaiting(endpoint),
      queryKeys.pendingInteractions(scope),
      queryKeys.pendingApprovals(scope),
      queryKeys.pendingQuestions(scope),
      queryKeys.key('flow-questions', scope, sessionId),
    );
  }
  if (eventName === 'message.completed') {
    keys.push(
      queryKeys.transcript(scope, sessionId),
      queryKeys.allSessionReads(endpoint),
      // Artifact lifecycle records are emitted as semantic events on current
      // runtimes. Reconcile the registry at the authoritative turn boundary so
      // a newly returned resource link never waits for a page reload.
      queryKeys.sessionArtifacts(scope, sessionId),
      queryKeys.sessionObservability(scope, sessionId),
      queryKeys.sessionContext(scope, sessionId),
      queryKeys.key('task-flow', scope, sessionId),
      queryKeys.key('flow-questions', scope, sessionId),
      queryKeys.key('flow-task-record', scope, sessionId),
    );
  }
  if (eventName === 'turn.completed') {
    keys.push(
      queryKeys.key('task-flow', scope, sessionId),
      queryKeys.key('flow-questions', scope, sessionId),
      queryKeys.key('flow-task-record', scope, sessionId),
    );
  }
  // The Files view no longer has a live-event trigger (owner decision: the
  // server-side watcher was dropped after an event-storm defect). It refreshes
  // via polling while mounted + visible (use-workspace-data.ts's
  // refetchInterval), an immediate refetch on open, and the manual Refresh
  // button -- see workbench-resource-browser.tsx's FileBrowser. This is
  // deliberately NOT restoring the old message.completed/fs-or-shell-tool
  // triggers: polling already covers what those approximated, without a
  // hand-maintained event list.
  if (
    eventName === 'session.status_changed' ||
    eventName === 'session.upserted' ||
    eventName === 'session.updated'
  ) {
    keys.push(queryKeys.allSessionReads(endpoint));
    if (eventName === 'session.status_changed' && sessionId) {
      keys.push(
        queryKeys.key('task-flow', scope, sessionId),
        queryKeys.key('flow-questions', scope, sessionId),
      );
    }
    if ((eventName === 'session.upserted' || eventName === 'session.updated') && sessionId) {
      keys.push(queryKeys.key('session', endpoint, sessionId));
      keys.push(queryKeys.key('session-agent', endpoint, sessionId));
      keys.push(queryKeys.key('summon-targets', endpoint, sessionId));
      keys.push(queryKeys.key('mentions', endpoint, sessionId));
    }
  }
  // Execution provenance is a durable projection over the semantic ledger,
  // child lifecycle and artifact custody records. Refresh its provider-keyed
  // queries at those authoritative boundaries so the Timeline does not freeze
  // at the first snapshot it happened to read while a run was still active.
  if (
    eventName === 'semantic.event' ||
    eventName === 'message.completed' ||
    isProcessEvent(eventName) ||
    isSessionArtifactEvent(eventName)
  ) {
    // A child's recorded activity also changes its ancestor's family projection.
    // Prefix invalidation refreshes mounted family queries without polling or fanout.
    keys.push(queryKeys.key('execution-provenance', scope));
  }
  return keys;
}

const STANDALONE_MESSAGE_DELETE_COALESCE_MS = 100;

/**
 * Reads refreshed at most once per window while a turn streams, in milliseconds:
 * the first event refreshes now, later ones in the window refresh once at its end,
 * and the turn's `message.completed` refreshes them all at once. Execution
 * provenance is a graph read that takes seconds on a long session, so per-event
 * refetches cancelled each other and never settled; the session lists are read
 * by many queries and change with every process and status event.
 */
const THROTTLED_INVALIDATION_MS: Readonly<Record<string, number>> = {
  'execution-provenance': LIVE_PROVENANCE_REFRESH_MS,
  'flow-questions': LIVE_SESSION_LIST_REFRESH_MS,
  'flow-task-record': LIVE_SESSION_LIST_REFRESH_MS,
  sessions: LIVE_SESSION_LIST_REFRESH_MS,
  'session-work': LIVE_SESSION_LIST_REFRESH_MS,
  'task-flow': LIVE_SESSION_LIST_REFRESH_MS,
  transcript: LIVE_PROVENANCE_REFRESH_MS,
};

/**
 * A query that a session's stream must not refresh: its data belongs to another
 * conversation, so this stream's events never change it (`meta`).
 */
export const OUTSIDE_LIVE_STREAM = { liveStreamInvalidation: false } as const;

function refreshedByStream(
  query: Query,
  queryClient: Pick<QueryClient, 'getQueriesData'>,
): boolean {
  if (query.meta?.liveStreamInvalidation === false) return false;
  const namespace = query.queryKey[0];
  if (namespace === 'task-flow') {
    const data = query.state.data as FlowRun | null | undefined;
    // Settled flow checkpoints are terminal; later process or turn events in the
    // same session must not refetch historical flow cards.
    if (data && !flowRunActive(data)) return false;
  }
  if (namespace === 'flow-task-record') {
    const data = query.state.data as Pick<AgentTaskRecord, 'status' | 'live_state'> | undefined;
    if (data && settledTaskStatus(data)) return false;
  }
  if (namespace === 'flow-questions') {
    const queryScope = query.queryKey[1];
    const sessionId = query.queryKey[2];
    if (typeof queryScope === 'string' && typeof sessionId === 'string') {
      const flows = queryClient.getQueriesData<FlowRun | null>({
        queryKey: queryKeys.key('task-flow', queryScope, sessionId),
      });
      if (flows.length > 0 && flows.every(([, run]) => run != null && !flowRunActive(run))) {
        return false;
      }
    }
  }
  return true;
}

class QueryInvalidationBatcher {
  private readonly pending = new Map<string, QueryKey>();
  /** Window-opening refreshes of throttled reads; they never abort a read in flight. */
  private readonly leading = new Map<string, QueryKey>();
  private readonly throttled = new Map<string, { key: QueryKey; due: boolean; timer?: number }>();
  private readonly lastRefresh = new Map<string, number>();
  private readonly rereads = new Set<string>();
  private scheduled = false;
  private stopped = false;

  constructor(
    private readonly queryClient: Pick<
      QueryClient,
      'invalidateQueries' | 'isFetching' | 'getQueriesData'
    >,
  ) {}

  push(...keys: QueryKey[]): void {
    if (this.stopped) return;
    for (const key of keys) {
      const id = JSON.stringify(key);
      const windowMs = THROTTLED_INVALIDATION_MS[String(key[0])];
      if (windowMs === undefined) {
        this.pending.set(id, key);
        continue;
      }
      const elapsed = Date.now() - (this.lastRefresh.get(id) ?? 0);
      const entry = this.throttled.get(id);
      if (entry) {
        entry.due = true;
      } else if (elapsed >= windowMs) {
        this.leading.set(id, key);
        this.lastRefresh.set(id, Date.now());
        this.throttled.set(id, { key, due: false, timer: this.windowEnd(id, windowMs) });
      } else {
        this.throttled.set(id, { key, due: true, timer: this.windowEnd(id, windowMs - elapsed) });
      }
    }
    if (this.scheduled || this.pending.size + this.leading.size === 0) return;
    this.scheduled = true;
    queueMicrotask(() => this.flush());
  }

  /**
   * The turn ended: refresh every throttled read now, with nothing left waiting.
   * A read already in flight is allowed to finish and is then read once more, so
   * the final state arrives without aborting a request.
   */
  flushThrottled(): void {
    for (const [id, entry] of this.throttled) {
      window.clearTimeout(entry.timer);
      const wasLeading = this.leading.delete(id);
      if (entry.due || wasLeading) this.refreshAfterInFlight(entry.key);
      this.lastRefresh.set(id, Date.now());
    }
    this.throttled.clear();
  }

  dropKey(queryKey: QueryKey): void {
    const id = JSON.stringify(queryKey);
    this.pending.delete(id);
    this.leading.delete(id);
    const entry = this.throttled.get(id);
    if (entry) {
      window.clearTimeout(entry.timer);
      this.throttled.delete(id);
    }
  }

  flush(): void {
    this.scheduled = false;
    const keys = [...this.pending.values()];
    const leading = [...this.leading.values()];
    this.pending.clear();
    this.leading.clear();
    // A read already in flight may predate these events: let it finish, then read once more.
    for (const key of keys) this.refreshAfterInFlight(key);
    this.invalidate(leading, false);
  }

  stop({ flush }: { flush: boolean }): void {
    if (flush) {
      this.flushThrottled();
      this.flush();
    }
    for (const entry of this.throttled.values()) window.clearTimeout(entry.timer);
    this.throttled.clear();
    this.stopped = true;
    this.pending.clear();
    this.leading.clear();
  }

  private windowEnd(id: string, delayMs: number): number {
    return window.setTimeout(() => {
      const entry = this.throttled.get(id);
      this.throttled.delete(id);
      if (!entry?.due || this.stopped) return;
      this.lastRefresh.set(id, Date.now());
      // A read still in flight from the window's start is kept, not restarted.
      this.invalidate([entry.key], false);
    }, delayMs);
  }

  private refreshAfterInFlight(queryKey: QueryKey): void {
    const id = JSON.stringify(queryKey);
    const predicate = (query: Query) => refreshedByStream(query, this.queryClient);
    const inFlight = this.queryClient.isFetching({ queryKey, predicate }) > 0;
    const refresh = () =>
      this.queryClient.invalidateQueries({ queryKey, predicate }, { cancelRefetch: false });
    // One trailing read per key covers every event that arrived during the read in flight.
    const trailing = inFlight && !this.rereads.has(id);
    if (trailing) this.rereads.add(id);
    void refresh()
      .catch(() => undefined)
      .then(() => {
        if (!trailing) return;
        this.rereads.delete(id);
        if (!this.stopped) return refresh();
      })
      .catch(() => undefined);
  }

  private invalidate(keys: readonly QueryKey[], cancelRefetch: boolean): void {
    if (keys.length === 0) return;
    const predicate = (query: Query) => refreshedByStream(query, this.queryClient);
    void Promise.allSettled(
      keys.map((queryKey) =>
        this.queryClient.invalidateQueries({ queryKey, predicate }, { cancelRefetch }),
      ),
    );
  }
}

function nextReconciledSessionCursors(
  current: Record<string, number> | undefined,
  sessionId: string,
  snapshotFloor: number | null,
): Record<string, number> {
  const next: Record<string, number> = { ...current };
  if (snapshotFloor !== null) {
    next[sessionId] = snapshotFloor;
  } else {
    delete next[sessionId];
  }
  return next;
}

function nextSessionCursors(
  current: Record<string, string> | undefined,
  sessionId: string,
  cursor: string | undefined,
): Record<string, string> {
  const next: Record<string, string> = { ...current };
  if (cursor !== undefined && cursor !== '' && cursor !== '0') {
    next[sessionId] = cursor;
  } else {
    delete next[sessionId];
  }
  return next;
}

function frameScopeSessionId(frame: TransportFrame): string | undefined {
  const data = frame.data as
    | {
        entity_id?: unknown;
        scope?: { session_id?: unknown };
        payload?: { session_id?: unknown; id?: unknown };
      }
    | null
    | undefined;
  if (typeof data?.scope?.session_id === 'string' && data.scope.session_id.length > 0) {
    return data.scope.session_id;
  }
  if (typeof data?.payload?.session_id === 'string' && data.payload.session_id.length > 0) {
    return data.payload.session_id;
  }
  if (
    frame.eventName.startsWith('session.') &&
    typeof data?.payload?.id === 'string' &&
    data.payload.id.length > 0
  ) {
    return data.payload.id;
  }
  if (
    frame.eventName.startsWith('session.') &&
    typeof data?.entity_id === 'string' &&
    data.entity_id.length > 0
  ) {
    return data.entity_id;
  }
  return undefined;
}
