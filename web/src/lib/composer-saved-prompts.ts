import { useSyncExternalStore } from 'react';
import { emptyPrompt, samePrompt, type ComposerPrompt } from './composer-prompt';
import { withReferenceMentions } from './composer-reference-domain';

/**
 * A prompt the person put aside with Ctrl+S (⌘S on a Mac). It is theirs, not the
 * conversation's: every conversation offers it, and it stays until they delete it.
 */
export interface SavedPrompt extends ComposerPrompt {
  id: string;
  saved_at: string;
  /** The connection and workspace it was written in, where its references mean something. */
  origin: string;
}

/** Kept on this computer with the person's other interface choices, newest first. */
const STORAGE_KEY = 'clio.saved-prompts.v1';
const listeners = new Set<() => void>();
let held: { raw: string | null; prompts: readonly SavedPrompt[] } = { raw: null, prompts: [] };

function isSavedPrompt(value: unknown): value is SavedPrompt {
  if (!value || typeof value !== 'object') return false;
  const { id, origin, references, saved_at, text } = value as Partial<SavedPrompt>;
  return (
    typeof id === 'string' &&
    typeof text === 'string' &&
    typeof saved_at === 'string' &&
    typeof origin === 'string' &&
    Array.isArray(references)
  );
}

/** Reads what is stored now, so two windows never write over each other's prompts. */
function read(): readonly SavedPrompt[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return held.prompts;
  }
  if (raw === held.raw) return held.prompts;
  let prompts: readonly SavedPrompt[] = [];
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(parsed)) prompts = parsed.filter(isSavedPrompt);
  } catch {
    // Not written by CLIO: nothing of the person's is in it.
  }
  held = { raw, prompts };
  return prompts;
}

/** Whether it was stored; a full or closed storage keeps what was there. */
function write(prompts: readonly SavedPrompt[]): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prompts));
  } catch {
    return false;
  }
  for (const listener of listeners) listener();
  return true;
}

/** Saves a prompt as the newest; the same prompt saved again moves up instead of repeating. */
export function savePrompt(prompt: ComposerPrompt, origin: string): boolean {
  if (emptyPrompt(prompt)) return false;
  const saved: SavedPrompt = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    origin,
    references: prompt.references,
    saved_at: new Date().toISOString(),
    text: prompt.text,
  };
  return write([
    saved,
    ...read().filter((item) => item.origin !== origin || !samePrompt(item, prompt)),
  ]);
}

/** Deletes a saved prompt, and returns how to put it back where it was. */
export function deleteSavedPrompt(id: string): (() => void) | undefined {
  const prompts = read();
  const at = prompts.findIndex((item) => item.id === id);
  if (at < 0 || !write(prompts.filter((item) => item.id !== id))) return undefined;
  const [removed] = prompts.slice(at, at + 1);
  return () => {
    const now = read().filter((item) => item.id !== id);
    write([...now.slice(0, at), removed!, ...now.slice(at)]);
  };
}

/**
 * A saved prompt for the composer at `origin`. Its references are of the workspace it was
 * written in; anywhere else each stays in the text as its `@name`.
 */
export function savedPromptAt(prompt: SavedPrompt, origin: string): ComposerPrompt {
  if (prompt.origin === origin) return { text: prompt.text, references: prompt.references };
  return { text: withReferenceMentions(prompt.text, prompt.references), references: [] };
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useSavedPrompts(): readonly SavedPrompt[] {
  return useSyncExternalStore(subscribe, read, read);
}
