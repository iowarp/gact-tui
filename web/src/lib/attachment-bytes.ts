import type { CommentAttachment } from '@clio/core/v3';
import { nanoid } from 'nanoid';

/**
 * What only this window has of an attachment: the bytes of a file that is not uploaded yet,
 * and the pictures of a comment on a view. They are kept in the browser's own storage for
 * binary data, so they are there after CLIO is closed and opened again. A file the service
 * holds is not kept here: its prompt names it, and its bytes are read from the service.
 */

/** A larger file comes back only if its upload finished. */
export const KEPT_FILE_MAX_BYTES = 64 * 1024 * 1024;
/** Everything kept this way on this computer. */
const KEPT_TOTAL_MAX_BYTES = 512 * 1024 * 1024;
/** How long an unsent draft's bytes are kept. A saved prompt's are kept until it is deleted. */
const KEPT_DRAFT_MS = 30 * 24 * 60 * 60 * 1000;
/** A prompt is stored a moment after its bytes are; another window does not drop them meanwhile. */
const SETTLING_MS = 60_000;

const DATABASE = 'clio.composer-attachments.v1';
const BYTES = 'bytes';
const SIZES = 'sizes';

type Pictures = NonNullable<CommentAttachment['images']>;
interface Size {
  id: string;
  size: number;
  kept_at: number;
}
type Kept =
  | { id: string; content: ArrayBuffer; media_type: string; name: string }
  | { id: string; pictures: Pictures };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(BYTES, { keyPath: 'id' });
      // Sizes are read for the limit and the clean-up without reading every file.
      request.result.createObjectStore(SIZES, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Storage was refused.'));
    request.onblocked = () => reject(new Error('Storage is in use by another version.'));
  });
}

async function transact<T>(
  mode: IDBTransactionMode,
  work: (bytes: IDBObjectStore, sizes: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction([BYTES, SIZES], mode);
      const request = work(transaction.objectStore(BYTES), transaction.objectStore(SIZES));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error ?? new Error('Storage failed.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Storage is full.'));
    });
  } finally {
    db.close();
  }
}

/** Writes one after another, so two files never both take the last of the room. */
let writing: Promise<unknown> = Promise.resolve();

/** Whether it was kept: storage can be refused, or full. */
function keep(size: number, read: () => Promise<Kept>): Promise<boolean> {
  const kept = writing.then(async () => {
    if (size > KEPT_FILE_MAX_BYTES) return false;
    try {
      const sizes = await transact<Size[]>('readonly', (_bytes, rows) => rows.getAll());
      const total = sizes.reduce((sum, row) => sum + row.size, 0);
      if (total + size > KEPT_TOTAL_MAX_BYTES) return false;
      const content = await read();
      await transact('readwrite', (bytes, rows) => {
        bytes.put(content);
        return rows.put({ id: content.id, kept_at: Date.now(), size } satisfies Size);
      });
      return true;
    } catch {
      return false;
    }
  });
  writing = kept;
  return kept;
}

const isKept = (value: unknown): value is Kept => Boolean(value && typeof value === 'object');

async function kept(id: string): Promise<Kept | undefined> {
  // A write of it may still be under way.
  await writing;
  try {
    const row = await transact<unknown>('readonly', (bytes) => bytes.get(id));
    return isKept(row) ? row : undefined;
  } catch {
    return undefined;
  }
}

/** The files this window holds open, and the addresses their previews are drawn from. */
const files = new Map<string, File>();
const urls = new Map<string, string>();
const keeping = new Map<string, Promise<boolean>>();
const listeners = new Set<() => void>();
let version = 0;

export const fileBytesVersion = () => version;

export function subscribeFileBytes(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function hold(id: string, file: File): void {
  files.set(id, file);
  version += 1;
  for (const listener of listeners) listener();
}

/** Holds a file the person attached, and keeps it on this computer until it is uploaded. */
export function holdFile(id: string, file: File): void {
  hold(id, file);
  keeping.set(
    id,
    keep(file.size, async () => ({
      content: await file.arrayBuffer(),
      id,
      media_type: file.type,
      name: file.name,
    })),
  );
}

/** Holds a file read from the service, which keeps it. */
export function showFile(id: string, file: File): void {
  hold(id, file);
}

/** The file as this window has it now. */
export const heldFile = (id: string): File | undefined => files.get(id);

/** An address to draw a held file from; empty while only the service has it. */
export function heldFileUrl(id: string): string {
  const file = files.get(id);
  if (!file) return '';
  let url = urls.get(id);
  if (!url) {
    url = URL.createObjectURL(file);
    urls.set(id, url);
  }
  return url;
}

/** The file, from this window or from what an earlier one kept. */
export async function readFile(id: string): Promise<File | undefined> {
  const held = files.get(id);
  if (held) return held;
  const row = await kept(id);
  if (!row || !('content' in row)) return undefined;
  const file = new File([row.content], row.name, { type: row.media_type });
  hold(id, file);
  return file;
}

/** Whether a file this window holds is there after CLIO is closed. */
export const willKeepFile = (id: string): Promise<boolean> =>
  keeping.get(id) ?? Promise.resolve(false);

const pictureIds = new WeakMap<Pictures, string>();
const pictures = new Map<string, Pictures>();
const pictureKeeping = new Map<string, Promise<boolean>>();

/** The identity of a comment's pictures, which its prompt is stored with in their place. */
export function picturesId(images: CommentAttachment['images']): string | undefined {
  if (!images) return undefined;
  let id = pictureIds.get(images);
  if (!id && images.length) {
    id = nanoid();
    pictureIds.set(images, id);
  }
  return id;
}

/** Keeps a comment's pictures on this computer, once. */
export function keepPictures(images: CommentAttachment['images']): string | undefined {
  const id = picturesId(images);
  if (!images?.length || !id || pictureKeeping.has(id)) return id;
  pictures.set(id, images);
  const size = images.reduce((sum, { data }) => sum + data.length, 0);
  pictureKeeping.set(
    id,
    keep(size, () => Promise.resolve({ id, pictures: [...images] })),
  );
  return id;
}

/** Stands for a stored comment's pictures until they are read: `readPictures`. */
export function storedPictures(id: string): Pictures {
  const held = pictures.get(id);
  if (held) return held;
  const images: Pictures = [];
  pictureIds.set(images, id);
  return images;
}

/** A comment's pictures, or `undefined` when they are not kept any more. */
export async function readPictures(
  images: CommentAttachment['images'],
): Promise<Pictures | undefined> {
  if (!images || images.length) return images;
  const id = pictureIds.get(images);
  if (!id) return images;
  const held = pictures.get(id);
  if (held) return held;
  const row = await kept(id);
  if (!row || !('pictures' in row)) return undefined;
  pictures.set(id, row.pictures);
  pictureKeeping.set(id, Promise.resolve(true));
  pictureIds.set(row.pictures, id);
  return row.pictures;
}

/** What the prompts kept on this computer still need bytes for. */
export interface NeededBytes {
  /** Of every prompt: shown in a window, or still to be sent. */
  all: ReadonlySet<string>;
  /** Bytes only this computer has, of saved prompts and of unsent drafts. */
  saved: ReadonlySet<string>;
  drafts: ReadonlySet<string>;
}

/** Forgets the bytes no prompt needs any more: removed, sent, uploaded or too old. */
export async function forgetUnneededBytes(read: () => NeededBytes): Promise<void> {
  const { all } = read();
  for (const id of files.keys()) {
    if (all.has(id)) continue;
    const url = urls.get(id);
    if (url) URL.revokeObjectURL(url);
    urls.delete(id);
    files.delete(id);
    keeping.delete(id);
  }
  for (const id of pictures.keys()) {
    if (all.has(id)) continue;
    pictures.delete(id);
    pictureKeeping.delete(id);
  }
  await writing;
  try {
    const sizes = await transact<Size[]>('readonly', (_bytes, rows) => rows.getAll());
    const now = Date.now();
    const { drafts, saved } = read();
    const gone = sizes.filter(({ id, kept_at }) => {
      if (saved.has(id)) return false;
      return now - kept_at > (drafts.has(id) ? KEPT_DRAFT_MS : SETTLING_MS);
    });
    for (const { id } of gone)
      await transact('readwrite', (bytes, rows) => {
        bytes.delete(id);
        return rows.delete(id);
      });
  } catch {
    // Storage that cannot be opened holds nothing to forget.
  }
}
