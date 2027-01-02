import { TransportError, type CommentAttachment, type ConnectedSourceState } from '@clio/core/v3';
import { useSyncExternalStore } from 'react';
import type { SourceDownloadSelection } from '@/components/clio/source-download-selection';
import type { InlineReferenceSelection } from './composer-reference-domain';
import { keepPictures, picturesId, storedPictures } from './attachment-bytes';

/**
 * What waits in a message box beside its words: files, comments on views and documents, and
 * folders still being prepared. Each is kept as the smallest true thing: the name of what the
 * service holds, and the bytes only where this window alone has them (`attachment-bytes`).
 */

/** A file attached to a prompt, wherever the prompt goes. */
export interface KeptFile {
  id: string;
  name: string;
  media_type: string;
  size?: number;
  /** The connection and workspace it is uploaded to. */
  origin: string;
  /** The upload this prompt started, which it can take back while unsent. */
  upload_id?: string;
  /** The uploaded file the service holds. */
  resource?: { id: string; revision: string };
  /** Where the service holds it, for a prompt taken to another workspace. */
  from?: { origin: string; resource_id: string; upload_id?: string };
}

/** A folder or connected file still being downloaded or indexed for the message. */
export interface PendingDownload {
  source: ConnectedSourceState;
  operationId: string;
  selection?: SourceDownloadSelection;
}

export interface DraftAttachments {
  files: readonly KeptFile[];
  comments: readonly CommentAttachment[];
  downloads: readonly PendingDownload[];
  /** What of the draft did not come back as it was, until the person puts it away. */
  notes: readonly string[];
}

/** A comment as this computer stores it: its pictures are kept beside it, by their id. */
export type StoredComment = Omit<CommentAttachment, 'images'> & { pictures?: string };

/** The workspace an origin names on this connection, if it is on it. */
export function workspaceOf(origin: string, connection: string): string | undefined {
  return origin.startsWith(`${connection}:`) ? origin.slice(connection.length + 1) : undefined;
}

export function storedComments(comments: readonly CommentAttachment[]): StoredComment[] {
  return comments.map(({ images, ...comment }) => {
    const pictures = keepPictures(images);
    return pictures ? { ...comment, pictures } : comment;
  });
}

function isComment(value: unknown): value is StoredComment {
  const comment = value as Partial<StoredComment> | null;
  return Boolean(comment && typeof comment.kind === 'string' && Array.isArray(comment.marks));
}

export function readComments(stored: unknown): CommentAttachment[] {
  if (!Array.isArray(stored)) return [];
  return stored
    .filter(isComment)
    .map(({ pictures, ...comment }) =>
      pictures ? { ...comment, images: storedPictures(pictures) } : comment,
    );
}

export function readFiles(stored: unknown): KeptFile[] {
  if (!Array.isArray(stored)) return [];
  return stored.filter((value): value is KeptFile => {
    const file = value as Partial<KeptFile> | null;
    return Boolean(
      file &&
        typeof file.id === 'string' &&
        typeof file.name === 'string' &&
        typeof file.origin === 'string',
    );
  });
}

/** Whether two prompts carry the same comments, by what they say and what they show. */
export function sameComments(
  left: readonly CommentAttachment[],
  right: readonly CommentAttachment[],
): boolean {
  const said = (comments: readonly CommentAttachment[]) =>
    JSON.stringify(
      comments.map(({ images, kind, marks, title }) => [kind, title, marks, picturesId(images)]),
    );
  return left === right || said(left) === said(right);
}

/** Where a draft's words are kept (`composerDraftStorageKey`), and what is attached to them. */
export const DRAFT_PREFIX = 'clio:composer-draft:';
const PREFIX = 'clio:composer-draft-attachments:';
const EMPTY: DraftAttachments = { comments: [], downloads: [], files: [], notes: [] };
/** What the drafts of this window hold; storage may refuse them, and they are here still. */
const drafts = new Map<string, DraftAttachments>();
const listeners = new Set<() => void>();

const isEmpty = ({ comments, downloads, files, notes }: DraftAttachments) =>
  comments.length + downloads.length + files.length + notes.length === 0;

function parseDraft(raw: string | null): DraftAttachments {
  try {
    const stored = JSON.parse(raw ?? 'null') as Record<string, unknown> | null;
    if (!stored) return EMPTY;
    return {
      comments: readComments(stored.comments),
      downloads: Array.isArray(stored.downloads) ? (stored.downloads as PendingDownload[]) : [],
      files: readFiles(stored.files),
      notes: Array.isArray(stored.notes) ? stored.notes.map(String) : [],
    };
  } catch {
    // Not written by CLIO: nothing of the person's is in it.
    return EMPTY;
  }
}

/** What is attached to the draft stored under `key` (`composerDraftStorageKey`). */
export function readDraftAttachments(key: string): DraftAttachments {
  let held = drafts.get(key);
  if (!held) {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(PREFIX + key);
    } catch {
      // Private browsing can deny storage; the draft in this window still works.
    }
    held = parseDraft(raw);
    drafts.set(key, held);
  }
  return held;
}

export function changeDraftAttachments(
  key: string,
  change: (held: DraftAttachments) => Partial<DraftAttachments>,
): void {
  const held = readDraftAttachments(key);
  const next = { ...held, ...change(held) };
  drafts.set(key, next);
  const stored = { ...next, comments: storedComments(next.comments) };
  try {
    if (isEmpty(next)) window.localStorage.removeItem(PREFIX + key);
    else window.localStorage.setItem(PREFIX + key, JSON.stringify(stored));
  } catch {
    // The window keeps what storage refused.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const noAttachments = () => EMPTY;

export function useDraftAttachments(key: string | undefined): DraftAttachments {
  const read = key === undefined ? noAttachments : () => readDraftAttachments(key);
  return useSyncExternalStore(subscribe, read, read);
}

/** What every unsent draft on this computer holds, except the one stored under `except`. */
export function everyDraftAttachments(except?: string): DraftAttachments[] {
  const found = new Map<string, DraftAttachments>();
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(PREFIX))
        found.set(key.slice(PREFIX.length), parseDraft(window.localStorage.getItem(key)));
    }
  } catch {
    // Only this window's own are known.
  }
  for (const [key, held] of drafts) found.set(key, held);
  if (except !== undefined) found.delete(except);
  return [...found.values()];
}

/** Every unsent draft's references, except of the one stored under `except`. */
export function everyDraftReferences(except?: string): (readonly InlineReferenceSelection[])[] {
  const found: (readonly InlineReferenceSelection[])[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(DRAFT_PREFIX) || key === except) continue;
      const draft = JSON.parse(window.localStorage.getItem(key) ?? 'null') as {
        references?: unknown;
      } | null;
      if (Array.isArray(draft?.references))
        found.push(draft.references as InlineReferenceSelection[]);
    }
  } catch {
    // Only the saved prompts are known.
  }
  return found;
}

/** The service answered that there is no such thing, or none for this person. */
export const isGone = (error: unknown): boolean =>
  error instanceof TransportError && [403, 404, 410].includes(error.status ?? 0);
