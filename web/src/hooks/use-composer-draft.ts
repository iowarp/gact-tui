import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import type { CommentAttachment } from '@clio/core/v3';
import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';

export interface ComposerDraftSubmission {
  /** Clears the originating draft (text, references, annotations, and storage) only if untouched since capture. */
  clearIfUnchanged: () => boolean;
  /** Whether the originating draft scope is currently the active live scope. */
  isOriginActive: () => boolean;
}

/**
 * Scoped read/write handle for one `useComposerDraft` scope, attached to
 * `picks.draft` so late dictation completions route back to the exact held
 * draft across layout remounts (even for non-persisted new-conversation drafts)
 * without persisting transient drafts or leaking across workspaces.
 */
export interface ComposerDraftTargetBridge {
  read: () => { text: string; references: readonly InlineReferenceSelection[] } | null;
  write: (text: string, references: readonly InlineReferenceSelection[]) => void;
  /** Clears this live scope's text, references, annotations, and persisted storage. */
  clear?: () => void;
  /** Snapshots the current logical draft revision so async settlement clears only if untouched. */
  captureSubmission?: (trimmedText: string) => ComposerDraftSubmission;
}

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
  /** Scoped draft bridge attached by `useComposerDraft` for late draft completions. */
  draft?: ComposerDraftTargetBridge;
}

export function createDraftPicks(draft?: ComposerDraftTargetBridge): ComposerDraftPicks {
  const values = new Map<string, unknown>();
  const slots = new Map<string, ComposerDraftSlot<unknown>>();
  return {
    draft,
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
/** Active mounted persisted draft hooks, keyed by storageKey, so reopening a session exposes live edits. */
const liveScopeRegistry = new Map<string, ComposerDraftTargetBridge>();
/** Monotonic edit counter per persisted storageKey so delayed send settlement never wipes newer edits. */
const persistedDraftRevisions = new Map<string, number>();

function readPersistedRevision(storageKey: string): number {
  return persistedDraftRevisions.get(storageKey) ?? 0;
}

function bumpPersistedRevision(storageKey: string): number {
  const next = readPersistedRevision(storageKey) + 1;
  persistedDraftRevisions.set(storageKey, next);
  return next;
}

export function composerDraftStorageKey(endpoint: string, sessionId: string): string {
  return `clio:composer-draft:${JSON.stringify([endpoint, sessionId])}`;
}

export function readComposerDraftForStorageKey(
  storageKey: string,
): { text: string; references: readonly InlineReferenceSelection[] } {
  const live = liveScopeRegistry.get(storageKey);
  if (live) {
    const liveState = live.read();
    if (liveState) return liveState;
  }
  const late = lateDraftUpdates.get(storageKey);
  if (late) return { text: late.text, references: [...late.references] };
  return { text: storedText(storageKey), references: [] };
}

function clearLateDraftUpdate(storageKey: string): void {
  if (!lateDraftUpdates.delete(storageKey)) return;
  const listeners = lateDraftListeners.get(storageKey);
  if (listeners) {
    for (const listener of listeners) listener();
  }
}

export function writeComposerDraftForStorageKey(
  storageKey: string,
  text: string,
  references: readonly InlineReferenceSelection[],
): void {
  const live = liveScopeRegistry.get(storageKey);
  if (live) {
    live.write(text, references);
    return;
  }
  bumpPersistedRevision(storageKey);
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
    /** Reads any unflushed pending text for a specific storageKey. */
    pendingText(storageKey: string) {
      return pending?.storageKey === storageKey ? pending.value : undefined;
    },
    /** Persists or clears a non-active session's storage entry without touching the active pending save. */
    saveInactive(storageKey: string, value: string) {
      if (pending?.storageKey === storageKey) {
        window.clearTimeout(timer);
        timer = undefined;
        pending = null;
      }
      storeText(storageKey, value);
    },
  };
}

/** Render the draft text; only the calling component re-renders as it changes. */
export function useComposerDraftValue(
  draft: Pick<ComposerDraft, 'readValue' | 'subscribeValue'>,
): string {
  return useSyncExternalStore(draft.subscribeValue, draft.readValue, draft.readValue);
}

function createLiveScopeState(
  initialScope: string,
  initialReferences: readonly InlineReferenceSelection[],
) {
  let mounted = true;
  let activeScope = initialScope;
  let activeReferences = initialReferences;
  const transientRevisions = new Map<string, number>();
  return {
    bumpRevision(targetScope: string) {
      const next = (transientRevisions.get(targetScope) ?? 0) + 1;
      transientRevisions.set(targetScope, next);
      return next;
    },
    isActive(targetScope: string) {
      return mounted && activeScope === targetScope;
    },
    references() {
      return activeReferences;
    },
    revision(targetScope: string) {
      return transientRevisions.get(targetScope) ?? 0;
    },
    setMounted(next: boolean) {
      mounted = next;
    },
    sync(nextScope: string, nextReferences: readonly InlineReferenceSelection[]) {
      activeScope = nextScope;
      activeReferences = nextReferences;
    },
  };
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
  const effectiveReferences = lateDraft ? lateDraft.references : current.references;

  const [liveState] = useState(() => createLiveScopeState(scope, effectiveReferences));

  useLayoutEffect(() => {
    liveState.setMounted(true);
    return () => {
      liveState.setMounted(false);
    };
  }, [liveState]);

  useLayoutEffect(() => {
    liveState.sync(scope, effectiveReferences);
  }, [effectiveReferences, liveState, scope]);

  const draftBridge = useMemo<ComposerDraftTargetBridge>(() => {
    const readRevision = () =>
      storageKey ? readPersistedRevision(storageKey) : liveState.revision(scope);
    const bumpRevision = () =>
      storageKey ? bumpPersistedRevision(storageKey) : liveState.bumpRevision(scope);
    const clearLive = () => {
      if (!liveState.isActive(scope)) return;
      bumpRevision();
      if (storageKey) {
        clearLateDraftUpdate(storageKey);
        saver.save(storageKey, '');
      }
      text.write(scope, storageKey, '');
      setDraft((held) => ({
        ...(held.scope === scope ? held : emptyDraft(scope)),
        annotations: EMPTY_ANNOTATIONS,
        references: EMPTY_REFERENCES,
      }));
    };
    return {
      read: () => {
        if (liveState.isActive(scope)) {
          return {
            text:
              (storageKey ? lateDraftUpdates.get(storageKey)?.text : undefined) ??
              text.read(scope, storageKey),
            references: [...liveState.references()],
          };
        }
        if (storageKey) {
          return readComposerDraftForStorageKey(storageKey);
        }
        return null;
      },
      write: (nextText: string, nextReferences: readonly InlineReferenceSelection[]) => {
        if (liveState.isActive(scope)) {
          bumpRevision();
          if (storageKey) {
            clearLateDraftUpdate(storageKey);
            saver.save(storageKey, nextText);
          }
          text.write(scope, storageKey, nextText);
          setDraft((held) => ({
            ...(held.scope === scope ? held : emptyDraft(scope)),
            references: [...nextReferences],
          }));
          return;
        }
        // Only persisted sessions route into sessionStorage/lateDraftUpdates when switched away;
        // transient new-conversation drafts never persist or leak into another workspace.
        if (storageKey) {
          writeComposerDraftForStorageKey(storageKey, nextText, nextReferences);
        }
      },
      clear: clearLive,
      captureSubmission: (trimmedText: string): ComposerDraftSubmission => {
        const capturedRevision = readRevision();
        const capturedTrimmed = trimmedText.trim();
        return {
          isOriginActive: () =>
            storageKey ? liveScopeRegistry.has(storageKey) : liveState.isActive(scope),
          clearIfUnchanged: () => {
            if (storageKey) {
              if (readPersistedRevision(storageKey) !== capturedRevision) return false;
              const live = liveScopeRegistry.get(storageKey);
              if (live) {
                const currentText = live.read()?.text ?? '';
                if (currentText.trim() !== capturedTrimmed) return false;
                live.clear?.();
                return true;
              }
              const inactiveText =
                saver.pendingText(storageKey) ??
                lateDraftUpdates.get(storageKey)?.text ??
                storedText(storageKey);
              if (inactiveText.trim() !== capturedTrimmed) return false;
              bumpPersistedRevision(storageKey);
              clearLateDraftUpdate(storageKey);
              saver.saveInactive(storageKey, '');
              return true;
            }
            if (!liveState.isActive(scope)) return false;
            if (liveState.revision(scope) !== capturedRevision) return false;
            if (text.read(scope, null).trim() !== capturedTrimmed) return false;
            clearLive();
            return true;
          },
        };
      },
    };
  }, [liveState, saver, scope, storageKey, text]);

  useLayoutEffect(() => {
    if (!storageKey) return undefined;
    liveScopeRegistry.set(storageKey, draftBridge);
    return () => {
      if (liveScopeRegistry.get(storageKey) === draftBridge) {
        liveScopeRegistry.delete(storageKey);
      }
      saver.flush();
    };
  }, [draftBridge, saver, storageKey]);

  const picks = useMemo(() => createDraftPicks(draftBridge), [draftBridge]);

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
    (change: Partial<Omit<HeldDraft, 'scope'>>) => {
      if (!liveState.isActive(scope)) return;
      setDraft((held) => ({
        ...(held.scope === scope ? held : emptyDraft(scope)),
        ...change,
      }));
    },
    [liveState, scope],
  );
  const onValueChange = useCallback(
    (value: string) => {
      if (!liveState.isActive(scope)) return;
      if (storageKey) bumpPersistedRevision(storageKey);
      else liveState.bumpRevision(scope);
      if (storageKey && lateDraftUpdates.has(storageKey)) {
        const pending = lateDraftUpdates.get(storageKey);
        clearLateDraftUpdate(storageKey);
        if (pending && pending.references.length > 0) {
          patch({ references: pending.references });
        }
      }
      text.write(scope, storageKey, value);
      if (storageKey) saver.save(storageKey, value);
    },
    [liveState, patch, saver, scope, storageKey, text],
  );
  const readValue = useCallback(
    () => (storageKey ? lateDraftUpdates.get(storageKey)?.text : undefined) ?? text.read(scope, storageKey),
    [scope, storageKey, text],
  );
  const onReferencesChange = useCallback(
    (references: readonly InlineReferenceSelection[]) => {
      if (!liveState.isActive(scope)) return;
      if (storageKey) bumpPersistedRevision(storageKey);
      else liveState.bumpRevision(scope);
      if (storageKey) clearLateDraftUpdate(storageKey);
      patch({ references });
    },
    [liveState, patch, scope, storageKey],
  );
  const onAnnotationsChange = useCallback(
    (annotations: readonly CommentAttachment[]) => {
      if (!liveState.isActive(scope)) return;
      if (storageKey) bumpPersistedRevision(storageKey);
      else liveState.bumpRevision(scope);
      patch({ annotations });
    },
    [liveState, patch, scope, storageKey],
  );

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
