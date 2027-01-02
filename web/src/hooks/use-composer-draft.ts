import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import type { CommentAttachment } from '@clio/core/v3';
import {
  changeDraftAttachments,
  DRAFT_PREFIX,
  readDraftAttachments,
  useDraftAttachments,
} from '@/lib/composer-attachments';
import { emptyPrompt, wordsPrompt, type ComposerPrompt } from '@/lib/composer-prompt';
import { promptAt } from '@/lib/returned-prompt';
import { savePrompt } from '@/lib/composer-saved-prompts';
import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';

export interface ComposerDraftSubmission {
  /**
   * Clears the originating draft (text, references, annotations, and storage) only if untouched
   * since capture. Its files leave by themselves: a completed send removes the ones it carried.
   */
  clearIfUnchanged: () => boolean;
  /** Whether the originating draft scope is currently the active live scope. */
  isOriginActive: () => boolean;
  /** Releases this submission's tracking entry once settlement finishes or fails. */
  release: () => void;
}

/**
 * Scoped read/write handle for one `useComposerDraft` scope, attached to
 * `picks.draft` so late dictation completions route back to the exact held
 * draft across layout remounts without leaking across workspaces.
 */
export interface ComposerDraftTargetBridge {
  /** Where the draft is kept, and what is attached to it (`readDraftAttachments`). */
  storageKey: string;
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
interface PendingSubmission {
  invalidated: boolean;
}

/**
 * Tracks only currently outstanding submissions per draft key. Editing or
 * clearing invalidates every active token for that key and removes the map
 * entry immediately, while each token retains its invalidated flag until its
 * callback settles and releases.
 */
function createSubmissionTracker() {
  const pendingByKey = new Map<string, Set<PendingSubmission>>();
  return {
    register(key: string): PendingSubmission {
      const token: PendingSubmission = { invalidated: false };
      let pending = pendingByKey.get(key);
      if (!pending) {
        pending = new Set();
        pendingByKey.set(key, pending);
      }
      pending.add(token);
      return token;
    },
    release(key: string, token: PendingSubmission): void {
      const pending = pendingByKey.get(key);
      if (!pending) return;
      pending.delete(token);
      if (pending.size === 0) pendingByKey.delete(key);
    },
    invalidate(key: string): void {
      const pending = pendingByKey.get(key);
      if (!pending) return;
      for (const token of pending) token.invalidated = true;
      pendingByKey.delete(key);
    },
  };
}

/** Active mounted draft hooks, keyed by storageKey, so reopening a session exposes live edits. */
const liveScopeRegistry = new Map<string, ComposerDraftTargetBridge>();
/** Outstanding submissions per storageKey; empty whenever none is in flight. */
const pendingSubmissions = createSubmissionTracker();

export function composerDraftStorageKey(connectionScope: string, sessionId: string): string {
  return `${DRAFT_PREFIX}${JSON.stringify([connectionScope, sessionId])}`;
}

/** `text` after what the person has in the message box, replacing none of it. */
export function withDraftAfter(current: string, text: string): string {
  return current.trim() ? `${current.trimEnd()}\n\n${text}` : text;
}

/** Puts `text` after what a draft holds, whether or not its conversation is open. */
export function appendToDraft(
  draft: Pick<ComposerDraftTargetBridge, 'read' | 'write'>,
  text: string,
): void {
  const held = draft.read();
  if (held) draft.write(withDraftAfter(held.text, text), held.references);
}

export function readComposerDraftForStorageKey(storageKey: string): {
  text: string;
  references: readonly InlineReferenceSelection[];
} {
  const live = liveScopeRegistry.get(storageKey);
  if (live) {
    const liveState = live.read();
    if (liveState) return liveState;
  }
  const late = lateDraftUpdates.get(storageKey);
  if (late) return { text: late.text, references: [...late.references] };
  return storedDraft(storageKey);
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
  pendingSubmissions.invalidate(storageKey);
  storeDraft(storageKey, { text, references });
  lateDraftUpdates.set(storageKey, { text, references: [...references] });
  const listeners = lateDraftListeners.get(storageKey);
  if (listeners) {
    for (const listener of listeners) listener();
  }
}

interface HeldDraft {
  references: readonly InlineReferenceSelection[];
  scope: string;
}

const EMPTY_STORED: LateDraftEntry = { text: '', references: EMPTY_REFERENCES };

/**
 * A conversation's draft as this computer keeps it: the text and the references in it, until
 * it is sent, cleared or its conversation is deleted. Attached files and comments are kept
 * beside it (`composer-attachments`).
 */
function storedDraft(storageKey: string): LateDraftEntry {
  if (typeof window === 'undefined') return EMPTY_STORED;
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null');
    if (!stored || typeof stored !== 'object') return EMPTY_STORED;
    const { references, text } = stored as Partial<LateDraftEntry>;
    return {
      text: typeof text === 'string' ? text : '',
      references: Array.isArray(references) ? references : EMPTY_REFERENCES,
    };
  } catch {
    // Private browsing can deny storage; the in-memory draft still works.
    return EMPTY_STORED;
  }
}

/** The draft of a scope not held in memory: what this computer kept of it. */
function restoredDraft(scope: string, storageKey: string): HeldDraft {
  return {
    references: storedDraft(storageKey).references,
    scope,
  };
}

/** The draft of a conversation that does not exist yet: one for each workspace. */
export const newConversationDraftId = (workspaceId: string) => `new:${workspaceId}`;

/** Everything a draft holds, whether or not its conversation is open. */
export function readDraftPrompt(storageKey: string): ComposerPrompt {
  const { comments, files } = readDraftAttachments(storageKey);
  return { ...readComposerDraftForStorageKey(storageKey), comments, files };
}

/** Puts a whole prompt in a draft in place of what it holds. */
export function writeDraftPrompt(storageKey: string, prompt: ComposerPrompt): void {
  writeComposerDraftForStorageKey(storageKey, prompt.text, prompt.references);
  changeDraftAttachments(storageKey, () => ({ comments: prompt.comments, files: prompt.files }));
}

/**
 * Puts a prompt that arrives with a page (typed while the service started, carried over from
 * another workspace, written by a button) into the workspace's next conversation. What the
 * person had been writing there goes to their saved prompts first.
 */
export function startConversationDraft(
  connectionScope: string,
  workspaceId: string,
  prompt: ComposerPrompt,
): void {
  const storageKey = composerDraftStorageKey(connectionScope, newConversationDraftId(workspaceId));
  const held = readDraftPrompt(storageKey);
  const adds = prompt.references.length + prompt.files.length + prompt.comments.length > 0;
  if (held.text === prompt.text && !adds) return;
  savePrompt(held, `${connectionScope}:${workspaceId}`);
  writeDraftPrompt(storageKey, prompt);
}

/**
 * Takes what is written in one workspace's next conversation to another's. What cannot go
 * along is said there, in the message box.
 */
export function moveConversationDraft(connectionScope: string, from: string, to: string): void {
  const storageKey = composerDraftStorageKey(connectionScope, newConversationDraftId(from));
  const held = readDraftPrompt(storageKey);
  if (from === to || emptyPrompt(held)) return;
  const moved = promptAt(held, `${connectionScope}:${from}`, `${connectionScope}:${to}`);
  writeDraftPrompt(storageKey, wordsPrompt(''));
  startConversationDraft(connectionScope, to, moved.prompt);
  const target = composerDraftStorageKey(connectionScope, newConversationDraftId(to));
  changeDraftAttachments(target, () => ({ notes: moved.problems }));
}

/** Forgets the draft of a conversation that was deleted, and returns what it held. */
export function forgetComposerDraft(connectionScope: string, sessionId: string): ComposerPrompt {
  const storageKey = composerDraftStorageKey(connectionScope, sessionId);
  const held = readDraftPrompt(storageKey);
  pendingSubmissions.invalidate(storageKey);
  clearLateDraftUpdate(storageKey);
  storeDraft(storageKey, EMPTY_STORED);
  changeDraftAttachments(storageKey, () => ({ comments: [], downloads: [], files: [], notes: [] }));
  return held;
}

/** The draft text for one scope at a time, with change listeners. */
function createTextStore() {
  const listeners = new Set<() => void>();
  let held: { scope: string; value: string } | null = null;
  const read = (scope: string, storageKey: string) => {
    if (held?.scope !== scope) {
      held = { scope, value: storedDraft(storageKey).text };
    }
    return held.value;
  };
  return {
    read,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    write(scope: string, storageKey: string, value: string) {
      if (read(scope, storageKey) === value) return;
      held = { scope, value };
      for (const listener of listeners) listener();
    },
  };
}

/** Typing settles for this long before the draft is stored. */
const DRAFT_SAVE_DELAY_MS = 400;

const isEmptyDraft = ({ references, text }: LateDraftEntry) => !text && references.length === 0;

function storeDraft(storageKey: string, draft: LateDraftEntry) {
  const { references, text } = draft;
  try {
    if (isEmptyDraft(draft)) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, JSON.stringify({ references, text }));
  } catch {
    // The current tab retains the draft even if browser storage is unavailable.
  }
}

/**
 * Stores the draft once typing pauses rather than on every
 * keystroke. A cleared draft is removed at once, and a pending write is flushed
 * before another session's draft is written and whenever `flush` is called.
 */
function createDraftSaver() {
  let pending: { storageKey: string; draft: LateDraftEntry } | null = null;
  let timer: number | undefined;
  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    const { draft, storageKey } = pending;
    pending = null;
    storeDraft(storageKey, draft);
  };
  return {
    flush,
    save(storageKey: string, draft: LateDraftEntry) {
      if (pending && pending.storageKey !== storageKey) flush();
      if (isEmptyDraft(draft)) {
        window.clearTimeout(timer);
        timer = undefined;
        pending = null;
        storeDraft(storageKey, draft);
        return;
      }
      pending = { storageKey, draft };
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, DRAFT_SAVE_DELAY_MS);
    },
    /** Reads any unflushed pending text for a specific storageKey. */
    pendingText(storageKey: string) {
      return pending?.storageKey === storageKey ? pending.draft.text : undefined;
    },
    /** Clears a non-active session's stored draft without touching the active pending save. */
    clearInactive(storageKey: string) {
      if (pending?.storageKey === storageKey) {
        window.clearTimeout(timer);
        timer = undefined;
        pending = null;
      }
      storeDraft(storageKey, EMPTY_STORED);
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
  return {
    isActive(targetScope: string) {
      return mounted && activeScope === targetScope;
    },
    references() {
      return activeReferences;
    },
    /** What the person just picked or removed, before the render that shows it. */
    setReferences(next: readonly InlineReferenceSelection[]) {
      activeReferences = next;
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
 * The unsent text, its references and what is attached to it are kept on this computer,
 * scoped to both the connection and the session ID (a new conversation's is
 * `newConversationDraftId`), so they are there after a switch and after a restart.
 */
export function useComposerDraft(sessionId: string, connectionScope: string): ComposerDraft {
  const scope = JSON.stringify([connectionScope, sessionId]);
  const storageKey = composerDraftStorageKey(connectionScope, sessionId);
  const [draft, setDraft] = useState<HeldDraft>(() => restoredDraft(scope, storageKey));
  const [text] = useState(createTextStore);
  const [saver] = useState(createDraftSaver);
  const restored = useMemo(
    () => (draft.scope === scope ? undefined : restoredDraft(scope, storageKey)),
    [draft.scope, scope, storageKey],
  );
  const current = restored ?? draft;

  const subscribeLate = useCallback(
    (listener: () => void) => {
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
  const readLate = useCallback(() => lateDraftUpdates.get(storageKey), [storageKey]);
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
    const invalidateDraft = () => pendingSubmissions.invalidate(storageKey);
    const clearLive = () => {
      if (!liveState.isActive(scope)) return;
      invalidateDraft();
      clearLateDraftUpdate(storageKey);
      saver.save(storageKey, EMPTY_STORED);
      liveState.setReferences(EMPTY_REFERENCES);
      text.write(scope, storageKey, '');
      setDraft((held) => ({
        ...(held.scope === scope ? held : restoredDraft(scope, storageKey)),
        references: EMPTY_REFERENCES,
      }));
      changeDraftAttachments(storageKey, () => ({ comments: [] }));
    };
    return {
      storageKey,
      read: () => {
        if (liveState.isActive(scope)) {
          return {
            text: lateDraftUpdates.get(storageKey)?.text ?? text.read(scope, storageKey),
            references: [...liveState.references()],
          };
        }
        return readComposerDraftForStorageKey(storageKey);
      },
      write: (nextText: string, nextReferences: readonly InlineReferenceSelection[]) => {
        if (liveState.isActive(scope)) {
          invalidateDraft();
          clearLateDraftUpdate(storageKey);
          saver.save(storageKey, { text: nextText, references: nextReferences });
          text.write(scope, storageKey, nextText);
          setDraft((held) => ({
            ...(held.scope === scope ? held : restoredDraft(scope, storageKey)),
            references: [...nextReferences],
          }));
          return;
        }
        writeComposerDraftForStorageKey(storageKey, nextText, nextReferences);
      },
      clear: clearLive,
      captureSubmission: (trimmedText: string): ComposerDraftSubmission => {
        const token = pendingSubmissions.register(storageKey);
        const capturedTrimmed = trimmedText.trim();
        const release = () => {
          token.invalidated = true;
          pendingSubmissions.release(storageKey, token);
        };
        return {
          isOriginActive: () => liveScopeRegistry.has(storageKey),
          release,
          clearIfUnchanged: () => {
            if (token.invalidated) {
              pendingSubmissions.release(storageKey, token);
              return false;
            }
            const live = liveScopeRegistry.get(storageKey);
            if (live) {
              const currentText = live.read()?.text ?? '';
              if (currentText.trim() !== capturedTrimmed) {
                release();
                return false;
              }
              release();
              live.clear?.();
              return true;
            }
            const inactiveText =
              saver.pendingText(storageKey) ??
              lateDraftUpdates.get(storageKey)?.text ??
              storedDraft(storageKey).text;
            if (inactiveText.trim() !== capturedTrimmed) {
              release();
              return false;
            }
            pendingSubmissions.invalidate(storageKey);
            release();
            clearLateDraftUpdate(storageKey);
            saver.clearInactive(storageKey);
            changeDraftAttachments(storageKey, () => ({ comments: [] }));
            return true;
          },
        };
      },
    };
  }, [liveState, saver, scope, storageKey, text]);

  useLayoutEffect(() => {
    liveScopeRegistry.set(storageKey, draftBridge);
    return () => {
      if (liveScopeRegistry.get(storageKey) === draftBridge) {
        liveScopeRegistry.delete(storageKey);
      }
      saver.flush();
    };
  }, [draftBridge, saver, storageKey]);

  const picks = useMemo(() => createDraftPicks(draftBridge), [draftBridge]);
  const { comments: annotations } = useDraftAttachments(storageKey);

  // Sync any late text arrival into the text store so useComposerDraftValue notifies subscribers.
  useEffect(() => {
    const syncLateText = () => {
      const late = lateDraftUpdates.get(storageKey);
      if (late) text.write(scope, storageKey, late.text);
    };
    syncLateText();
    return subscribeLate(syncLateText);
  }, [scope, storageKey, subscribeLate, text]);

  // A reload, a closed tab or leaving the session keeps the last keystrokes.
  useEffect(() => {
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
        ...(held.scope === scope ? held : restoredDraft(scope, storageKey)),
        ...change,
      }));
    },
    [liveState, scope, storageKey],
  );
  const onValueChange = useCallback(
    (value: string) => {
      if (!liveState.isActive(scope)) return;
      pendingSubmissions.invalidate(storageKey);
      if (lateDraftUpdates.has(storageKey)) {
        const pending = lateDraftUpdates.get(storageKey);
        clearLateDraftUpdate(storageKey);
        if (pending && pending.references.length > 0) {
          patch({ references: pending.references });
        }
      }
      text.write(scope, storageKey, value);
      saver.save(storageKey, { text: value, references: liveState.references() });
    },
    [liveState, patch, saver, scope, storageKey, text],
  );
  const readValue = useCallback(
    () => lateDraftUpdates.get(storageKey)?.text ?? text.read(scope, storageKey),
    [scope, storageKey, text],
  );
  const onReferencesChange = useCallback(
    (references: readonly InlineReferenceSelection[]) => {
      if (!liveState.isActive(scope)) return;
      pendingSubmissions.invalidate(storageKey);
      clearLateDraftUpdate(storageKey);
      liveState.setReferences(references);
      saver.save(storageKey, { text: text.read(scope, storageKey), references });
      patch({ references });
    },
    [liveState, patch, saver, scope, storageKey, text],
  );
  const onAnnotationsChange = useCallback(
    (annotations: readonly CommentAttachment[]) => {
      if (!liveState.isActive(scope)) return;
      pendingSubmissions.invalidate(storageKey);
      changeDraftAttachments(storageKey, () => ({ comments: annotations }));
    },
    [liveState, scope, storageKey],
  );

  return useMemo(
    () => ({
      annotations,
      onAnnotationsChange,
      onReferencesChange,
      onValueChange,
      picks,
      readValue,
      references: effectiveReferences,
      subscribeValue: text.subscribe,
    }),
    [
      annotations,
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
