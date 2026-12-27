import type { ClioRepository, Session } from '@clio/core/v3';
import { SearchIcon } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { AgentAnswerTextSelection, SelectionAction } from '@/lib/selection-actions';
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

interface ActiveSide {
  session: Session;
  repository: ClioRepository;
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
  const repository = useRepository();
  // Keyed by session and connection: switching either reads as "no aside" without an effect.
  const [held, setHeld] = useState<HeldAside>({
    sessionId,
    repository,
    opening: false,
  });
  const current =
    held.sessionId === sessionId && held.repository === repository ? held : undefined;
  const sideRef = useRef<ActiveSide | undefined>(undefined);
  const unretiredSideRef = useRef<ActiveSide | undefined>(undefined);
  const operationIdRef = useRef(0);
  const openControllerRef = useRef<AbortController | null>(null);
  const routeRef = useRef(route);
  useLayoutEffect(() => {
    routeRef.current = route;
  }, [route]);

  const discardActive = useCallback((active: ActiveSide | undefined) => {
    if (!active) return;
    void active.repository.deleteSession(active.session.id).catch((error: unknown) => {
      toast.error(t`The side conversation was not closed`, {
        description: error instanceof Error ? error.message : t`The service rejected it.`,
      });
    });
  }, []);

  const disposeAbandoned = useCallback(
    (session: Session, originatingRepository: ClioRepository) => {
      if (sideRef.current?.session.id === session.id) return;
      void originatingRepository.deleteSession(session.id).catch(() => {
        // Abandoned creations may already be retired by a replacement open or belong
        // to a closed/switched connection; never surface late errors across selections.
      });
    },
    [],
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
      openControllerRef.current?.abort();
      const controller = new AbortController();
      openControllerRef.current = controller;

      const originatingRepository = repository;
      const previousSide = sideRef.current;
      sideRef.current = undefined;
      if (previousSide) {
        unretiredSideRef.current = previousSide;
      }
      setHeld({
        sessionId,
        repository: originatingRepository,
        selection: target,
        opening: true,
      });

      let created: Session | undefined;
      try {
        created = await originatingRepository.openSideSession(
          sessionId,
          { text: target.text, message_id: target.messageId },
          controller.signal,
        );
        if (operationIdRef.current !== token) {
          disposeAbandoned(created, originatingRepository);
          return;
        }
        // The service retired any earlier aside of this parent when it opened this one.
        unretiredSideRef.current = undefined;
        sideRef.current = { session: created, repository: originatingRepository };
        setHeld({
          sessionId,
          repository: originatingRepository,
          side: created,
          selection: target,
          opening: false,
        });
        await submit(
          originatingRepository,
          created,
          firstAsideQuestion(target.text),
          controller.signal,
        );
      } catch (error) {
        if (operationIdRef.current !== token) return;
        if (!created && unretiredSideRef.current) {
          const unretired = unretiredSideRef.current;
          unretiredSideRef.current = undefined;
          disposeAbandoned(unretired.session, unretired.repository);
        }
        setHeld((prev) =>
          prev.sessionId === sessionId &&
          prev.repository === originatingRepository &&
          prev.selection === target
            ? { ...prev, opening: false }
            : prev,
        );
        toast.error(t`More details is unavailable`, {
          description: error instanceof Error ? error.message : t`The service rejected it.`,
        });
      } finally {
        if (openControllerRef.current === controller) {
          openControllerRef.current = null;
        }
      }
    },
    [disposeAbandoned, repository, sessionId, submit],
  );

  const close = useCallback(() => {
    operationIdRef.current += 1;
    openControllerRef.current?.abort();
    openControllerRef.current = null;
    const active = sideRef.current;
    const unretired = unretiredSideRef.current;
    sideRef.current = undefined;
    unretiredSideRef.current = undefined;
    setHeld({ sessionId, repository, opening: false });
    discardActive(active);
    if (unretired && unretired.session.id !== active?.session.id) {
      disposeAbandoned(unretired.session, unretired.repository);
    }
  }, [discardActive, disposeAbandoned, repository, sessionId]);

  // Leaving the session, switching connections, or unmounting closes any aside and
  // invalidates in-flight opens so late creations are disposed on their originating service.
  useEffect(
    () => () => {
      operationIdRef.current += 1;
      openControllerRef.current?.abort();
      openControllerRef.current = null;
      const active = sideRef.current;
      const unretired = unretiredSideRef.current;
      sideRef.current = undefined;
      unretiredSideRef.current = undefined;
      discardActive(active);
      if (unretired && unretired.session.id !== active?.session.id) {
        disposeAbandoned(unretired.session, unretired.repository);
      }
    },
    [discardActive, disposeAbandoned, repository, sessionId],
  );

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
