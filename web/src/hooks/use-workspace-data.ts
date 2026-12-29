import { useSessionCacheRetention } from './use-session-cache-retention';
import { useSessionResourceLoading } from './use-session-resource-loading';
import { loadSessionResource } from '@/lib/session-resource-loading';
import {
  readConditionalInteractions,
  resetSessionActivityQueries,
} from '@/lib/conditional-poll';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_RESULT_FIELDS } from '@/lib/query-notify';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  messageSnapshotCursors,
  parseSnapshotCursor,
  SessionArtifactsScopeError,
  TransportError,
  type Session,
} from '@clio/core/v3';
import { retryRead } from '@/lib/connection-attempt';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as workspaceRouteState from '@/components/clio/workspace-route-state';
import { sessionAgentLabel } from '@/lib/plugin-presentation';
import { useInstalledAgents } from '@/hooks/use-session-agent';
import { buildContextTargets, resolveContextSession } from '@/lib/context-targets';
import { recordById } from '@/lib/entities';
import { resetA2uiSessionProcessors } from '@/lib/a2ui/registry-store';
import {
  didSessionRewindOnReconcile,
  fetchActiveA2uiSurfacesSnapshot,
  resolveActiveA2uiSurfaces,
  withResolvedActiveA2uiSurfaces,
} from '@/lib/a2ui/rewind-guard';
import { livePollInterval, useLiveStreamHealthy } from './use-live-poll-interval';
import {
  ACTIVE_SESSION_POLL_MS,
  ACTIVE_TRANSCRIPT_POLL_MS,
  WAITING_SESSIONS_POLL_MS,
  PENDING_INTERACTIONS_FANOUT_CAP,
  PENDING_INTERACTIONS_FANOUT_POLL_MS,
  PENDING_INTERACTIONS_FANOUT_STALE_TIME_MS,
  TRANSCRIPT_PAGE_SIZE,
} from '@/lib/runtime-limits';
import { sessionArtifactEntities, sessionArtifactVersionEntities } from '@/lib/session-artifacts';
import {
  hasReloadSessions,
  hasReloadTranscript,
  isTranscriptSnapshotRetired,
  readReloadAllSessions,
  readReloadInteractions,
  readReloadSessions,
  readReloadTranscript,
  readReloadWorkspaces,
  writeReloadAllSessions,
  writeReloadInteractions,
  writeReloadSessions,
  writeReloadTranscript,
  writeReloadWorkspaces,
} from '@/lib/session-reload-cache';
import { withSubagentOrigins } from '@/lib/subagent-origins';
import { isSessionActive } from '@/lib/session-state';
import { rememberValidatedWorkspaceRoute } from '@/lib/workspace-route-memory';
import { useAppearancePreferences } from '@/providers/appearance-provider';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import { useLiveStore } from '@/store/live-store';
import { useA2uiSessionRegistry } from '@/lib/a2ui/processor-store';
import { computeA2uiReferencedSessionIds, computeInteractionSessionIds } from './a2ui-session-ids';
import { useRepository } from './use-repository';
import { useRequestedSessionLookup } from './use-requested-session-lookup';
import { useKnownSessions } from './use-known-sessions';
import { useLegacyRequestLedgers } from './use-legacy-request-ledgers';
import { mergeSessionSubagents } from '@/lib/session-agent-tasks';
import { useSessionContext } from './use-session-context';
import { useExecutionProvenance } from './use-execution-provenance';
import { useActiveModelOptions } from './use-active-model-options';
import { useLiveEntities } from './use-live-entities';
import { OUTSIDE_LIVE_STREAM, useSessionLiveStream } from './use-session-live-stream';
import { useVariantRunHydration } from './use-variant-run-hydration';
import { useSessionObservability } from './use-session-observability';
import { useWorkspaceCapabilities } from './use-workspace-capabilities';
import {
  hasUnifiedInteractionCapability,
  interactionRootSessionId,
  legacyPendingInteractions,
} from '@/lib/pending-interaction-contract';
import { STORE_REFUSED } from '@/components/clio/composer-failure';

interface UseWorkspaceDataInput {
  contextTargetId: string;
  /**
   * Optional isolated file workspace scope (e.g. `session:<sid>` for Code worktrees).
   * Pass a resolver when the scope depends on verified session metadata; returning `''`
   * keeps file queries disabled without falling back to `workspaceId`.
   */
  fileWorkspaceId?: string | ((session: Session | undefined) => string);
  /** Whether the Files view (workbench.tsx's fixed 'files' tab) is the currently mounted tab. */
  filesViewActive?: boolean;
  /** Persist this workspace/session as the last Agent route (disabled for `/code`). */
  rememberRoute?: boolean;
  sessionId: string;
  workspaceId: string;
}

/** Owns authoritative workspace/session reads and their normalized live projections. */
export function useWorkspaceData({
  contextTargetId,
  fileWorkspaceId,
  filesViewActive = false,
  rememberRoute = true,
  sessionId,
  workspaceId,
}: UseWorkspaceDataInput) {
  const { retainer, snapshotSync } = useSessionCacheRetention(sessionId);
  const queryClient = useQueryClient();
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const entities = useLiveEntities();
  const mergeSnapshots = useLiveStore((state) => state.mergeSnapshots);
  const addSnapshots = useLiveStore((state) => state.addSnapshots);
  const clearSessionArtifacts = useLiveStore((state) => state.clearSessionArtifacts);
  const { capabilities, modelConfiguration } = useWorkspaceCapabilities();
  const activeTargetKey = sessionId ? `${scope}\0${sessionId}` : '';
  const activeTargetRef = useRef(activeTargetKey);
  useLayoutEffect(() => {
    activeTargetRef.current = activeTargetKey;
  }, [activeTargetKey]);
  const sessionReconcileVersion = useLiveStore((state) =>
    sessionId ? (state.sessionTranscriptReconcileVersions[sessionId] ?? 0) : 0,
  );
  const reloadWorkspaces = useMemo(() => readReloadWorkspaces(scope), [scope]);
  const reloadSessions = useMemo(
    () =>
      sessionId && sessionReconcileVersion >= 0
        ? readReloadSessions(scope, `family:${sessionId}`)
        : undefined,
    [scope, sessionId, sessionReconcileVersion],
  );
  const reloadAllSessions = useMemo(() => readReloadAllSessions(scope), [scope]);
  const reloadTranscript = useMemo(
    () => (sessionReconcileVersion >= 0 ? readReloadTranscript(scope, sessionId) : undefined),
    [scope, sessionId, sessionReconcileVersion],
  );

  // Polls below yield to the live stream: its events invalidate these reads, so
  // they poll fast only while no stream delivers, and pause in a hidden tab.
  const streamHealthy = useLiveStreamHealthy();
  const workspaces = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
    placeholderData: reloadWorkspaces,
  });
  // The open conversation's tree only (its root, every descendant, any ancestor
  // between): no view loads every session (R3). Bounded by this conversation.
  const sessions = useQuery({
    queryKey: queryKeys.sessionFamily(settings.endpoint, sessionId),
    queryFn: async ({ signal }) => {
      const familyKey = queryKeys.sessionFamily(settings.endpoint, sessionId);
      const startedQuery = queryClient.getQueryCache().find({
        queryKey: familyKey,
        exact: true,
      });
      const startSeq = snapshotSync.nextSeq();
      const result = await repository.sessionFamily(sessionId, signal);
      if (
        !signal.aborted &&
        startedQuery !== undefined &&
        queryClient.getQueryCache().find({ queryKey: familyKey, exact: true }) === startedQuery &&
        (retainer.isRetained(sessionId) || activeTargetRef.current === activeTargetKey)
      ) {
        snapshotSync.recordFamilyStart(sessionId, startSeq);
      }
      return result;
    },
    enabled: Boolean(sessionId),
    placeholderData: () =>
      reloadSessions && sessionId && hasReloadSessions(scope, `family:${sessionId}`)
        ? reloadSessions
        : undefined,
    refetchInterval: (query) => {
      const current = query.state.data?.find((item) => item.id === sessionId);
      return current && isSessionActive(current.state)
        ? livePollInterval(ACTIVE_SESSION_POLL_MS, streamHealthy)
        : false;
    },
  });
  // Sessions waiting on a person (a permission or an answer) and their ancestors:
  // what the attention surfaces place under each root, from one small query.
  const waitingSessions = useQuery({
    queryKey: queryKeys.sessionsWaiting(settings.endpoint),
    queryFn: ({ signal }) => repository.sessionsWaitingOnPerson(signal),
    placeholderData: reloadAllSessions,
    refetchInterval: WAITING_SESSIONS_POLL_MS,
  });
  const supportsUnifiedInteractions = hasUnifiedInteractionCapability(
    capabilities.data?.capabilities,
  );
  // Capability detection may only ADD the normalized read; it may never subtract
  // the legacy ledgers. Gating these on a resolved capability read made a failing
  // or still-pending `/v1/capabilities` blank the whole interaction surface — a
  // blocked agent with nothing on screen to unblock it. Unresolved means legacy,
  // which is what every backend answered before the capability existed.
  const useLegacyInteractions = !supportsUnifiedInteractions;
  // The attention feed reads every conversation's requests whether or not one
  // is open (Runs, a new conversation), so the bell never shows a false empty.
  // Interaction events on the stream invalidate these; a background session's
  // request still arrives within the waiting-sessions cadence. While this family
  // waits on a person, a missed event would leave the agent blocked with nothing
  // on screen, so the read stays fast.
  const familyAwaitsPerson =
    (sessions.data?.some(
      (item) => item.state === 'waiting_user' || item.state === 'waiting_permission',
    ) ??
      false) ||
    Object.values(entities.tasks).some(
      (task) =>
        task.session_id === sessionId &&
        (task.state === 'waiting_user' || task.state === 'waiting_permission'),
    );
  // With no conversation open there is no stream to invalidate these, and the
  // attention feed only needs the waiting-sessions cadence. When the focused
  // session's live stream is healthy and nothing is awaiting a person, stream
  // events invalidate pending interactions directly so the poll stays quiet.
  const interactionPollMs: number | false = !sessionId
    ? WAITING_SESSIONS_POLL_MS
    : familyAwaitsPerson
      ? ACTIVE_SESSION_POLL_MS
      : streamHealthy
        ? false
        : livePollInterval(ACTIVE_SESSION_POLL_MS, false, WAITING_SESSIONS_POLL_MS);
  const { approvals, questions, requestOwners } = useLegacyRequestLedgers({
    enabled: useLegacyInteractions,
    pollMs: interactionPollMs,
    family: sessions.data,
    waiting: waitingSessions.data,
  });
  const allSessions = useKnownSessions(
    sessions,
    waitingSessions,
    Boolean(sessionId),
    requestOwners,
  );
  const hierarchySessions = useMemo(() => allSessions.data ?? [], [allSessions.data]);
  const attendedSessionRoot = useMemo(
    () => interactionRootSessionId(sessionId, hierarchySessions),
    [hierarchySessions, sessionId],
  );
  const attendedSessionId = attendedSessionRoot.id;
  const reloadInteractions = useMemo(
    () => readReloadInteractions(scope, attendedSessionId),
    [attendedSessionId, scope],
  );
  const transcriptKey = useMemo(
    () => queryKeys.transcriptPage(scope, sessionId),
    [scope, sessionId],
  );
  const transcript = useQuery({
    queryKey: transcriptKey,
    // The newest page only: older messages load on scroll (useEarlierMessages).
    queryFn: async ({ signal }) => {
      const startedWhileLive = useLiveStore.getState().liveStreamSessionId === sessionId;
      const startedQuery = queryClient.getQueryCache().find({
        queryKey: transcriptKey,
        exact: true,
      });
      const snapshot = await repository.transcript(sessionId, signal, {
        limit: TRANSCRIPT_PAGE_SIZE,
        scope: 'active',
      });
      if (signal.aborted) return snapshot;
      // Read session-wide active surfaces AFTER `transcript` so
      // `snapshot.cursor` remains a guaranteed lower bound for companion
      // surface state on initial load, reload, and post-rewind refetch.
      const surfacesSnapshot = await fetchActiveA2uiSurfacesSnapshot(repository, sessionId, signal);
      const mergedSnapshot = withResolvedActiveA2uiSurfaces(snapshot, surfacesSnapshot, sessionId);
      if (
        !signal.aborted &&
        startedQuery !== undefined &&
        queryClient.getQueryCache().find({ queryKey: transcriptKey, exact: true }) ===
          startedQuery &&
        (retainer.isRetained(sessionId) || activeTargetRef.current === activeTargetKey)
      ) {
        snapshotSync.recordTranscriptResolved(sessionId, mergedSnapshot.cursor, startedWhileLive);
      }
      return mergedSnapshot;
    },
    enabled: Boolean(sessionId),
    placeholderData: () =>
      reloadTranscript && hasReloadTranscript(scope, sessionId) ? reloadTranscript : undefined,
    // The fetch flag is read by the components that show it (useQueryFetching), so
    // a background refetch does not re-render the whole page.
    notifyOnChangeProps: [...QUERY_RESULT_FIELDS, 'isPlaceholderData'],
    refetchOnWindowFocus: () => !streamHealthy,
    // Poll the active transcript only when SSE is unhealthy; while connected,
    // live events and turn-end reconciliation keep it current without looping.
    refetchInterval: () => {
      if (streamHealthy) return false;
      const current = sessions.data?.find((item) => item.id === sessionId);
      return current && isSessionActive(current.state) ? ACTIVE_TRANSCRIPT_POLL_MS : false;
    },
  });
  // First open, reload, and switch start `sessionFamily` and `transcript` in
  // parallel so startup is never serialized. Because the first stream resumes at
  // `transcript.data.cursor` (skipping earlier events), a `sessionFamily` read
  // begun before `transcript` resolved can retain pre-recovery metadata while
  // the transcript already shows recovered rows. Reconcile `sessionFamily` once
  // in the background after a non-live transcript read with a positive cursor
  // (including when a slow/non-cooperative pre-transcript request settles late),
  // and reset warm Activity watermarks when a returning session's cursor moved
  // while its stream was disconnected.
  useEffect(() => {
    if (!sessionId || !transcript.data || transcript.isPlaceholderData) return;
    const state = snapshotSync.get(sessionId);
    if (!state || state.resolvedTranscriptSeq === 0) {
      snapshotSync.recordExternalTranscriptCursor(sessionId, transcript.data.cursor);
      return;
    }
    const activity = snapshotSync.markActivitySynced(
      sessionId,
      state.resolvedTranscriptSeq,
      state.resolvedTranscriptCursor,
    );
    if (activity.alreadySynced) {
      if (transcript.data.cursor !== state.lastTranscriptCursor) {
        snapshotSync.recordExternalTranscriptCursor(sessionId, transcript.data.cursor);
      }
    } else if (
      !state.resolvedTranscriptWhileLive &&
      activity.previousCursor !== undefined &&
      state.resolvedTranscriptCursor !== activity.previousCursor
    ) {
      void resetSessionActivityQueries(queryClient, settings.endpoint, sessionId, {
        scope,
        includeFamilyProvenance: true,
      });
    }
    if (state.resolvedTranscriptWhileLive) return;
    const hasTimelineCursor = Boolean(
      state.resolvedTranscriptCursor && state.resolvedTranscriptCursor !== '0',
    );
    if (!hasTimelineCursor || state.familyStartSeq >= state.resolvedTranscriptSeq) return;
    const attemptKey = `${state.resolvedTranscriptSeq}:${sessions.fetchStatus}`;
    if (!snapshotSync.markFamilySyncAttempt(sessionId, attemptKey)) return;
    void queryClient.refetchQueries(
      { queryKey: queryKeys.sessionFamily(settings.endpoint, sessionId), exact: true },
      { cancelRefetch: true },
    );
  }, [
    queryClient,
    scope,
    sessionId,
    sessions.fetchStatus,
    settings.endpoint,
    snapshotSync,
    transcript.data,
    transcript.isPlaceholderData,
  ]);
  const surrounding = useSessionResourceLoading(
    `${scope}:${sessionId}`,
    // A new-conversation draft has no transcript to wait for.
    !sessionId || (Boolean(transcript.data) && !transcript.isPlaceholderData),
  );
  const { refetch: refetchTranscript } = transcript;
  const previousSessionState = useRef<{ sessionId: string; active: boolean } | null>(null);
  const terminalReconciliation = useRef('');
  useEffect(() => {
    const current = sessions.data?.find((item) => item.id === sessionId);
    if (!current) return;
    const wasActive =
      previousSessionState.current?.sessionId === sessionId && previousSessionState.current.active;
    const active = isSessionActive(current.state);
    previousSessionState.current = { sessionId, active };
    // A terminal session snapshot can arrive even if its final stream frame did not.
    // Reconcile the transcript before active-session polling stops.
    const completionKey = `${sessionId}:${current.updated_at}:${current.message_count ?? 0}`;
    // A bounded page holds fewer messages than the session by design; only a
    // complete transcript (no older page) can be missing messages.
    const missingMessages =
      !active &&
      !transcript.data?.next_cursor &&
      (current.message_count ?? 0) > (transcript.data?.messages.length ?? 0);
    if (
      (wasActive && !active) ||
      current.state === 'failed' ||
      (missingMessages && terminalReconciliation.current !== completionKey)
    ) {
      terminalReconciliation.current = completionKey;
      void refetchTranscript();
    }
  }, [
    refetchTranscript,
    sessionId,
    sessions.data,
    transcript.data?.messages.length,
    transcript.data?.next_cursor,
  ]);
  const sessionArtifactsKey = queryKeys.sessionArtifacts(scope, sessionId, 'active');
  const sessionArtifacts = useQuery({
    queryKey: sessionArtifactsKey,
    queryFn: async ({ signal }) => {
      try {
        return await loadSessionResource(surrounding, signal, () =>
          repository.sessionArtifacts(sessionId, signal, { scope: 'active' }),
        );
      } catch (error) {
        if (error instanceof SessionArtifactsScopeError) {
          // TanStack Query's `setQueryData(key, undefined)` is a no-op; clear the
          // cached entry's `data` directly and evict session artifacts from the
          // live store so stale pre-rewind outputs cannot survive a failed refetch
          // while still surfacing `SessionArtifactsScopeError`.
          queryClient
            .getQueryCache()
            .find({ queryKey: sessionArtifactsKey, exact: true })
            ?.setState({ data: undefined, dataUpdatedAt: 0 });
          if (sessionId) clearSessionArtifacts(sessionId);
        }
        throw error;
      }
    },
    enabled: Boolean(sessionId) && surrounding.enabled,
    retry: (failures, error) =>
      error instanceof SessionArtifactsScopeError ? false : retryRead(failures, error),
  });
  const hasArtifactScopeMismatchError =
    sessionArtifacts.error instanceof SessionArtifactsScopeError;
  const activeSessionArtifacts =
    !hasArtifactScopeMismatchError && sessionArtifacts.data?.scope === 'active'
      ? sessionArtifacts.data
      : undefined;
  const streamSession =
    entities.sessions[sessionId] ?? sessions.data?.find((item) => item.id === sessionId);
  const sessionStreamSupported = workspaceRouteState.canOpenSessionStream(
    capabilities.data?.gact_versions,
    sessionId,
  );
  const streamError = useSessionLiveStream({
    enabled:
      sessionStreamSupported &&
      streamSession?.workspace_id === workspaceId &&
      // The first connection resumes from the transcript's cursor (read or failed).
      transcript.isFetched,
    // While the session or its transcript is still being read, the stream that will
    // open reads "Connecting" rather than the service probe's "Live".
    expected:
      sessionStreamSupported &&
      (streamSession
        ? !workspaceId || streamSession.workspace_id === workspaceId
        : !sessions.isFetched),
    initialCursor: transcript.data?.cursor,
    sessionId,
    workspaceId,
  });
  useVariantRunHydration({ enabled: Boolean(surrounding.enabled), sessionId });
  const attendedInteractionsKey = queryKeys.pendingInteractions(scope, attendedSessionId);
  const normalizedInteractions = useQuery({
    queryKey: attendedInteractionsKey,
    notifyOnChangeProps: ['data', 'error', 'isPlaceholderData'],
    queryFn: ({ signal }) =>
      readConditionalInteractions(repository, queryClient, attendedInteractionsKey, attendedSessionId, signal),
    enabled:
      Boolean(attendedSessionId) && allSessions.data !== undefined && supportsUnifiedInteractions,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scope && previousQuery?.queryKey[2] === attendedSessionId
        ? previous
        : undefined,
    // A conversation the service no longer has stays missing: no retry burst and
    // no 1.5 s poll of the 404. Opening it again or a live event refetches it.
    retry: (failures, error) => !sessionMissing(error) && retryRead(failures, error),
    refetchInterval: (query) => (sessionMissing(query.state.error) ? false : interactionPollMs),
  });
  const attentionRootSessionIds = useMemo(() => {
    if (!supportsUnifiedInteractions) return [];
    // A busy workspace with many background sessions cannot open one request
    // per root session on every render — capped, not unbounded fan-out.
    return [
      ...new Set(
        hierarchySessions
          .filter((candidate) => !candidate.archived)
          .map((candidate) => interactionRootSessionId(candidate.id, hierarchySessions).id)
          .filter((candidateId) => candidateId !== attendedSessionId),
      ),
    ].slice(0, PENDING_INTERACTIONS_FANOUT_CAP);
  }, [attendedSessionId, hierarchySessions, supportsUnifiedInteractions]);
  const attentionInteractionQueries = useQueries({
    queries: attentionRootSessionIds.map((rootSessionId) => {
      const rootKey = queryKeys.pendingInteractions(scope, rootSessionId);
      return {
        queryKey: rootKey,
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          readConditionalInteractions(repository, queryClient, rootKey, rootSessionId, signal),
        staleTime: PENDING_INTERACTIONS_FANOUT_STALE_TIME_MS,
        meta: OUTSIDE_LIVE_STREAM,
        refetchInterval: sessionId ? undefined : PENDING_INTERACTIONS_FANOUT_POLL_MS,
      };
    }),
    combine: (results) => ({
      error: results.find((query) => query.error)?.error,
      interactions: results.flatMap((query) => query.data?.interactions ?? []),
    }),
  });
  // A session that starts or stops waiting, or a waiting one that moves on, changes
  // this list: re-read the other roots' requests then, instead of on a fast timer.
  const waitingSignature = useMemo(
    () =>
      `${scope}|${(waitingSessions.data ?? [])
        .map((item) => `${item.id}:${item.state}:${item.updated_at}`)
        .toSorted()
        .join('|')}`,
    [scope, waitingSessions.data],
  );
  const readWaitingSignature = useRef(waitingSignature);
  useEffect(() => {
    if (readWaitingSignature.current === waitingSignature) return;
    readWaitingSignature.current = waitingSignature;
    for (const rootSessionId of attentionRootSessionIds) {
      void queryClient.invalidateQueries(
        { queryKey: queryKeys.pendingInteractions(scope, rootSessionId), exact: true },
        { cancelRefetch: false },
      );
    }
  }, [attentionRootSessionIds, queryClient, scope, waitingSignature]);
  const attentionInteractionsError = attentionInteractionQueries.error;
  const legacyInteractions = useMemo(
    () => legacyPendingInteractions(hierarchySessions, approvals.data ?? [], questions.data ?? []),
    [approvals.data, hierarchySessions, questions.data],
  );
  const legacyAttendedInteractions = useMemo(
    () =>
      legacyInteractions.filter(
        (interaction) => interaction.attended_session_id === attendedSessionId,
      ),
    [attendedSessionId, legacyInteractions],
  );
  const legacyReady = approvals.isFetched || questions.isFetched;
  // Hold cached/legacy interactions until the authoritative query resolves after
  // reload or capability detection, so pending approvals never vanish (#7).
  const hasNormalizedInteractions =
    supportsUnifiedInteractions && normalizedInteractions.data !== undefined;
  const interactions = useMemo(() => {
    if (hasNormalizedInteractions) return normalizedInteractions.data.interactions;
    if (legacyAttendedInteractions.length > 0 || (!supportsUnifiedInteractions && legacyReady)) {
      return legacyAttendedInteractions;
    }
    return reloadInteractions ?? legacyAttendedInteractions;
  }, [
    hasNormalizedInteractions,
    legacyAttendedInteractions,
    legacyReady,
    normalizedInteractions.data,
    reloadInteractions,
    supportsUnifiedInteractions,
  ]);
  // Every other root's requests count whether or not a conversation is open: with
  // none open there is no attended read, and gating these on it dropped a pending
  // question whose session stayed idle until that session was opened.
  const attentionInteractions = useMemo(
    () =>
      supportsUnifiedInteractions
        ? [...interactions, ...attentionInteractionQueries.interactions]
        : legacyInteractions.length > 0 || legacyReady
          ? legacyInteractions
          : (reloadInteractions ?? legacyInteractions),
    [
      interactions,
      attentionInteractionQueries.interactions,
      legacyInteractions,
      legacyReady,
      reloadInteractions,
      supportsUnifiedInteractions,
    ],
  );
  useEffect(() => {
    if (!attendedSessionId) return;
    if (hasNormalizedInteractions && !normalizedInteractions.isPlaceholderData) {
      writeReloadInteractions(scope, attendedSessionId, normalizedInteractions.data.interactions);
    } else if (
      !supportsUnifiedInteractions &&
      legacyReady &&
      !approvals.isPlaceholderData &&
      !questions.isPlaceholderData
    ) {
      writeReloadInteractions(scope, attendedSessionId, legacyAttendedInteractions);
    }
  }, [
    approvals.isPlaceholderData,
    attendedSessionId,
    hasNormalizedInteractions,
    legacyAttendedInteractions,
    legacyReady,
    normalizedInteractions.data,
    normalizedInteractions.isPlaceholderData,
    questions.isPlaceholderData,
    scope,
    supportsUnifiedInteractions,
  ]);
  const a2uiOwnerIds = useMemo(
    () => [
      ...new Set(
        interactions
          .filter((interaction) => Boolean(interaction.source.surface_id))
          .map((interaction) => interaction.owner_session_id),
      ),
    ],
    [interactions],
  );
  const interactionSurfaceSnapshots = useQueries({
    queries: a2uiOwnerIds.map((ownerSessionId) => ({
      queryKey: queryKeys.transcript(scope, ownerSessionId, 'pending-a2ui'),
      // The newest page only: the whole transcript of every owner was read here
      // (and re-read on each transcript invalidation) just to find a question's card.
      queryFn: ({ signal }) =>
        repository.transcript(ownerSessionId, signal, {
          limit: TRANSCRIPT_PAGE_SIZE,
          scope: 'active',
        }),
    })),
  });
  const interactionSurfaces = {
    ...entities.surfaces,
    ...Object.fromEntries(
      interactionSurfaceSnapshots
        .flatMap((snapshot) => snapshot.data?.surfaces ?? [])
        .map((surface) => [`${surface.session_id}:${surface.id}`, surface]),
    ),
  };
  // A one-shot read: a card left waiting on a surface that missed its live
  // event (rather than one that never existed) has no other path to recover
  // without this — a poll interval is not wired for these snapshots.
  const refetchInteractionSurfaces = useCallback(() => {
    void Promise.all(interactionSurfaceSnapshots.map((snapshot) => snapshot.refetch()));
  }, [interactionSurfaceSnapshots]);

  useEffect(() => {
    if (workspaces.data) mergeSnapshots({ workspaces: recordById(workspaces.data) });
  }, [mergeSnapshots, workspaces.data]);
  useEffect(() => {
    if (workspaces.data && !workspaces.isPlaceholderData) {
      writeReloadWorkspaces(scope, workspaces.data);
    }
  }, [scope, workspaces.data, workspaces.isPlaceholderData]);
  useEffect(() => {
    if (sessions.data) mergeSnapshots({ sessions: recordById(sessions.data) });
  }, [mergeSnapshots, sessions.data]);
  useEffect(() => {
    if (sessionId && sessions.data && !sessions.isPlaceholderData) {
      writeReloadSessions(scope, `family:${sessionId}`, sessions.data);
    }
  }, [scope, sessionId, sessions.data, sessions.isPlaceholderData]);
  useEffect(() => {
    if (waitingSessions.data && !waitingSessions.isPlaceholderData) {
      writeReloadAllSessions(scope, waitingSessions.data);
    }
  }, [scope, waitingSessions.data, waitingSessions.isPlaceholderData]);
  const clearedCursor = useLiveStore((state) =>
    sessionId ? state.entities.cleared_session_cursors?.[sessionId] : undefined,
  );
  const reconciledCursor = useLiveStore((state) =>
    sessionId ? state.entities.reconciled_session_cursors?.[sessionId] : undefined,
  );
  const transcriptCursor = parseSnapshotCursor(transcript.data?.cursor);
  const transcriptStale =
    (clearedCursor !== undefined &&
      (transcriptCursor === null || transcriptCursor < clearedCursor)) ||
    (reconciledCursor !== undefined &&
      transcriptCursor !== null &&
      transcriptCursor < reconciledCursor);
  const activeTranscriptData =
    transcript.data && !isTranscriptSnapshotRetired(transcript.data) && !transcriptStale
      ? transcript.data
      : undefined;
  useEffect(() => {
    if (!activeTranscriptData) return;
    // While the reader has scrolled far back into history (newer pages evicted),
    // a background tail refetch must not clobber their reading window.
    if (sessionId && useLiveStore.getState().detachedTranscriptSessions[sessionId]) return;
    const priorEntities = useLiveStore.getState().entities;
    mergeSnapshots({
      messages: recordById(activeTranscriptData.messages),
      tools: recordById(activeTranscriptData.tools),
      tasks: recordById(activeTranscriptData.tasks),
      subagents: recordById(activeTranscriptData.subagents),
      surfaces: sessionId
        ? resolveActiveA2uiSurfaces(
            activeTranscriptData,
            undefined,
            sessionId,
            priorEntities.deleted_message_cursors,
          )
        : recordById(activeTranscriptData.surfaces),
      message_snapshot_cursors: messageSnapshotCursors(
        activeTranscriptData.messages,
        activeTranscriptData.cursor,
      ),
    });
    if (sessionId) {
      const nextEntities = useLiveStore.getState().entities;
      // Comparing `priorEntities` against post-merge `nextEntities` ensures a
      // live-rewind refetch that rolls back a retained same-ID surface to a
      // lower revision resets its MessageProcessor cleanly, while a stale
      // background refetch ignored by stream-owned `revisions` never triggers
      // a false reset.
      if (
        didSessionRewindOnReconcile(
          priorEntities,
          nextEntities.messages,
          nextEntities.surfaces,
          sessionId,
          !activeTranscriptData.next_cursor,
          activeTranscriptData.scope === 'active',
        )
      ) {
        resetA2uiSessionProcessors(sessionId, scope);
      }
    }
  }, [activeTranscriptData, mergeSnapshots, scope, sessionId]);
  useEffect(() => {
    if (activeTranscriptData && !transcript.isPlaceholderData) {
      writeReloadTranscript(scope, sessionId, activeTranscriptData);
    }
  }, [activeTranscriptData, scope, sessionId, transcript.isPlaceholderData]);
  useEffect(() => {
    if (hasArtifactScopeMismatchError) {
      if (sessionId) clearSessionArtifacts(sessionId);
      return;
    }
    if (!activeSessionArtifacts && !activeTranscriptData) return;
    // Live turns may announce older versions before a transcript refetch. Retain
    // every registered version, not just the head, so those links stay usable.
    const registryArtifacts = activeSessionArtifacts
      ? sessionArtifactVersionEntities(activeSessionArtifacts, sessionId)
      : [];
    const artifacts = recordById([
      ...(activeTranscriptData?.artifacts ?? []),
      ...registryArtifacts,
    ]);
    const isTruncatedListing = Boolean(activeSessionArtifacts?.truncated);
    const isPaginatedTranscriptOnly =
      !activeSessionArtifacts && Boolean(activeTranscriptData?.next_cursor);
    if (isTruncatedListing || isPaginatedTranscriptOnly) {
      // Truncated active listing (page cap or cursor cycle) or paginated transcript
      // tail before authoritative active sessionArtifacts arrives: extend without
      // pruning older retained artifacts.
      addSnapshots({ artifacts });
      return;
    }
    mergeSnapshots({ artifacts }, sessionId ? { sessionId } : undefined);
  }, [
    activeSessionArtifacts,
    activeTranscriptData,
    addSnapshots,
    clearSessionArtifacts,
    hasArtifactScopeMismatchError,
    mergeSnapshots,
    sessionId,
  ]);

  const sessionCandidate = streamSession;
  const session =
    sessionCandidate && (!workspaceId || sessionCandidate.workspace_id === workspaceId)
      ? sessionCandidate
      : undefined;
  const sessionLookupPending = useRequestedSessionLookup(
    sessionId,
    Boolean(streamSession),
    sessions,
  );
  const workspace =
    entities.workspaces[workspaceId] ?? workspaces.data?.find((item) => item.id === workspaceId);
  useEffect(() => {
    if (!rememberRoute) return;
    if (workspace?.id !== workspaceId) return;
    rememberValidatedWorkspaceRoute(settings.endpoint, workspaceId, session, scope);
  }, [rememberRoute, scope, session, settings.endpoint, workspace?.id, workspaceId]);

  const parentSession = session?.parent_session_id
    ? allSessions.data?.find((item) => item.id === session.parent_session_id)
    : undefined;
  const transcriptError = workspaceRouteState.conversationUnavailableMessage(transcript.error);
  const contextTargetSession = resolveContextSession(
    contextTargetId,
    session,
    allSessions.data ?? [],
  );
  const sessionContext = useSessionContext(
    contextTargetId,
    contextTargetSession?.agent_id ?? 'main',
    Boolean(session && contextTargetSession),
    surrounding,
  );
  const sessionObservability = useSessionObservability(sessionId, {
    ...surrounding,
    warmHistory: true,
  });
  const executionProvenance = useExecutionProvenance(sessionId, surrounding);
  const contextObservability = useSessionObservability(contextTargetId, surrounding);
  const { hideDotFiles } = useAppearancePreferences();
  const filesScope = connectionScope(settings);
  const resolvedFileWorkspaceId =
    typeof fileWorkspaceId === 'function' ? fileWorkspaceId(session) : fileWorkspaceId;
  const effectiveFileWorkspaceId = resolvedFileWorkspaceId ?? workspaceId;
  const workspaceFilesKey = useMemo(
    () =>
      queryKeys.key(
        'workspace-files',
        settings.endpoint,
        effectiveFileWorkspaceId,
        `include_hidden=${!hideDotFiles}`,
        'directory=',
        filesScope,
      ),
    [settings.endpoint, effectiveFileWorkspaceId, hideDotFiles, filesScope],
  );
  const workspaceFiles = useQuery({
    // The Files-view-only "Hide dot files and folders" toggle is part of the
    // cache identity: it changes what the SERVER sends (include_hidden), not a
    // client-side post-filter, so two different toggle states must never share
    // one cache entry. The 4th part spells out the exact param sent (not a bare
    // boolean) so this can never collide with another consumer's differently
    // parameterized variant (e.g. the `@`-picker's exclude_service_storage
    // mode) that happened to reduce to the same boolean. The base
    // ['workspace-files', endpoint, workspaceId] prefix stays intact so the
    // live-stream invalidation map's broader invalidateQueries call still
    // matches every variant (react-query prefix matching).
    queryKey: workspaceFilesKey,
    queryFn: ({ signal }) =>
      loadSessionResource(surrounding, signal, () =>
        repository.workspaceFiles(effectiveFileWorkspaceId, signal, {
          includeHidden: !hideDotFiles,
          directory: '',
        }),
      ),
    enabled: Boolean(effectiveFileWorkspaceId) && surrounding.enabled,
    // No live-event trigger for this view (owner decision, after a server-side
    // watcher produced an event storm): poll instead, but ONLY while the Files
    // view is actually the mounted tab -- GET /v1/workspaces/{wid}/files is a
    // bounded (capped-walk) read, off the server's event loop, so a 5s
    // cadence stays cheap; there is no reason to pay it for every open
    // session regardless of which tab is showing. `refetchIntervalInBackground:
    // false` (also react-query's own default) pauses the interval while the
    // document is hidden -- a backgrounded/minimized tab doesn't poll either.
    refetchInterval: filesViewActive ? 5_000 : false,
    refetchIntervalInBackground: false,
    // Each 5 s poll flips the fetch flag; only the Files view reads it.
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
  });
  const workspaceResources = useQuery({
    queryKey: queryKeys.workspaceResources(settings.endpoint, scope, workspaceId),
    queryFn: ({ signal }) =>
      loadSessionResource(surrounding, signal, () => repository.resources(workspaceId, signal)),
    enabled: Boolean(workspaceId) && surrounding.enabled,
    refetchInterval: (query) =>
      (query.state.data ?? []).some((resource) =>
        ['submitted', 'processing'].includes(resource.processing?.state ?? ''),
      )
        ? livePollInterval(ACTIVE_SESSION_POLL_MS, streamHealthy)
        : false,
  });
  const installedAgents = useInstalledAgents(Boolean(workspaceId) && surrounding.enabled === true);
  const tasks = useMemo(
    () => Object.values(entities.tasks).filter((task) => task.session_id === sessionId),
    [entities.tasks, sessionId],
  );
  const tools = useMemo(
    () => Object.values(entities.tools).filter((tool) => tool.session_id === sessionId),
    [entities.tools, sessionId],
  );
  const transcriptArtifacts = useMemo(
    () => Object.values(entities.artifacts).filter((artifact) => artifact.session_id === sessionId),
    [entities.artifacts, sessionId],
  );
  const artifacts = useMemo(
    () =>
      hasArtifactScopeMismatchError
        ? []
        : sessionArtifactEntities(activeSessionArtifacts, transcriptArtifacts, sessionId),
    [activeSessionArtifacts, hasArtifactScopeMismatchError, sessionId, transcriptArtifacts],
  );
  const artifactEvidence = useMemo(() => {
    if (hasArtifactScopeMismatchError) return [];
    const retained = activeSessionArtifacts
      ? sessionArtifactVersionEntities(activeSessionArtifacts, sessionId)
      : [];
    return [
      ...new Map(
        [...transcriptArtifacts, ...retained].map((artifact) => [artifact.id, artifact]),
      ).values(),
    ];
  }, [activeSessionArtifacts, hasArtifactScopeMismatchError, sessionId, transcriptArtifacts]);
  const liveSubagents = useMemo(
    () => Object.values(entities.subagents).filter((subagent) => subagent.session_id === sessionId),
    [entities.subagents, sessionId],
  );
  const processes = useMemo(
    () => [
      ...new Map(
        (sessionObservability.processes.data?.pages.flatMap((page) => page.items) ?? []).map(
          (process) => [process.handle ?? process.handle_id ?? process.id, process],
        ),
      ).values(),
    ],
    [sessionObservability.processes.data],
  );
  const sessionSubagents = useMemo(
    () => mergeSessionSubagents(liveSubagents, processes),
    [liveSubagents, processes],
  );
  const subagents = useMemo(
    () => withSubagentOrigins(sessionSubagents, allSessions.data ?? []),
    [allSessions.data, sessionSubagents],
  );
  const workPages = sessionObservability.workPages;
  const interactionSessionIds = useMemo(
    () =>
      computeInteractionSessionIds(
        sessionId,
        Object.values(entities.subagents),
        allSessions.data ?? [],
      ),
    [allSessions.data, entities.subagents, sessionId],
  );
  // The family root's requests, narrowed to this conversation's own and its subagents'.
  // Attention (other conversations' waits) and surface registration keep the family set.
  const conversationInteractions = useMemo(
    () =>
      workspaceRouteState.conversationInteractions(interactions, {
        sessionId,
        ownSessionIds: interactionSessionIds,
        listedSessionIds: new Set(hierarchySessions.map((item) => item.id)),
        rootSessionId: attendedSessionId,
      }),
    [attendedSessionId, hierarchySessions, interactionSessionIds, interactions, sessionId],
  );
  // Owns the A2UI catalog registry + client-metadata advertisement for every
  // session a mounted surface can reference: the open session itself, any
  // session whose pending interaction owns an A2UI surface (`a2uiOwnerIds`),
  // and every session in this session's own subagent/child closure
  // (`interactionSessionIds` — e.g. a subagent canvas rendering a child
  // session's surface inline). Never only the "open" session id (S1 item A2:
  // a surface keyed by another session id must not hang on "Resolving the
  // interactive catalog…" forever). A surface mounting/unmounting must never
  // clear any of these (docs/design/a2ui-compat-campaign-2026-09.md S6
  // adversarial review, BLOCKING). Surfaces only ever consume the registry
  // (a2ui-surface.tsx). Both id-derivation steps are extracted, pure
  // functions (`hooks/a2ui-session-ids.ts`) so they are directly
  // unit-testable without rendering this whole hook.
  const a2uiReferencedSessionIds = useMemo(
    () => computeA2uiReferencedSessionIds(sessionId, a2uiOwnerIds, interactionSessionIds),
    [sessionId, a2uiOwnerIds, interactionSessionIds],
  );
  useA2uiSessionRegistry(a2uiReferencedSessionIds, {
    ...surrounding,
    immediateIds: [sessionId, ...a2uiOwnerIds],
    negotiateIds: sessionId ? [sessionId] : [],
  });
  // Every pending approval is rendered. A blocked descendant this view has not
  // discovered yet is labelled by the interaction surface, never hidden.
  const visibleApprovals = approvals.data ?? [];
  const runs = useMemo(
    () => Object.values(entities.runs).filter((run) => run.session_id === sessionId),
    [entities.runs, sessionId],
  );
  const context = sessionContext.state.data ?? entities.context[contextTargetId];
  const {
    activeEffort,
    activeModel,
    activeProvider,
    configuredEffort,
    modelCatalogStatus,
    modelOptions,
    providerCatalog,
  } = useActiveModelOptions({
    capabilities,
    messages: transcript.data?.messages,
    modelConfiguration,
    session,
  });
  const agentLabel = sessionAgentLabel(session, installedAgents.data);
  const contextTargetOptions = buildContextTargets(sessionId, agentLabel, subagents);

  return {
    agentLabel,
    activeEffort,
    configuredEffort,
    activeModel,
    activeProvider,
    attentionInteractions,
    installedAgents,
    allSessions,
    approvals,
    artifacts,
    artifactEvidence,
    capabilities,
    context,
    contextObservability,
    contextTargetOptions,
    entities,
    executionProvenance,
    familyObservability: { sessions: hierarchySessions },
    interactionSessionIds,
    interactions: conversationInteractions,
    // Reads that actually failed to list responses. A failed background-root
    // request joins this warning because its attention lane is unknown. A
    // typed damaged-record notice stays with its own root: opening a clean
    // session should not show another session's persistent record warning.
    interactionsError:
      normalizedInteractions.error ??
      approvals.error ??
      questions.error ??
      attentionInteractionsError ??
      (normalizedInteractions.data?.degradations ?? []).map((degradation) => {
        // A store refusing writes holds running work; the service's sentence says what
        // to do (store full, disk low), and the notice is titled for it by its name.
        if (degradation.reason === STORE_REFUSED) {
          const error = new Error(degradation.detail);
          error.name = STORE_REFUSED;
          return error;
        }
        return new Error(
          degradation.reason.startsWith('clio_core_')
            ? 'A saved session has a damaged data record. Its interactive responses are unavailable.'
            : degradation.detail,
        );
      })[0] ??
      undefined,
    // `capabilities` failing is a degradation, not a failed response read: the
    // legacy ledgers above still run and still answer, so every pending
    // response was listed. It is reported on its own channel so the composer
    // can say the route is degraded without claiming responses are missing —
    // and so it never reaches only the full-page unavailable state, which is
    // skipped once a session is on screen.
    interactionCapabilityError: capabilities.error ?? undefined,
    interactionRootSessionId: attendedSessionId,
    // True when the attended session's true root could not be confirmed from
    // locally known sessions (an unknown ancestor, or a hierarchy cycle) —
    // `interactionRootSessionId` is then a best-effort id, not a proven root.
    interactionRootUnresolved: !attendedSessionRoot.resolved,
    interactionSurfaces,
    refetchInteractionSurfaces,
    supportsUnifiedInteractions,
    modelConfiguration,
    modelCatalogStatus,
    modelOptions,
    providerCatalog,
    parentSession,
    processes,
    workPages,
    questions,
    runs,
    session,
    sessionArtifacts,
    sessionContext,
    sessionObservability,
    sessionLookupPending,
    sessions,
    streamError,
    subagents,
    tasks,
    tools,
    transcript,
    transcriptKey,
    transcriptError,
    visibleApprovals,
    workspaceFiles,
    workspaceFilesKey,
    workspaceResources,
    workspaces,
  };
}

/** The service answered that this conversation does not exist. */
function sessionMissing(error: unknown): boolean {
  return error instanceof TransportError && error.status === 404;
}
