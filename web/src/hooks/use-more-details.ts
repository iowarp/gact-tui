import { TransportError, type ClioRepository, type Session } from '@clio/core/v3';
import { SearchIcon } from 'lucide-react';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { connectionIdentityKey } from '@/lib/connection-scope';
import { deleteFailure } from '@/lib/resource-delete';
import type { AgentAnswerTextSelection, SelectionAction } from '@/lib/selection-actions';
import { useConnectionSettings } from '@/providers/connection-provider';
import { RepositoryOverride } from '@/providers/repository-override-context';
import { useRepository } from './use-repository';
import { useSelectionAction } from './use-selection-action';
import { t } from '@lingui/core/macro';

/** The model route an aside question runs on: the parent session's own. */
export interface AsideModelRoute {
  provider_id: string;
  model_id: string;
}

/** The first question an aside asks about the passage it was opened on. */
export function firstAsideQuestion(text: string): string {
  const quoted = text
    .split(/\r?\n/u)
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n');
  // i18n-ignore: the question sent to the agent, kept in English
  return `${quoted}\n\nExplain this part of your answer in more detail.`;
}

function newIdentity(): { client_message_id: string; idempotency_key: string } {
  const id = crypto.randomUUID();
  return { client_message_id: `aside-${id}`, idempotency_key: `aside-${id}` };
}

export interface MoreDetailsState {
  /** The open aside, once the service has created it. */
  side?: Session;
  /** The passage it was opened on. */
  selection?: AgentAnswerTextSelection;
  opening: boolean;
  /** Ask the aside a follow-up question; returns false if the target aside is no longer active. */
  ask: (text: string, expectedSideId?: string) => Promise<boolean>;
  close: () => void;
}

interface HeldAside {
  sessionId: string;
  repository: ClioRepository;
  side?: Session;
  selection?: AgentAnswerTextSelection;
  opening: boolean;
}

interface TrackedSide {
  session: Session;
  parentSessionId: string;
  repository: ClioRepository;
}

interface PendingOpen {
  token: number;
  parentSessionId: string;
  repository: ClioRepository;
}

interface ActiveScope {
  epoch: number;
  sessionId: string;
  repository: ClioRepository;
}

// Serialize side-session create POSTs per stable (connection identity, parentSessionId)
// so an earlier in-flight create — including across remounts that allocate a fresh
// ClioRepository instance — cannot arrive after a newer selection and retire it.
const parentCreateQueues = new Map<string, Promise<void>>();
const overrideQueueIds = new WeakMap<ClioRepository, number>();
let nextOverrideQueueId = 0;

function overrideQueueId(repository: ClioRepository): number {
  let id = overrideQueueIds.get(repository);
  if (id === undefined) {
    id = ++nextOverrideQueueId;
    overrideQueueIds.set(repository, id);
  }
  return id;
}

function enqueueParentCreate(queueKey: string, run: () => Promise<void>): Promise<void> {
  const previous = parentCreateQueues.get(queueKey) ?? Promise.resolve();
  const next = previous.then(run, run);
  const tail = next.then(
    () => undefined,
    () => undefined,
  );
  parentCreateQueues.set(queueKey, tail);
  void tail.finally(() => {
    if (parentCreateQueues.get(queueKey) === tail) {
      parentCreateQueues.delete(queueKey);
    }
  });
  return next;
}

function isSideSessionAlreadyGone(error: unknown): boolean {
  const transportError =
    error instanceof TransportError
      ? error
      : error instanceof Error && error.cause instanceof TransportError
        ? error.cause
        : undefined;
  if (!transportError) return false;
  return (
    transportError.status === 404 ||
    transportError.status === 410 ||
    transportError.code === 'not_found' ||
    transportError.code === 'session_not_found'
  );
}

function closeFailureDescription(error: unknown): string {
  if (error instanceof Error) {
    const described = deleteFailure(error).trim();
    if (described) return described;
  }
  return t`The service rejected it.`;
}

/**
 * Owns the "More details" aside for one session and registers its selection
 * action.
 *
 * Selecting text in an answer and choosing More details opens a read-only side
 * conversation on the service (it carries this session's context, may only run
 * tools that declare no side effects, and never writes here) and asks it about
 * the passage. Its answers stay in the aside; the only way into this session's
 * transcript is the person adding one to the chat. Closing the panel, opening a
 * new aside, or leaving the session deletes the aside.
 */
export function useMoreDetails(
  sessionId: string,
  route: AsideModelRoute | undefined,
): MoreDetailsState {
  const override = useContext(RepositoryOverride);
  const { settings } = useConnectionSettings();
  const repository = useRepository();
  const createQueueKey = override
    ? JSON.stringify(['override', overrideQueueId(override), sessionId])
    : JSON.stringify(['connection', connectionIdentityKey(settings), sessionId]);
  // Keyed by session and connection: switching either reads as "no aside" without an effect.
  const [held, setHeld] = useState<HeldAside>({
    sessionId,
    repository,
    opening: false,
  });
  const current =
    held.sessionId === sessionId && held.repository === repository ? held : undefined;
  const sideRef = useRef<TrackedSide | undefined>(undefined);
  const unretiredSideRef = useRef<TrackedSide | undefined>(undefined);
  const pendingOpenRef = useRef<PendingOpen | null>(null);
  const operationIdRef = useRef(0);
  const submitControllerRef = useRef<AbortController | null>(null);
  const scopeEpochRef = useRef(0);
  const activeScopeRef = useRef<ActiveScope | null>({
    epoch: 0,
    sessionId,
    repository,
  });
  const routeRef = useRef(route);
  useLayoutEffect(() => {
    routeRef.current = route;
  }, [route]);

  const deleteSideSession = useCallback((target: TrackedSide, originScopeEpoch: number) => {
    if (sideRef.current?.session.id === target.session.id) return;
    void target.repository.deleteSession(target.session.id).catch((error: unknown) => {
      if (isSideSessionAlreadyGone(error)) return;
      const scope = activeScopeRef.current;
      const inCurrentScope =
        scope !== null &&
        scope.epoch === originScopeEpoch &&
        scope.repository === target.repository &&
        scope.sessionId === target.parentSessionId &&
        !sideRef.current &&
        !pendingOpenRef.current;
      if (inCurrentScope) {
        toast.error(t`The side conversation was not closed`, {
          id: `more-details-close:${target.session.id}`,
          description: closeFailureDescription(error),
        });
        return;
      }
      console.warn('More details side conversation cleanup failed', {
        parentSessionId: target.parentSessionId,
        sideSessionId: target.session.id,
        error,
      });
    });
  }, []);

  const teardownTrackedSides = useCallback(
    (originScopeEpoch: number) => {
      operationIdRef.current += 1;
      pendingOpenRef.current = null;
      submitControllerRef.current?.abort();
      submitControllerRef.current = null;
      const active = sideRef.current;
      const unretired = unretiredSideRef.current;
      sideRef.current = undefined;
      unretiredSideRef.current = undefined;
      if (active) deleteSideSession(active, originScopeEpoch);
      if (unretired && unretired.session.id !== active?.session.id) {
        deleteSideSession(unretired, originScopeEpoch);
      }
    },
    [deleteSideSession],
  );

  const submit = useCallback(
    async (
      originatingRepository: ClioRepository,
      session: Session,
      text: string,
      signal?: AbortSignal,
    ) => {
      const model = routeRef.current;
      if (!model) throw new Error('Choose an available provider and model.');
      await originatingRepository.submitMessage(
        session.id,
        {
          ...newIdentity(),
          behavior: { execution_mode: 'execute', confirmation_policy: 'ask' },
          delivery: 'start',
          model,
          parts: [{ type: 'text', text }],
        },
        signal,
      );
    },
    [],
  );

  const open = useCallback(
    async (target: AgentAnswerTextSelection) => {
      const token = ++operationIdRef.current;
      submitControllerRef.current?.abort();
      submitControllerRef.current = null;

      const originatingRepository = repository;
      const originatingSessionId = sessionId;
      const originScopeEpoch = activeScopeRef.current?.epoch ?? scopeEpochRef.current;
      const previousSide = sideRef.current;
      sideRef.current = undefined;
      if (previousSide) {
        unretiredSideRef.current = previousSide;
      }
      pendingOpenRef.current = {
        token,
        parentSessionId: originatingSessionId,
        repository: originatingRepository,
      };
      setHeld({
        sessionId: originatingSessionId,
        repository: originatingRepository,
        selection: target,
        opening: true,
      });

      let created: Session | undefined;
      try {
        await enqueueParentCreate(createQueueKey, async () => {
          if (operationIdRef.current !== token) return;
          // Do not abort a dispatched create POST: the service does not roll back on
          // HTTP loss, so we must observe the returned ID to dispose obsolete creates.
          const nextSide = await originatingRepository.openSideSession(originatingSessionId, {
            text: target.text,
            message_id: target.messageId,
          });
          // The service retired any earlier aside of this parent when it opened nextSide.
          if (
            unretiredSideRef.current?.parentSessionId === originatingSessionId &&
            unretiredSideRef.current.repository === originatingRepository
          ) {
            unretiredSideRef.current = undefined;
          }
          const tracked: TrackedSide = {
            session: nextSide,
            parentSessionId: originatingSessionId,
            repository: originatingRepository,
          };
          if (operationIdRef.current !== token) {
            const pending = pendingOpenRef.current;
            if (
              pending &&
              pending.parentSessionId === originatingSessionId &&
              pending.repository === originatingRepository
            ) {
              unretiredSideRef.current = tracked;
            } else {
              deleteSideSession(tracked, originScopeEpoch);
            }
            return;
          }
          created = nextSide;
          if (pendingOpenRef.current?.token === token) {
            pendingOpenRef.current = null;
          }
          sideRef.current = tracked;
          setHeld({
            sessionId: originatingSessionId,
            repository: originatingRepository,
            side: nextSide,
            selection: target,
            opening: false,
          });
        });
        if (!created || operationIdRef.current !== token) return;
        const submitController = new AbortController();
        submitControllerRef.current = submitController;
        try {
          await submit(
            originatingRepository,
            created,
            firstAsideQuestion(target.text),
            submitController.signal,
          );
        } finally {
          if (submitControllerRef.current === submitController) {
            submitControllerRef.current = null;
          }
        }
      } catch (error) {
        if (operationIdRef.current !== token) return;
        if (pendingOpenRef.current?.token === token) {
          pendingOpenRef.current = null;
        }
        if (!created && unretiredSideRef.current) {
          const unretired = unretiredSideRef.current;
          unretiredSideRef.current = undefined;
          deleteSideSession(unretired, originScopeEpoch);
        }
        setHeld((prev) =>
          prev.sessionId === originatingSessionId &&
          prev.repository === originatingRepository &&
          prev.selection === target
            ? { ...prev, opening: false }
            : prev,
        );
        toast.error(t`More details is unavailable`, {
          description: error instanceof Error ? error.message : t`The service rejected it.`,
        });
      }
    },
    [createQueueKey, deleteSideSession, repository, sessionId, submit],
  );

  const close = useCallback(() => {
    const originScopeEpoch = activeScopeRef.current?.epoch ?? scopeEpochRef.current;
    teardownTrackedSides(originScopeEpoch);
    setHeld({ sessionId, repository, opening: false });
  }, [repository, sessionId, teardownTrackedSides]);

  // Leaving the session, switching connections, or unmounting closes any aside and
  // invalidates in-flight opens so late creations are disposed on their originating service.
  useLayoutEffect(() => {
    const epoch = ++scopeEpochRef.current;
    activeScopeRef.current = { epoch, sessionId, repository };
    return () => {
      activeScopeRef.current = null;
      teardownTrackedSides(epoch);
    };
  }, [repository, sessionId, teardownTrackedSides]);

  const ask = useCallback(
    async (text: string, expectedSideId?: string) => {
      const active = sideRef.current;
      const trimmed = text.trim();
      if (!active || !trimmed) return false;
      if (expectedSideId && active.session.id !== expectedSideId) return false;
      await submit(active.repository, active.session, trimmed);
      return true;
    },
    [submit],
  );

  const action = useMemo<SelectionAction>(
    () => ({
      id: 'more-details',
      label: t`More details`,
      icon: SearchIcon,
      order: 20,
      kinds: ['agent-answer-text'],
      // An aside answers about this session; it cannot open another aside.
      isAvailable: (target) =>
        target.kind === 'agent-answer-text' && target.sessionId === sessionId,
      run: (target) => {
        if (target.kind === 'agent-answer-text') void open(target);
      },
    }),
    [open, sessionId],
  );
  useSelectionAction(action);

  return {
    side: current?.side,
    selection: current?.selection,
    opening: current?.opening ?? false,
    ask,
    close,
  };
}
