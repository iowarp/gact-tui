import { t } from '@lingui/core/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TransportError,
  type CodeSessionRecord,
  type PendingInteraction,
  type PendingInteractionResponse,
} from '@clio/core/v3';
import {
  appendCodeError,
  appendUserPrompt,
  applyCodeEvents,
  createCodeConversation,
  hydrateCodeConversation,
  projectCodeConversation,
  type CodeAttachment,
  type CodeConversationState,
  type CodeEventFrame,
} from '@/components/clio/code/code-conversation-adapter';
import { record } from '@/components/clio/code/code-engine';
import {
  clearLiveStreamingText,
  setLiveStreamingText,
} from '@/components/clio/streaming-text-model';
import type { CodeRewindMode } from '@/components/clio/message-history-actions';
import {
  cancelCodeSession,
  codePath,
  codeReq,
  getCodeLiveTurn,
  runCodeTurn,
  steerCodeSession,
} from '@/lib/code-api';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { queryKeys } from '@/lib/query-keys';
import { useRepository } from '@/hooks/use-repository';

const EMPTY_VIEW = projectCodeConversation(createCodeConversation(''));
const EMPTY_INTERACTIONS: readonly PendingInteraction[] = [];
const HIDDEN_FLUSH_MS = 50;
const MAX_CACHED_THREADS = 6;
const threadCache = new Map<string, CodeConversationState>();
const orEmpty = (rows: readonly PendingInteraction[]) => (rows.length ? rows : EMPTY_INTERACTIONS);
const STRUCTURAL_KEYS = [
  'tools', 'subagents', 'compactions', 'checkpoints', 'hooks',
  'isRunning', 'activeAssistantId', 'engineCommands', 'context',
] as const;

function leafTextDelta(prev: CodeConversationState, next: CodeConversationState) {
  if (prev.messages.length !== next.messages.length) return null;
  for (const k of STRUCTURAL_KEYS) if (prev[k] !== next[k]) return null;
  const pm = prev.messages.at(-1), nm = next.messages.at(-1);
  if (!pm || !nm || pm.id !== nm.id || pm.id !== next.activeAssistantId || pm.blocks.length !== nm.blocks.length) return null;
  const pb = pm.blocks.at(-1), nb = nm.blocks.at(-1);
  return pb?.type === 'text' && pb.streaming && nb?.type === 'text' && nb.streaming && pb.id === nb.id
    ? { key: `${nm.id}:${nb.id}`, text: nb.text }
    : null;
}

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));
const INTERACTION_EVENTS = new Set([
  'question.upserted',
  'approval.upserted',
  'approval.resolved',
  'code.permission.cancelled',
]);
const REWIND_EVENTS = new Set(['code.thread.rewound', 'session.rewind', 'session.undo']);

/** Hydrate a Code thread, stream its events, and project them for `ClioConversation`. */
export function useCodeSessionStream(sessionId: string | null, runningAtOpen = false) {
  const { settings, transport: tr } = useCodeTransport();
  const qc = useQueryClient();
  const repo = useRepository();
  const cacheKey = sessionId ? `${settings.endpoint}:${sessionId}` : null;
  const cached = cacheKey ? threadCache.get(cacheKey) : undefined;
  const [threadId, setThreadId] = useState<string | null>(() => (cached ? sessionId : null));
  const [state, setState] = useState<CodeConversationState>(() => cached ?? createCodeConversation(''));
  const stateRef = useRef(state);
  const liveKeyRef = useRef<string | null>(null);
  const clearLive = useCallback(() => {
    if (!liveKeyRef.current) return;
    clearLiveStreamingText(liveKeyRef.current);
    liveKeyRef.current = null;
  }, []);
  const commitState = useCallback(
    (updater: (cur: CodeConversationState) => CodeConversationState) => {
      clearLive();
      const next = updater(stateRef.current);
      stateRef.current = next;
      setState(next);
    },
    [clearLive],
  );
  if (sessionId && threadId !== sessionId && cached) {
    setThreadId(sessionId);
    setState(cached);
  }
  const [loadFailure, setLoadFailure] = useState<{ sessionId: string; error: Error } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const iKey = useMemo(
    () => queryKeys.pendingInteractions(settings.endpoint, sessionId ?? ''),
    [sessionId, settings.endpoint],
  );
  const iQuery = useQuery({
    enabled: Boolean(sessionId),
    queryKey: iKey,
    queryFn: ({ signal }) =>
      repo.pendingInteractionProjection?.(sessionId!, true, signal) ?? { interactions: [] },
  });

  useEffect(() => {
    if (!sessionId) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const ep = settings.endpoint;
    const git = queryKeys.codeGit(ep, sessionId);
    const sessions = queryKeys.codeSessions(ep);
    const queue = queryKeys.queuedMessages(ep, sessionId);
    let pending: CodeEventFrame[] = [];
    const invalidations = new Set<readonly unknown[]>();
    let cancelFlush: (() => void) | null = null;
    const clearScheduled = () => {
      cancelFlush?.();
      cancelFlush = null;
    };
    const inv = (...keys: (readonly unknown[])[]) => keys.forEach((k) => invalidations.add(k));
    const flush = () => {
      clearScheduled();
      if (signal.aborted) {
        pending = [];
        invalidations.clear();
        return;
      }
      if (pending.length) {
        const batch = pending;
        pending = [];
        const prev = stateRef.current;
        const next = applyCodeEvents(prev, batch);
        if (next !== prev) {
          stateRef.current = next;
          const delta = !invalidations.size ? leafTextDelta(prev, next) : null;
          if (delta) {
            if (liveKeyRef.current && liveKeyRef.current !== delta.key) clearLiveStreamingText(liveKeyRef.current);
            liveKeyRef.current = delta.key;
            setLiveStreamingText(delta.key, delta.text);
          } else {
            clearLive();
            setState(next);
          }
        }
      }
      for (const queryKey of invalidations) void qc.invalidateQueries({ queryKey });
      invalidations.clear();
    };
    const schedule = () => {
      if (cancelFlush) return;
      if (document.visibilityState === 'hidden') {
        const id = setTimeout(flush, HIDDEN_FLUSH_MS);
        cancelFlush = () => clearTimeout(id);
      } else {
        const id = requestAnimationFrame(flush);
        cancelFlush = () => cancelAnimationFrame(id);
      }
    };
    const onVisibility = () => {
      if (cancelFlush) { clearScheduled(); schedule(); }
    };
    document.addEventListener('visibilitychange', onVisibility);

    let hydrated = false;
    (async () => {
      const [transcript, live] = await Promise.all([
        repo.transcript(sessionId, signal),
        getCodeLiveTurn(tr, sessionId, signal),
      ]);
      if (signal.aborted) return;
      hydrated = true;
      setThreadId(sessionId);
      commitState(() => hydrateCodeConversation(sessionId, transcript.messages, live));
      const cursor =
        live.turnId && transcript.messages.some((m) => m.id === live.turnId)
          ? live.cursor
          : transcript.cursor;
      const scope = { connection_id: ep, session_id: sessionId };
      for await (const frame of tr.stream(scope, cursor, signal)) {
        if (signal.aborted) break;
        const env = (frame.data ?? {}) as Record<string, unknown>;
        const type = String(env.type ?? frame.eventName);
        const payload = (env.payload ?? {}) as Record<string, unknown>;
        if (REWIND_EVENTS.has(type)) {
          clearScheduled();
          pending = [];
          invalidations.clear();
          if (cacheKey) threadCache.delete(cacheKey);
          setAttempt((n) => n + 1);
          void qc.invalidateQueries({ queryKey: git });
          void qc.invalidateQueries({ queryKey: sessions });
          break;
        }
        if (INTERACTION_EVENTS.has(type) || type.startsWith('user_question.') || type.startsWith('permission.'))
          inv(iKey);
        else if (type.startsWith('queued_message.')) inv(queue);
        else if (
          type === 'code.worker.started' ||
          type === 'code.interactive.opened' ||
          type === 'code.interactive.closed'
        )
          inv(sessions);
        else if (type === 'code.turn.completed' || type === 'code.turn.cancelled')
          inv(git, sessions, queue, iKey);
        if (type === 'code.tool.update' && payload.status === 'completed') {
          const action = record(record(payload.tool).presentation).action;
          if (payload.kind === 'edit' || action === 'Edit' || action === 'Write') inv(git);
        }
        pending.push({ type, payload, at: String(env.occurred_at ?? frame.receivedAt) });
        schedule();
      }
      flush();
    })().catch((e: unknown) => {
      if (signal.aborted) return;
      flush();
      if (hydrated) commitState((c) => appendCodeError(c, asError(e).message, new Date().toISOString()));
      else setLoadFailure({ sessionId, error: asError(e) });
    });
    return () => {
      ctrl.abort();
      clearScheduled();
      clearLive();
      if (cacheKey && hydrated) threadCache.set(cacheKey, stateRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [attempt, cacheKey, clearLive, commitState, iKey, qc, repo, sessionId, settings.endpoint, tr]);

  const current = threadId === sessionId;
  useEffect(() => {
    stateRef.current = state;
    if (!cacheKey || !current) return;
    threadCache.delete(cacheKey);
    threadCache.set(cacheKey, state);
    if (threadCache.size > MAX_CACHED_THREADS) threadCache.delete(threadCache.keys().next().value as string);
  }, [cacheKey, current, state]);
  const isRunning = current && (state.isRunning ?? runningAtOpen);
  useEffect(() => {
    if (!sessionId || !current) return;
    const status = isRunning ? 'running' : 'idle';
    qc.setQueryData<CodeSessionRecord[]>(queryKeys.codeSessions(settings.endpoint), (rows) =>
      rows?.some((r) => r.id === sessionId && (r.status === 'running') !== isRunning)
        ? rows.map((r) => (r.id === sessionId ? { ...r, status } : r))
        : rows,
    );
  }, [current, isRunning, qc, sessionId, settings.endpoint]);

  const owned = useMemo(
    () =>
      orEmpty(
        (iQuery.data?.interactions ?? []).filter(
          (r) => r.owner_session_id === sessionId && (r.kind === 'permission' || r.kind === 'question'),
        ),
      ),
    [iQuery.data?.interactions, sessionId],
  );
  const view = useMemo(() => (current ? projectCodeConversation(state, owned) : EMPTY_VIEW), [current, owned, state]);
  const pendingInteractions = useMemo(
    () => orEmpty(view.interactions.filter((r) => r.status === 'pending')),
    [view.interactions],
  );
  const retryLoad = useCallback(() => {
    if (cacheKey) threadCache.delete(cacheKey);
    setLoadFailure(null);
    setAttempt((n) => n + 1);
  }, [cacheKey]);
  const restore = useCallback(
    async (turn: string, mode: CodeRewindMode) => {
      if (!sessionId) throw new Error(t`No Code thread is open.`);
      if (cacheKey) threadCache.delete(cacheKey);
      await codeReq(tr, 'POST', codePath(sessionId, '/rewind'), { body: { turn_id: turn, mode }, decode: () => undefined });
    },
    [cacheKey, sessionId, tr],
  );
  const sendPrompt = useCallback(
    async (prompt: string, attachments: readonly CodeAttachment[] = []) => {
      if (!sessionId || (!prompt.trim() && !attachments.length)) return;
      let optimisticId: string | undefined;
      commitState((c) => {
        const next = appendUserPrompt(c, prompt, attachments, new Date().toISOString());
        optimisticId = next.messages.at(-1)?.id;
        return next;
      });
      try {
        const images = attachments.map(({ resource_id }) => ({ resource_id }));
        await runCodeTurn(tr, sessionId, { prompt, wait: false, ...(images.length && { images }) });
      } catch (err) {
        if (err instanceof TransportError && err.code === 'code_interactive_open') {
          commitState((c) => ({
            ...c,
            messages: optimisticId ? c.messages.filter((m) => m.id !== optimisticId) : c.messages,
            isRunning: false,
          }));
          void qc.invalidateQueries({ queryKey: queryKeys.codeSessions(settings.endpoint) });
          throw err;
        }
        commitState((c) => ({ ...appendCodeError(c, asError(err).message, new Date().toISOString()), isRunning: false }));
      }
    },
    [commitState, qc, sessionId, settings.endpoint, tr],
  );
  const sendSteer = useCallback(
    async (text: string) =>
      sessionId ? steerCodeSession(tr, sessionId, text) : { accepted: false, delivery: 'none', detail: 'no session' },
    [sessionId, tr],
  );
  const cancelTurn = useCallback(async () => { if (sessionId) await cancelCodeSession(tr, sessionId); }, [sessionId, tr]);
  const respondInteraction = useCallback(
    async (interaction: PendingInteraction, response: PendingInteractionResponse) => {
      if (!sessionId) return;
      await repo.respondInteraction(sessionId, interaction.id, response);
      await qc.invalidateQueries({ queryKey: iKey });
    },
    [iKey, qc, repo, sessionId],
  );

  return {
    ...view,
    ready: current,
    loadError: !current && loadFailure?.sessionId === sessionId ? loadFailure.error : null,
    pendingInteractions,
    interactionsError: iQuery.error ?? undefined,
    isRunning,
    engineCommands: current ? state.engineCommands : undefined,
    context: current ? state.context : undefined,
    retryLoad,
    restore,
    sendPrompt,
    sendSteer,
    cancelTurn,
    respondInteraction,
  };
}

export type UseCodeSessionStreamResult = ReturnType<typeof useCodeSessionStream>;
