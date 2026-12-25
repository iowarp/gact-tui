import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CommentAttachment } from '@clio/core/v3';
import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';

/**
 * One session's unsent composer draft, held outside the composer.
 *
 * The text changes on every keystroke, so it is not part of the owner's render
 * state: read it with `readValue()` inside handlers, and render it with
 * `useComposerDraftValue(draft)` in the component that shows it.
 */
export interface ComposerDraft {
  annotations: readonly CommentAttachment[];
  onAnnotationsChange: (annotations: readonly CommentAttachment[]) => void;
  onReferencesChange: (references: readonly InlineReferenceSelection[]) => void;
  onValueChange: (value: string) => void;
  /** The picks the next message is sent with (mode, effort, model). */
  picks: ComposerDraftPicks;
  readValue: () => string;
  references: readonly InlineReferenceSelection[];
  subscribeValue: (listener: () => void) => () => void;
}

/** One composer pick the draft keeps, read when the composer mounts. */
export interface ComposerDraftSlot<T> {
  read: () => T | undefined;
  write: (value: T) => void;
}

/** Named pick slots; each name always returns the same slot. */
export interface ComposerDraftPicks {
  slot: <T>(name: string) => ComposerDraftSlot<T>;
}

export function createDraftPicks(): ComposerDraftPicks {
  const values = new Map<string, unknown>();
  const slots = new Map<string, ComposerDraftSlot<unknown>>();
  return {
    slot<T>(name: string) {
      let slot = slots.get(name);
      if (!slot) {
        slot = { read: () => values.get(name), write: (value) => void values.set(name, value) };
        slots.set(name, slot);
      }
      return slot as ComposerDraftSlot<T>;
    },
  };
}

/**
 * Composer state that the draft also keeps: a remounted composer (the layout
 * crossing a breakpoint) starts from the last value instead of the default.
 */
export function useDraftHeldState<T>(slot: ComposerDraftSlot<T> | undefined, initial: () => T) {
  const [state, setState] = useState<T>(() => slot?.read() ?? initial());
  useEffect(() => {
    slot?.write(state);
  }, [slot, state]);
  return [state, setState] as const;
}

const EMPTY_REFERENCES: readonly InlineReferenceSelection[] = [];
const EMPTY_ANNOTATIONS: readonly CommentAttachment[] = [];

interface LateDraftEntry {
  text: string;
  references: readonly InlineReferenceSelection[];
}

/**
 * Holds late draft completions (for example, a dictation finishing after the
 * person switched to another conversation or the composer unmounted) keyed by
 * the draft's persistence storage key, so both text and shifted references land
 * back in the original conversation without touching the active one.
 */
const lateDraftUpdates = new Map<string, LateDraftEntry>();
const lateDraftListeners = new Map<string, Set<() => void>>();

export function composerDraftStorageKey(endpoint: string, sessionId: string): string {
  return `clio:composer-draft:${JSON.stringify([endpoint, sessionId])}`;
}

export function writeComposerDraftForStorageKey(
  storageKey: string,
  text: string,
  references: readonly InlineReferenceSelection[],
): void {
  storeText(storageKey, text);
  lateDraftUpdates.set(storageKey, { text, references: [...references] });
  const listeners = lateDraftListeners.get(storageKey);
  if (listeners) {
    for (const listener of listeners) listener();
  }
}

interface HeldDraft {
  annotations: readonly CommentAttachment[];
  references: readonly InlineReferenceSelection[];
  scope: string;
}

type DraftPersistence = { persist: true; endpoint: string } | { persist: false };

function emptyDraft(scope: string): HeldDraft {
  return { annotations: EMPTY_ANNOTATIONS, references: EMPTY_REFERENCES, scope };
}

function storedText(storageKey: string | null): string {
  if (!storageKey || typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(storageKey) ?? '';
  } catch {
    // Private browsing can deny storage; the in-memory draft still works.
    return '';
  }
}

/** The draft text for one scope at a time, with change listeners. */
function createTextStore(initialValue = '') {
  const listeners = new Set<() => void>();
  let held: { scope: string; value: string } | null = null;
  let seed = initialValue;
  const read = (scope: string, storageKey: string | null) => {
    if (held?.scope !== scope) {
      const seeded = seed;
      seed = '';
      held = { scope, value: storedText(storageKey) || seeded };
    }
    return held.value;
  };
  return {
    read,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    write(scope: string, storageKey: string | null, value: string) {
      if (read(scope, storageKey) === value) return;
      held = { scope, value };
      for (const listener of listeners) listener();
    },
  };
}

/** Typing settles for this long before the draft is written to tab storage. */
const DRAFT_SAVE_DELAY_MS = 400;

function storeText(storageKey: string, value: string) {
  try {
    if (value) window.sessionStorage.setItem(storageKey, value);
    else window.sessionStorage.removeItem(storageKey);
  } catch {
    // The current tab retains the draft even if browser storage is unavailable.
  }
}

/**
 * Writes the draft to tab storage once typing pauses rather than on every
 * keystroke. A cleared draft is removed at once, and a pending write is flushed
 * before another session's draft is written and whenever `flush` is called.
 */
function createDraftSaver() {
  let pending: { storageKey: string; value: string } | null = null;
  let timer: number | undefined;
  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    const { storageKey, value } = pending;
    pending = null;
    storeText(storageKey, value);
  };
  return {
    flush,
    save(storageKey: string, value: string) {
      if (pending && pending.storageKey !== storageKey) flush();
      if (!value) {
        window.clearTimeout(timer);
        timer = undefined;
        pending = null;
        storeText(storageKey, value);
        return;
      }
      pending = { storageKey, value };
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    },
  };
}

/** Render the draft text; only the calling component re-renders as it changes. */
export function useComposerDraftValue(
  draft: Pick<ComposerDraft, 'readValue' | 'subscribeValue'>,
): string {
  return useSyncExternalStore(draft.subscribeValue, draft.readValue, draft.readValue);
}

/**
 * Owns the draft for one session — its text, the references it carries, and
 * the annotations (quoted selections) attached to it.
 *
 * All of it has to live here rather than inside the composer. The composer is
 * remounted whenever the session, the chosen model, the reasoning effort or the
 * welcome/docked layout branch changes, and a remount destroys component state:
 * a draft whose references lived inside the composer lost its chips while the
 * prose around them survived. Annotations are added from outside the composer
 * (a selection in the transcript), so they must live here too. The mode, effort
 * and model picks are kept here for the same reason: a new conversation has no
 * session to store them on, and resizing the window across a layout breakpoint
 * remounts the composer.
 *
 * Temporary entry composers never persist. Real sessions may opt into restoring
 * unsent text within the tab, scoped to both the agent endpoint and session ID.
 */
export function useComposerDraft(
  sessionId: string,
  persistence: DraftPersistence = { persist: false },
  initialValue = '',
): ComposerDraft {
  const scope = JSON.stringify([persistence.persist ? persistence.endpoint : null, sessionId]);
  const storageKey = persistence.persist ? `clio:composer-draft:${scope}` : null;
  const [draft, setDraft] = useState<HeldDraft>(() => emptyDraft(scope));
  const [text] = useState(() => createTextStore(initialValue));
  const [saver] = useState(createDraftSaver);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new scope is a new draft
  const picks = useMemo(createDraftPicks, [scope]);
  const current = draft.scope === scope ? draft : emptyDraft(scope);

  const subscribeLate = useCallback(
    (listener: () => void) => {
      if (!storageKey) return () => undefined;
      let listeners = lateDraftListeners.get(storageKey);
      if (!listeners) {
        listeners = new Set();
        lateDraftListeners.set(storageKey, listeners);
      }
      listeners.add(listener);
      return () => {
        listeners?.delete(listener);
        if (listeners?.size === 0) lateDraftListeners.delete(storageKey);
      };
    },
    [storageKey],
  );
  const readLate = useCallback(
    () => (storageKey ? lateDraftUpdates.get(storageKey) : undefined),
    [storageKey],
  );
  const lateDraft = useSyncExternalStore(subscribeLate, readLate, readLate);

  // Sync any late text arrival into the text store so useComposerDraftValue notifies subscribers.
  useEffect(() => {
    if (!storageKey) return undefined;
    const syncLateText = () => {
      const late = lateDraftUpdates.get(storageKey);
      if (late) text.write(scope, storageKey, late.text);
    };
    syncLateText();
    return subscribeLate(syncLateText);
  }, [scope, storageKey, subscribeLate, text]);

  // A reload, a closed tab or leaving the session keeps the last keystrokes.
  useEffect(() => {
    if (!storageKey) return undefined;
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') saver.flush();
    };
    window.addEventListener('pagehide', saver.flush);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      window.removeEventListener('pagehide', saver.flush);
      document.removeEventListener('visibilitychange', flushWhenHidden);
      saver.flush();
    };
  }, [saver, storageKey]);

  const patch = useCallback(
    (change: Partial<Omit<HeldDraft, 'scope'>>) =>
      setDraft((held) => ({
        ...(held.scope === scope ? held : emptyDraft(scope)),
        ...change,
      })),
    [scope],
  );
  const onValueChange = useCallback(
    (value: string) => {
      if (storageKey && lateDraftUpdates.has(storageKey)) {
        const pending = lateDraftUpdates.get(storageKey);
        lateDraftUpdates.delete(storageKey);
        if (pending && pending.references.length > 0) {
          patch({ references: pending.references });
        }
      }
      text.write(scope, storageKey, value);
      if (storageKey) saver.save(storageKey, value);
    },
    [patch, saver, scope, storageKey, text],
  );
  const readValue = useCallback(
    () => (storageKey ? lateDraftUpdates.get(storageKey)?.text : undefined) ?? text.read(scope, storageKey),
    [scope, storageKey, text],
  );
  const onReferencesChange = useCallback(
    (references: readonly InlineReferenceSelection[]) => {
      if (storageKey) lateDraftUpdates.delete(storageKey);
      patch({ references });
    },
    [patch, storageKey],
  );
  const onAnnotationsChange = useCallback(
    (annotations: readonly CommentAttachment[]) => patch({ annotations }),
    [patch],
  );

  const effectiveReferences = lateDraft ? lateDraft.references : current.references;

  return useMemo(
    () => ({
      annotations: current.annotations,
      onAnnotationsChange,
      onReferencesChange,
      onValueChange,
      picks,
      readValue,
      references: effectiveReferences,
      subscribeValue: text.subscribe,
    }),
    [
      current.annotations,
      effectiveReferences,
      onAnnotationsChange,
      onReferencesChange,
      onValueChange,
      picks,
      readValue,
      text,
    ],
  );
}
