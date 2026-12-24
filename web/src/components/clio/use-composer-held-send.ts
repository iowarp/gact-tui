import type { MessageDelivery, RunState } from '@clio/core/v3';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { composerDelivery } from '@/hooks/use-composer-delivery';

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
}

/**
 * A send intent held while the composer is still settling (connection, catalog,
 * or model). The draft stays editable; clearing the draft, changing sessions,
 * submitting manually, or unmounting cancels it. Once all readiness signals
 * are satisfied, it submits the current draft once with its retained delivery.
 */
export function useComposerHeldSend({
  ready,
  hasContent,
  scopeKey,
  rootRef,
  nextDeliveryRef,
  initiallyHeld = false,
  onHeldChange,
}: UseComposerHeldSendOptions) {
  const nextIdRef = useRef(0);
  const dispatchedIdRef = useRef<number | undefined>(undefined);
  const [heldSend, setHeldSend] = useState<HeldSendIntent | undefined>(() =>
    initiallyHeld && hasContent ? { id: 0, scopeKey } : undefined,
  );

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

  useEffect(() => {
    if (!ready || !activeHeldSend) return;
    if (dispatchedIdRef.current === activeHeldSend.id) return;
    const form = rootRef.current?.querySelector('form');
    const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!form || !submit || submit.disabled) return;
    const intentId = activeHeldSend.id;
    dispatchedIdRef.current = intentId;
    nextDeliveryRef.current = activeHeldSend.delivery;
    form.requestSubmit();
    queueMicrotask(() => {
      setHeldSend((current) => (current?.id === intentId ? undefined : current));
    });
  }, [ready, activeHeldSend, nextDeliveryRef, rootRef]);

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
}: {
  sendOnArrival: boolean;
  ready: boolean;
  hasContent: boolean;
  needsModel: boolean;
  state: RunState;
  rootRef: RefObject<HTMLDivElement | null>;
  nextDeliveryRef: RefObject<HeldDelivery | undefined>;
}) {
  const dispatchedRef = useRef(false);
  const [pending, setPending] = useState(sendOnArrival);

  if (pending && !hasContent) {
    setPending(false);
  }
  const activePending = pending && hasContent;

  const cancel = useCallback(() => {
    setPending(false);
  }, []);

  useEffect(() => {
    if (!activePending || dispatchedRef.current) return;
    if (!ready || needsModel) return;
    const form = rootRef.current?.querySelector('form');
    const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!form || !submit || submit.disabled) return;
    dispatchedRef.current = true;
    nextDeliveryRef.current = composerDelivery(state, false);
    form.requestSubmit();
    queueMicrotask(() => setPending(false));
  }, [activePending, needsModel, nextDeliveryRef, ready, rootRef, state]);

  return { pending: activePending, cancel };
}
