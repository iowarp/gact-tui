import type { MessageDelivery, RunState } from '@clio/core/v3';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { composerDelivery } from '@/hooks/use-composer-delivery';
import type { ComposerDraftSlot } from '@/hooks/use-composer-draft';

export type HeldDelivery = MessageDelivery | 'queued';

interface HeldSendIntent {
  id: number;
  scopeKey: string;
  delivery?: HeldDelivery;
}

export interface UseComposerHeldSendOptions {
  /** True only when connection, controls, catalog, model settling, and draft content are ready. */
  ready: boolean;
  /** False when the draft has been cleared (no text, references, annotations, or files). */
  hasContent: boolean;
  /** Conversation or new-conversation workspace key owning the held intent. */
  scopeKey: string;
  rootRef: RefObject<HTMLDivElement | null>;
  nextDeliveryRef: RefObject<HeldDelivery | undefined>;
  initiallyHeld?: boolean;
  onHeldChange?: (held: boolean) => void;
  /**
   * The session draft's record of the held send. A composer remounted for the
   * same draft (a new session's loading view giving way to its welcome screen)
   * adopts it, and whichever composer submits first claims it, so the send goes
   * out once even while the leaving composer is still mounted.
   */
  slot?: ComposerDraftSlot<HeldSendRecord | null>;
}

export interface HeldSendRecord {
  delivery?: HeldDelivery;
}

/**
 * A send intent held while the composer is still settling (connection, catalog,
 * or model). The draft stays editable; clearing the draft, changing sessions,
 * submitting manually, or unmounting cancels it, unless the draft keeps it in
 * `slot` for the next composer. Once all readiness signals are satisfied, it
 * submits the current draft once with its retained delivery.
 */
export function useComposerHeldSend({
  ready,
  hasContent,
  scopeKey,
  rootRef,
  nextDeliveryRef,
  initiallyHeld = false,
  onHeldChange,
  slot,
}: UseComposerHeldSendOptions) {
  const nextIdRef = useRef(0);
  const dispatchedIdRef = useRef<number | undefined>(undefined);
  const [heldSend, setHeldSend] = useState<HeldSendIntent | undefined>(() => {
    const kept = slot?.read();
    return (initiallyHeld || kept) && hasContent
      ? { id: 0, scopeKey, delivery: kept?.delivery }
      : undefined;
  });

  // Immediately clear a held intent if the session/workspace changes or the draft is cleared.
  if (heldSend && (heldSend.scopeKey !== scopeKey || !hasContent)) {
    setHeldSend(undefined);
  }
  const activeHeldSend =
    heldSend && heldSend.scopeKey === scopeKey && hasContent ? heldSend : undefined;
  const held = Boolean(activeHeldSend);

  const onHeldChangeRef = useRef(onHeldChange);
  useEffect(() => {
    onHeldChangeRef.current = onHeldChange;
  }, [onHeldChange]);
  useEffect(() => {
    onHeldChangeRef.current?.(held);
  }, [held]);

  // Declared before the dispatch effect so a remounted composer records the
  // intent it adopted before deciding whether it may still submit it.
  useEffect(() => {
    slot?.write(activeHeldSend ? { delivery: activeHeldSend.delivery } : null);
  }, [slot, activeHeldSend]);

  useEffect(() => {
    if (!ready || !activeHeldSend) return;
    if (dispatchedIdRef.current === activeHeldSend.id) return;
    const form = rootRef.current?.querySelector('form');
    const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!form || !submit || submit.disabled) return;
    const intentId = activeHeldSend.id;
    dispatchedIdRef.current = intentId;
    if (slot && !slot.read()) {
      // Another composer for this draft already sent it.
      queueMicrotask(() => {
        setHeldSend((current) => (current?.id === intentId ? undefined : current));
      });
      return;
    }
    slot?.write(null);
    nextDeliveryRef.current = activeHeldSend.delivery;
    form.requestSubmit();
    queueMicrotask(() => {
      setHeldSend((current) => (current?.id === intentId ? undefined : current));
    });
  }, [ready, activeHeldSend, nextDeliveryRef, rootRef, slot]);

  const hold = useCallback(
    (delivery: HeldDelivery) => {
      if (!hasContent) return;
      nextIdRef.current += 1;
      setHeldSend({ id: nextIdRef.current, scopeKey, delivery });
    },
    [hasContent, scopeKey],
  );

  const cancel = useCallback(() => {
    setHeldSend(undefined);
  }, []);

  return { held, hold, cancel };
}

export interface ArrivalSendRecord {
  status: 'pending' | 'cancelled' | 'dispatched';
}

/**
 * A first message typed while the local service was starting goes out once, as
 * soon as the composer is ready and has a resolved model.
 */
export function useComposerArrivalSend({
  sendOnArrival,
  ready,
  hasContent,
  needsModel,
  state,
  rootRef,
  nextDeliveryRef,
  slot,
  onBeforeDispatch,
  onCancel,
}: {
  sendOnArrival: boolean;
  ready: boolean;
  hasContent: boolean;
  needsModel: boolean;
  state: RunState;
  rootRef: RefObject<HTMLDivElement | null>;
  nextDeliveryRef: RefObject<HeldDelivery | undefined>;
  slot?: ComposerDraftSlot<ArrivalSendRecord | null>;
  onBeforeDispatch?: () => boolean;
  onCancel?: () => void;
}) {
  const dispatchedRef = useRef(false);
  const onBeforeDispatchRef = useRef(onBeforeDispatch);
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onBeforeDispatchRef.current = onBeforeDispatch;
    onCancelRef.current = onCancel;
  }, [onBeforeDispatch, onCancel]);
  const [pending, setPending] = useState(() => {
    const kept = slot?.read();
    if (kept) return kept.status === 'pending' && hasContent;
    return sendOnArrival && hasContent;
  });

  if (pending && !hasContent) {
    setPending(false);
  }
  const activePending = pending && hasContent;

  useEffect(() => {
    if (dispatchedRef.current) return;
    if (activePending) {
      slot?.write({ status: 'pending' });
    } else if (slot?.read()?.status === 'pending') {
      slot?.write({ status: 'cancelled' });
    }
  }, [activePending, slot]);

  const cancel = useCallback(() => {
    const alreadyDispatched = dispatchedRef.current || slot?.read()?.status === 'dispatched';
    if (!alreadyDispatched) {
      slot?.write({ status: 'cancelled' });
      onCancelRef.current?.();
    }
    setPending(false);
  }, [slot]);

  useEffect(() => {
    if (!activePending || dispatchedRef.current) return;
    if (!ready || needsModel) return;
    const form = rootRef.current?.querySelector('form');
    const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!form || !submit || submit.disabled) return;
    const kept = slot?.read();
    if (kept && kept.status !== 'pending') {
      queueMicrotask(() => setPending(false));
      return;
    }
    if (onBeforeDispatchRef.current && !onBeforeDispatchRef.current()) {
      queueMicrotask(() => setPending(false));
      return;
    }
    dispatchedRef.current = true;
    slot?.write({ status: 'dispatched' });
    nextDeliveryRef.current = composerDelivery(state, false);
    form.requestSubmit();
    queueMicrotask(() => setPending(false));
  }, [activePending, needsModel, nextDeliveryRef, ready, rootRef, slot, state]);

  return { pending: activePending, cancel };
}
