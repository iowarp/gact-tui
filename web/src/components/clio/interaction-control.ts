import { connectorSetupPayload, isAgentNeeds, type PendingInteraction } from '@clio/core/v3';

/** Informational agent-needs status cards ("enabled", progress) never outrank blocking asks. */
export function isInformationalInteraction(interaction: PendingInteraction): boolean {
  if (interaction.kind !== 'connector_setup') return false;
  if (!isAgentNeeds(interaction.payload)) return false;
  const payload = connectorSetupPayload(interaction.payload);
  return (payload?.phase ?? 'ask') !== 'ask';
}

/** Observe a card response whose error is already retained on that card. */
export function respondFromControl(response: Promise<void>): void {
  void response.catch(() => {
    // The owning interaction card renders the retained failure in place.
  });
}

/** Stable transcript target: the pending-response tray card for one interaction. */
export function pendingInteractionDomId(interactionId: string): string {
  return `pending-interaction-${encodeURIComponent(interactionId)}`;
}

export const ATTENTION_REVEAL_EVENT = 'clio:reveal-attention';

/** True when focus sits in a composer with nothing typed, so a new card may take it. */
export function isEmptyComposer(element: Element | null): boolean {
  const editor = element?.closest('[data-slot="clio-composer"] [contenteditable="true"]');
  return Boolean(editor && !editor.textContent?.trim());
}

/** True when nothing meaningful holds focus. */
export function focusLost(element: Element | null = document.activeElement): boolean {
  return !element || element === document.body || !element.isConnected;
}

/** Select and expand a pending request before scrolling to its controls. */
export function revealPendingInteraction(
  interactionId: string,
  options?: { focus?: boolean },
): void {
  window.dispatchEvent(new CustomEvent(ATTENTION_REVEAL_EVENT, { detail: interactionId }));
  if (options?.focus === false) return;
  requestAnimationFrame(() => {
    const target = document.getElementById(pendingInteractionDomId(interactionId));
    if (!target || target.closest('[hidden]')) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    focusFirstFocusable(target);
  });
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Focus a card's first response-relevant control.
 *
 * An A2UI card's own interactive content lives in its
 * `[data-slot="a2ui-response-viewport"]`, which sits below the card's header
 * (resize grip, fullscreen button) in DOM order — a plain "first focusable in
 * the card" search lands on that header chrome, not on anything the reader
 * can actually answer with. When that viewport is present, its own first
 * focusable control wins; every other card kind (permission, question,
 * structured/URL forms) has no such viewport and keeps the whole-card search.
 * The card itself is the last-resort fallback, same as before.
 */
export function focusFirstFocusable(container: HTMLElement): void {
  const viewport = container.querySelector<HTMLElement>('[data-slot="a2ui-response-viewport"]');
  const target =
    viewport?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
    container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
    container;
  target.focus({ preventScroll: true });
}
