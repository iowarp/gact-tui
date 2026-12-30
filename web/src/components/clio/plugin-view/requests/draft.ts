/**
 * `clio/draft`: text for the message box, after what the person has there. A newer draft of the
 * same view takes the place of its last one. Only the person sends it.
 */
export function offerDraft(view: string, text: string): void {
  window.dispatchEvent(
    new CustomEvent('clio:use-message-draft', { detail: { text, sourceKey: `view:${view}` } }),
  );
}
