import { useSyncExternalStore } from 'react';
import { readComments, readFiles, storedComments } from './composer-attachments';
import { emptyPrompt, samePrompt, type ComposerPrompt } from './composer-prompt';
import { forgetRelease, oweRelease, settleRelease, undoablePrompts } from './owed-releases';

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

function parsePrompt(value: unknown): SavedPrompt[] {
  if (!value || typeof value !== 'object') return [];
  const { comments, files, id, origin, references, saved_at, text } = value as Record<
    keyof SavedPrompt,
    unknown
  >;
  if (
    typeof id !== 'string' ||
    typeof text !== 'string' ||
    typeof saved_at !== 'string' ||
    typeof origin !== 'string' ||
    !Array.isArray(references)
  )
    return [];
  return [
    {
      comments: readComments(comments),
      files: readFiles(files),
      id,
      origin,
      references: references as SavedPrompt['references'],
      saved_at,
      text,
    },
  ];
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
    if (Array.isArray(parsed)) prompts = parsed.flatMap(parsePrompt);
  } catch {
    // Not written by CLIO: nothing of the person's is in it.
  }
  held = { raw, prompts };
  return prompts;
}

/** Whether it was stored; a full or closed storage keeps what was there. */
function write(prompts: readonly SavedPrompt[]): boolean {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        prompts.map((prompt) => ({ ...prompt, comments: storedComments(prompt.comments) })),
      ),
    );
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
    comments: prompt.comments,
    files: prompt.files,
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

/**
 * Deletes a saved prompt, and returns how to put it back where it was and how to say that it
 * will not be. What it had added to its workspace is owed from the start.
 */
export function deleteSavedPrompt(
  id: string,
): { putBack: () => void; settle: () => void } | undefined {
  const prompts = read();
  const at = prompts.findIndex((item) => item.id === id);
  const removed = prompts[at];
  if (!removed) return undefined;
  const owed = oweRelease(removed, removed.origin, true);
  if (!write(prompts.filter((item) => item.id !== id))) {
    forgetRelease(owed);
    return undefined;
  }
  return {
    putBack: () => {
      const now = read().filter((item) => item.id !== id);
      write([...now.slice(0, at), removed, ...now.slice(at)]);
      forgetRelease(owed);
    },
    settle: () => settleRelease(owed),
  };
}

/** The prompts whose attachments are still wanted. */
export const wantedPrompts = (): readonly ComposerPrompt[] => [...read(), ...undoablePrompts()];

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
