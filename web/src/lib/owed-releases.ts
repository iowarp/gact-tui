import { nanoid } from 'nanoid';
import { readComments, readFiles, storedComments } from './composer-attachments';
import { wordsPrompt, type ComposerPrompt } from './composer-prompt';

/**
 * What a prompt that is no longer kept had added to a workspace, and still has to be taken
 * back from it. It is written down before it is done, so a window that closes, or a service
 * that does not answer, only delays it to the next start.
 */
export interface OwedRelease {
  id: string;
  /** The connection and workspace of the prompt. */
  origin: string;
  /** Not before then: the person can still put the prompt back. */
  due_at: number;
  prompt: ComposerPrompt;
}

/** Longer than Undo is offered for. */
const UNDO_MS = 60_000;
const STORAGE_KEY = 'clio.owed-releases.v1';
/** Storage may refuse the list; this window then still does its own. */
let held: readonly OwedRelease[] = [];

export function owedReleases(): readonly OwedRelease[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(stored)) return held;
    held = (stored as Record<string, unknown>[]).map((row) => ({
      due_at: Number(row.due_at),
      id: String(row.id),
      origin: String(row.origin),
      prompt: {
        ...wordsPrompt(''),
        comments: readComments(row.comments),
        files: readFiles(row.files),
        references: Array.isArray(row.references)
          ? (row.references as ComposerPrompt['references'])
          : [],
      },
    }));
  } catch {
    // Storage is closed, or this was not written here: what this window knows stands.
  }
  return held;
}

function write(rows: readonly OwedRelease[]): void {
  held = rows;
  try {
    if (rows.length)
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(
          rows.map(({ prompt, ...row }) => ({
            ...row,
            comments: storedComments(prompt.comments),
            files: prompt.files,
            references: prompt.references,
          })),
        ),
      );
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Kept by this window.
  }
}

/** Writes down a release; `undoable` while the person can still put the prompt back. */
export function oweRelease(prompt: ComposerPrompt, origin: string, undoable = false): string {
  const id = nanoid();
  const due_at = undoable ? Date.now() + UNDO_MS : 0;
  write([...owedReleases(), { due_at, id, origin, prompt }]);
  return id;
}

/** The release is done, or the prompt was put back. */
export const forgetRelease = (id: string): void =>
  write(owedReleases().filter((row) => row.id !== id));

/** The prompt will not be put back: its release is due. */
export const settleRelease = (id: string): void =>
  write(owedReleases().map((row) => (row.id === id ? { ...row, due_at: 0 } : row)));

/** Deleted prompts that can still be put back: what they carry is not taken away yet. */
export const undoablePrompts = (): ComposerPrompt[] =>
  owedReleases()
    .filter(({ due_at }) => due_at > Date.now())
    .map(({ prompt }) => prompt);
