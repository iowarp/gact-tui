import { useEffect, useRef } from 'react';
import type { ComposerDraft } from '@/hooks/use-composer-draft';

const INSERT_COMPOSER_DRAFT_EVENT = 'clio:insert-composer-draft';

interface InsertComposerDraftDetail {
  text: string;
}

/**
 * Place a suggested prompt into the active conversation's composer for the
 * person to review, edit, and send. Never submits on its own.
 */
export function requestComposerDraft(text: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<InsertComposerDraftDetail>(INSERT_COMPOSER_DRAFT_EVENT, {
      detail: { text },
    }),
  );
}

/**
 * Listens for draft-insertion requests (such as "Restart live view" on a saved
 * or disconnected view card) and populates the composer without sending.
 */
export function useComposerDraftInsertion(
  draft: Pick<ComposerDraft, 'onValueChange'>,
  focusComposer: () => void,
): void {
  const latest = useRef({ draft, focusComposer });
  useEffect(() => {
    latest.current = { draft, focusComposer };
  });

  useEffect(() => {
    const onInsert = (event: Event) => {
      const detail = (event as CustomEvent<InsertComposerDraftDetail>).detail;
      if (!detail || typeof detail.text !== 'string' || !detail.text.trim()) return;
      latest.current.draft.onValueChange(detail.text);
      latest.current.focusComposer();
    };
    window.addEventListener(INSERT_COMPOSER_DRAFT_EVENT, onInsert);
    return () => window.removeEventListener(INSERT_COMPOSER_DRAFT_EVENT, onInsert);
  }, []);
}
