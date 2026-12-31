import {
  toolInvocationSchema,
  type PendingInteraction,
  type SavedView,
  type SessionReviewSnapshot,
  type ToolInvocation,
  type UnsavedView,
} from '@clio/core/v3';
import type { ArchiveTranscriptView } from './archive-conversation';
import type { ArchiveFileInventory } from './archive-file-reference';
import type { ArchiveRelationship } from './archive-orchestration-model';
import type { RecordedPart, RecordedTool, SavedToolOutput } from './archive-timeline';

export function outputKey(path: string): string {
  const key = path.replace(/^\\\\\?\\/, '').replaceAll('\\', '/');
  return /^[a-z]:/i.test(key) ? key.toLowerCase() : key;
}

export interface ArchiveRecordedResponse {
  status?: number;
  json?: unknown;
  bytes?: string;
  artifact?: string;
  embedded?: string;
  piece_json?: string;
  piece_bytes?: string;
  total?: number;
  count?: number;
  error?: { message: string; status?: number; code?: string; details?: unknown };
  same_as?: string;
}

export interface ArchiveManifest extends ArchiveFileInventory {
  mode: string;
  omissions: unknown[];
  files: { archive_path: string; bytes: number; source_path?: string }[];
  artifacts: {
    artifact_id: string;
    name: string;
    archive_path?: string | null;
    path?: string;
  }[];
  workspace_folders?: { source_path: string; archive_path: string }[];
  tool_output_files?: SavedToolOutput[];
}

export interface ArchiveSessionInfo {
  id: string;
  title: string;
  created_at?: string;
  workspace_id?: string;
  metadata?: Record<string, unknown>;
}

export interface ArchiveSkillRecord {
  event_id: string;
  skill_id?: string;
  file?: string;
  content?: string;
}

export interface ArchiveSessionRecord {
  session: ArchiveSessionInfo;
  workspace?: Record<string, unknown>;
  relationship?: ArchiveRelationship;
  context_files?: unknown[];
  messages: { id: string; role: string; created_at?: string; parts: RecordedPart[] }[];
  tool_records: RecordedTool[];
  semantic_events?: Record<string, unknown>[];
  loaded_skills: ArchiveSkillRecord[];
  interactions?: PendingInteraction[];
  recording: unknown;
}

export interface ArchiveSessionPieceEntry {
  index: number;
  session: ArchiveSessionInfo;
  workspace?: Record<string, unknown>;
  relationship?: ArchiveRelationship;
  recording: { source: string; issues: { reason: string; [key: string]: unknown }[] } | null;
  counts: {
    messages: number;
    tool_records: number;
    semantic_events: number;
    loaded_skills: number;
  };
  view_piece: string;
  raw_meta_piece: string;
}

export interface ArchiveSpilledOutputPiece {
  piece: string;
  bytes: number;
  chars?: number;
  encoding: 'utf8' | 'bytes';
}

export interface ArchiveSnapshot {
  responses: Record<string, ArchiveRecordedResponse>;
  sessions?: Record<string, unknown[] | { surfaces?: unknown[]; degradations?: unknown[] }>;
  tables?: Record<
    string,
    Record<string, unknown> | Record<string, unknown>[] | { piece_json: string }
  >;
  failures?: {
    path?: string;
    message?: string;
    key?: string;
    session_id?: string;
    reason?: string;
  }[];
  tool_output_text?: Record<string, string>;
  views?: ArchiveSavedView[];
  unsaved_views?: UnsavedView[];
}

/** A plugin's view with the page the server added: its files, each in a piece. */
export interface ArchiveSavedView extends SavedView {
  entry: string;
  page: { path: string; type: string; piece: string }[];
}

export interface ArchivePiecesIndex {
  format: 'clio.archive-pieces.v1';
  version: string;
  export_schema: string;
  mode: 'transcript' | 'effects' | 'full';
  exported_at?: string;
  transforms?: unknown[];
  in_study: boolean;
  science_log_piece?: string | null;
  manifest: ArchiveManifest;
  totals: {
    sessions: number;
    messages: number;
    tool_records: number;
    semantic_events: number;
    loaded_skills: number;
  };
  sessions: ArchiveSessionPieceEntry[];
  spawn_tools: Record<string, ToolInvocation[]>;
  tool_body_pieces: Record<string, Record<string, string>>;
  spilled_output_pieces: Record<string, ArchiveSpilledOutputPiece>;
  embedded_tool_outputs: Record<string, unknown>;
  snapshot: ArchiveSnapshot;
}

export interface ArchiveRawToolSummary {
  index: number;
  call_id?: string;
  tool?: string;
  status?: string;
  error?: string;
  piece: string;
}

export interface ArchiveRawSessionMeta {
  session: ArchiveSessionInfo;
  workspace?: Record<string, unknown>;
  relationship?: ArchiveRelationship;
  context_files?: unknown[];
  messages: unknown[];
  loaded_skills: ArchiveSkillRecord[];
  interactions?: PendingInteraction[];
  recording: ArchiveSessionRecord['recording'];
  tool_record_summaries: ArchiveRawToolSummary[];
  tool_record_pieces: string[];
  semantic_event_pieces: string[];
}

export interface LegacyArchiveData {
  transcript_views: Record<string, ArchiveTranscriptView>;
  transcript: ArchiveSessionRecord & { children: ArchiveSessionRecord[]; exported_at: string };
  manifest: ArchiveManifest;
  /** Made before plugin views were in an export. */
  snapshot: Omit<SessionReviewSnapshot, 'views' | 'unsaved_views'> & {
    tool_output_text?: Record<string, string>;
  };
}

export interface ArchivePieceStore {
  readonly format: 'pieces' | 'legacy';
  readonly isPiecewise: boolean;
  readonly index: ArchivePiecesIndex;
  readonly snapshot: ArchiveSnapshot;
  readonly sessions: readonly ArchiveSessionPieceEntry[];
  sessionEntry(sessionId: string): ArchiveSessionPieceEntry | undefined;
  getLoadedView(sessionId: string): ArchiveTranscriptView | undefined;
  initialViewsForSpawnIndex(): Readonly<Record<string, ArchiveTranscriptView>>;
  loadSessionView(sessionId: string): Promise<ArchiveTranscriptView>;
  loadRawSessionMeta(sessionId: string): Promise<ArchiveRawSessionMeta>;
  loadRawToolBucket(pieceId: string): Promise<RecordedTool[]>;
  loadSemanticEventBucket(pieceId: string): Promise<Record<string, unknown>[]>;
  loadToolBodies(
    sessionId: string,
    ids: readonly string[],
  ): Promise<{ tools: ToolInvocation[]; missing: string[] }>;
  loadSpilledOutput(sourcePath: string): Promise<string | undefined>;
  loadSpilledBytes(sourcePath: string): Promise<Uint8Array | undefined>;
  hasSpilledOutput(sourcePath: string): boolean;
  loadJsonPiece<T = unknown>(pieceId: string): Promise<T>;
  loadBytesPiece(pieceId: string): Promise<Uint8Array>;
  loadTextPiece(pieceId: string): Promise<string>;
  loadScienceLog(): Promise<unknown | undefined>;
  readonly legacyTranscript?: unknown;
}

/** Read a session's recorded surfaces from either legacy arrays or piece-index objects. */
export function snapshotSessionSurfaces(
  snapshot: ArchiveSnapshot | SessionReviewSnapshot,
  sessionId: string,
): unknown[] {
  const entry = snapshot.sessions?.[sessionId];
  if (!entry) return [];
  if (Array.isArray(entry)) return entry;
  return Array.isArray(entry.surfaces) ? entry.surfaces : [];
}

/**
 * Resolve the active surfaces for an archived session.
 *
 * Scoped archives record `GET /v1/sessions/{sid}/a2ui/surfaces?scope=active`
 * with `{ scope: 'active', surfaces }`. Legacy unscoped archives captured raw
 * durable `/a2ui/surfaces` rows (omitting `scope: 'active'`), which may carry
 * discarded surfaces or rolled-back edits on kept IDs; for those archives,
 * prefer `viewSurfaces` (already projected on the active branch by `export-review`).
 */
export function resolveArchiveSessionSurfaces(
  snapshot: ArchiveSnapshot | SessionReviewSnapshot,
  sessionId: string,
  viewSurfaces?: readonly unknown[],
): unknown[] {
  const encoded = encodeURIComponent(sessionId);
  const activeEntry = snapshot.responses[`GET /v1/sessions/${encoded}/a2ui/surfaces?scope=active`];
  const unscopedEntry = snapshot.responses[`GET /v1/sessions/${encoded}/a2ui/surfaces`];
  for (const candidate of [activeEntry?.json, unscopedEntry?.json]) {
    if (
      typeof candidate === 'object' &&
      candidate !== null &&
      (candidate as { scope?: unknown }).scope === 'active' &&
      Array.isArray((candidate as { surfaces?: unknown }).surfaces)
    ) {
      return (candidate as { surfaces: unknown[] }).surfaces;
    }
  }
  const sessionEntry = snapshot.sessions?.[sessionId];
  if (
    sessionEntry &&
    !Array.isArray(sessionEntry) &&
    (sessionEntry as { scope?: unknown }).scope === 'active' &&
    Array.isArray(sessionEntry.surfaces)
  ) {
    return sessionEntry.surfaces;
  }
  // Without an explicit `scope: 'active'` capture, rely on the active-branch
  // `export-review` view (including when it is explicitly `[]` because every
  // widget was rewound/discarded), and fail closed when no active view is
  // loaded rather than resurrecting raw durable `snapshot.sessions` rows.
  return viewSurfaces !== undefined ? [...viewSurfaces] : [];
}

/** Check whether a table entry is a deferred piece pointer rather than inline data. */
export function isPieceJsonPointer(value: unknown): value is { piece_json: string } {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>)['piece_json'] === 'string'
  );
}

const BASE64_CHUNK_CHARS = 65_536;
const BLOB_CACHE_MAX_ENTRIES = 24;
const BLOB_CACHE_MAX_CHARS = 32 * 1024 * 1024;
const VIEW_CACHE_MAX_ENTRIES = 12;
const JSON_PIECE_CACHE_MAX_ENTRIES = 24;
const BYTES_PIECE_CACHE_MAX_ENTRIES = 16;
const TOOL_BUCKET_CACHE_MAX_ENTRIES = 16;
const RAW_META_CACHE_MAX_ENTRIES = 8;
const RAW_BUCKET_CACHE_MAX_ENTRIES = 12;

function decodeBase64Chunk(chunk: string): Uint8Array<ArrayBuffer> {
  const binary = atob(chunk);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decode a base64 string into a byte stream in 64 KiB chunks so large payloads
 * never materialize an intermediate multi-megabyte binary string via `atob`.
 */
export function streamBase64Bytes(rawBase64: string): ReadableStream<Uint8Array<ArrayBuffer>> {
  let offset = 0;
  let carry = '';
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      while (offset < rawBase64.length) {
        const rawSlice = rawBase64.slice(offset, offset + BASE64_CHUNK_CHARS);
        offset += BASE64_CHUNK_CHARS;
        const cleaned = /\s/u.test(rawSlice) ? rawSlice.replace(/\s+/gu, '') : rawSlice;
        const combined = carry + cleaned;
        const alignedLength = combined.length - (combined.length % 4);
        carry = combined.slice(alignedLength);
        if (alignedLength > 0) {
          controller.enqueue(decodeBase64Chunk(combined.slice(0, alignedLength)));
          return;
        }
      }
      if (carry.length > 0) {
        const finalChunk = carry;
        carry = '';
        controller.enqueue(decodeBase64Chunk(finalChunk));
        return;
      }
      controller.close();
    },
  });
}

/** Stream-decode a base64-encoded gzip payload via `DecompressionStream('gzip')`. */
export function streamBase64Gzip(rawBase64: string): ReadableStream<Uint8Array> {
  return streamBase64Bytes(rawBase64).pipeThrough(new DecompressionStream('gzip'));
}

export async function decodeBase64GzipText(rawBase64: string): Promise<string> {
  return new Response(streamBase64Gzip(rawBase64)).text();
}

export async function decodeBase64GzipJson<T = unknown>(rawBase64: string): Promise<T> {
  return (await new Response(streamBase64Gzip(rawBase64)).json()) as T;
}

export async function decodeBase64GzipBytes(rawBase64: string): Promise<Uint8Array> {
  return new Uint8Array(await new Response(streamBase64Gzip(rawBase64)).arrayBuffer());
}

export async function decodeBase64BytesStreaming(rawBase64: string): Promise<Uint8Array> {
  return new Uint8Array(await new Response(streamBase64Bytes(rawBase64)).arrayBuffer());
}

class BoundedLruCache<K, V> {
  private readonly entries = new Map<K, { value: V; weight: number }>();
  private totalWeight = 0;

  public constructor(
    private readonly maxEntries: number,
    private readonly maxWeight = Number.POSITIVE_INFINITY,
  ) {}

  public get(key: K): V | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  public set(key: K, value: V, weight = 1): void {
    const existing = this.entries.get(key);
    if (existing) {
      this.totalWeight -= existing.weight;
      this.entries.delete(key);
    }
    this.entries.set(key, { value, weight });
    this.totalWeight += weight;
    while (
      this.entries.size > this.maxEntries ||
      (this.entries.size > 1 && this.totalWeight > this.maxWeight)
    ) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      const removed = this.entries.get(oldest);
      this.entries.delete(oldest);
      if (removed) this.totalWeight -= removed.weight;
    }
  }

  public snapshotEntries(): [K, V][] {
    return [...this.entries.entries()].map(([key, entry]) => [key, entry.value]);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isBlobEnvelope(
  value: Record<string, unknown>,
): value is { __clio_blob__: string; kind?: string; chars?: number } {
  return typeof value['__clio_blob__'] === 'string';
}

function isEscapedEnvelope(
  value: Record<string, unknown>,
): value is { __clio_escaped__: Record<string, unknown> } {
  return '__clio_escaped__' in value && isPlainObject(value['__clio_escaped__']);
}

/**
 * Hydrate `{ "__clio_blob__": id, "kind": "utf8" }` references and unwrap
 * `{ "__clio_escaped__": inner }` bijection envelopes inside a decoded JSON piece.
 */
export async function hydratePieceBlobs<T>(
  value: T,
  decodeText: (blobId: string) => Promise<string>,
): Promise<T> {
  const blobIds = new Set<string>();
  let hasEnvelope = false;

  const collect = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) collect(item);
      return;
    }
    if (!isPlainObject(node)) return;
    if (isBlobEnvelope(node)) {
      hasEnvelope = true;
      blobIds.add(node.__clio_blob__);
      return;
    }
    if (isEscapedEnvelope(node)) {
      hasEnvelope = true;
      for (const item of Object.values(node.__clio_escaped__)) collect(item);
      return;
    }
    for (const item of Object.values(node)) collect(item);
  };

  collect(value);
  if (!hasEnvelope) return value;

  const resolved = new Map<string, string>();
  await Promise.all(
    [...blobIds].map(async (blobId) => {
      resolved.set(blobId, await decodeText(blobId));
    }),
  );

  const substitute = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(substitute);
    if (!isPlainObject(node)) return node;
    if (isBlobEnvelope(node)) return resolved.get(node.__clio_blob__) ?? '';
    if (isEscapedEnvelope(node)) {
      const unwrapped: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(node.__clio_escaped__)) {
        unwrapped[key] = substitute(item);
      }
      return unwrapped;
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(node)) {
      out[key] = substitute(item);
    }
    return out;
  };

  return substitute(value) as T;
}

/** Read an inert `<script type="application/octet-stream" id="clio-piece-{id}">` element. */
export function readPieceElement(pieceId: string): string | null {
  if (typeof document === 'undefined') return null;
  const byId = document.getElementById(`clio-piece-${pieceId}`);
  if (byId?.textContent) return byId.textContent;
  const byAttr = document.querySelector(`script[data-clio-piece="${CSS.escape(pieceId)}"]`);
  return byAttr?.textContent ?? null;
}

export function hasArchivePieces(): boolean {
  return readPieceElement('archive-index') !== null;
}

function normalizeSpilledLookup(
  pieces: Record<string, ArchiveSpilledOutputPiece>,
): Map<string, ArchiveSpilledOutputPiece> {
  const map = new Map<string, ArchiveSpilledOutputPiece>();
  for (const [path, descriptor] of Object.entries(pieces)) {
    map.set(outputKey(path), descriptor);
  }
  return map;
}

function normalizeInlineToolOutputText(
  textMap: Record<string, string> | undefined,
  files: readonly SavedToolOutput[] | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [path, text] of Object.entries(textMap ?? {})) {
    map.set(outputKey(path), text);
  }
  for (const item of files ?? []) {
    if (item.text !== undefined) map.set(outputKey(item.source_path), item.text);
  }
  return map;
}

function extractBucketTools(bucket: unknown): ReadonlyMap<string, ToolInvocation> {
  const map = new Map<string, ToolInvocation>();
  if (Array.isArray(bucket)) {
    for (const item of bucket) {
      const parsed = toolInvocationSchema.safeParse(item);
      if (parsed.success) map.set(parsed.data.id, parsed.data);
    }
    return map;
  }
  if (isPlainObject(bucket)) {
    for (const [key, item] of Object.entries(bucket)) {
      const parsed = toolInvocationSchema.safeParse(item);
      if (parsed.success) map.set(parsed.data.id || key, parsed.data);
    }
  }
  return map;
}

/**
 * Create a streaming piece-backed archive store from `#clio-piece-archive-index`.
 * Decodes only the boot index here; session views, tool bodies, raw records and
 * spilled outputs stream on demand.
 */
export async function createPiecesArchiveStore(
  readPiece: (pieceId: string) => string | null = readPieceElement,
): Promise<ArchivePieceStore> {
  const rawIndex = readPiece('archive-index');
  if (!rawIndex) throw new Error('The archive index piece is missing.');

  const inFlight = new Map<string, Promise<unknown>>();
  const blobCache = new BoundedLruCache<string, string>(
    BLOB_CACHE_MAX_ENTRIES,
    BLOB_CACHE_MAX_CHARS,
  );
  let rootViewPinned: { sessionId: string; view: ArchiveTranscriptView } | undefined;
  const childViewCache = new BoundedLruCache<string, ArchiveTranscriptView>(VIEW_CACHE_MAX_ENTRIES);
  const jsonPieceCache = new BoundedLruCache<string, unknown>(JSON_PIECE_CACHE_MAX_ENTRIES);
  const bytesPieceCache = new BoundedLruCache<string, Uint8Array>(BYTES_PIECE_CACHE_MAX_ENTRIES);
  const toolBodyBuckets = new BoundedLruCache<string, ReadonlyMap<string, ToolInvocation>>(
    TOOL_BUCKET_CACHE_MAX_ENTRIES,
  );
  const rawMetaCache = new BoundedLruCache<string, ArchiveRawSessionMeta>(
    RAW_META_CACHE_MAX_ENTRIES,
  );
  const rawToolBuckets = new BoundedLruCache<string, RecordedTool[]>(RAW_BUCKET_CACHE_MAX_ENTRIES);
  const rawEventBuckets = new BoundedLruCache<string, Record<string, unknown>[]>(
    RAW_BUCKET_CACHE_MAX_ENTRIES,
  );

  const dedupe = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const existing = inFlight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const promise = load().finally(() => {
      inFlight.delete(key);
    });
    inFlight.set(key, promise);
    return promise;
  };

  const requirePiece = (pieceId: string): string => {
    const encoded = readPiece(pieceId);
    if (!encoded) throw new Error(`Archive piece "${pieceId}" is missing.`);
    return encoded;
  };

  const loadBlobText = (blobId: string): Promise<string> => {
    const cached = blobCache.get(blobId);
    if (cached !== undefined) return Promise.resolve(cached);
    return dedupe(`blob:${blobId}`, async () => {
      const text = await decodeBase64GzipText(requirePiece(blobId));
      blobCache.set(blobId, text, text.length || 1);
      return text;
    });
  };

  const loadJsonPiece = <T = unknown>(pieceId: string): Promise<T> => {
    const cached = jsonPieceCache.get(pieceId);
    if (cached !== undefined) return Promise.resolve(cached as T);
    return dedupe(`json:${pieceId}`, async () => {
      const parsed = await decodeBase64GzipJson<T>(requirePiece(pieceId));
      const hydrated = await hydratePieceBlobs(parsed, loadBlobText);
      jsonPieceCache.set(pieceId, hydrated);
      return hydrated;
    });
  };

  const loadBytesPiece = (pieceId: string): Promise<Uint8Array> => {
    const cached = bytesPieceCache.get(pieceId);
    if (cached !== undefined) return Promise.resolve(cached);
    return dedupe(`bytes:${pieceId}`, async () => {
      const bytes = await decodeBase64GzipBytes(requirePiece(pieceId));
      bytesPieceCache.set(pieceId, bytes);
      return bytes;
    });
  };

  const parsedIndex = await decodeBase64GzipJson<ArchivePiecesIndex>(rawIndex);
  const index = await hydratePieceBlobs(parsedIndex, loadBlobText);
  const rootSessionId = index.sessions[0]?.session.id;
  const sessionsById = new Map<string, ArchiveSessionPieceEntry>(
    index.sessions.map((entry) => [entry.session.id, entry] as const),
  );
  const spilledByKey = normalizeSpilledLookup(index.spilled_output_pieces ?? {});
  const inlineTextByKey = normalizeInlineToolOutputText(
    index.snapshot.tool_output_text,
    index.manifest.tool_output_files,
  );

  const getLoadedView = (sessionId: string): ArchiveTranscriptView | undefined => {
    if (rootViewPinned?.sessionId === sessionId) return rootViewPinned.view;
    return childViewCache.get(sessionId);
  };

  const loadSessionView = (sessionId: string): Promise<ArchiveTranscriptView> => {
    const cached = getLoadedView(sessionId);
    if (cached) return Promise.resolve(cached);
    const entry = sessionsById.get(sessionId);
    if (!entry)
      return Promise.reject(new Error(`Session "${sessionId}" is not in the archive index.`));
    return dedupe(`view:${sessionId}`, async () => {
      const raw = await decodeBase64GzipJson<ArchiveTranscriptView>(requirePiece(entry.view_piece));
      const view = await hydratePieceBlobs(raw, loadBlobText);
      if (sessionId === rootSessionId) {
        rootViewPinned = { sessionId, view };
      } else {
        childViewCache.set(sessionId, view);
      }
      return view;
    });
  };

  const loadToolBodyBucket = (pieceId: string): Promise<ReadonlyMap<string, ToolInvocation>> => {
    const cached = toolBodyBuckets.get(pieceId);
    if (cached) return Promise.resolve(cached);
    return dedupe(`tool-bucket:${pieceId}`, async () => {
      const parsed = await decodeBase64GzipJson<unknown>(requirePiece(pieceId));
      const hydrated = await hydratePieceBlobs(parsed, loadBlobText);
      const map = extractBucketTools(hydrated);
      toolBodyBuckets.set(pieceId, map);
      return map;
    });
  };

  return {
    format: 'pieces',
    isPiecewise: true,
    index,
    snapshot: index.snapshot,
    sessions: index.sessions,
    sessionEntry: (sessionId) => sessionsById.get(sessionId),
    getLoadedView,
    initialViewsForSpawnIndex: () => {
      const entries = childViewCache.snapshotEntries();
      if (rootViewPinned) entries.unshift([rootViewPinned.sessionId, rootViewPinned.view]);
      return Object.fromEntries(entries);
    },
    loadSessionView,
    loadRawSessionMeta: async (sessionId) => {
      const cached = rawMetaCache.get(sessionId);
      if (cached) return cached;
      const entry = sessionsById.get(sessionId);
      if (!entry) throw new Error(`Session "${sessionId}" is not in the archive index.`);
      return dedupe(`raw-meta:${sessionId}`, async () => {
        const raw = await decodeBase64GzipJson<ArchiveRawSessionMeta>(
          requirePiece(entry.raw_meta_piece),
        );
        const meta = await hydratePieceBlobs(raw, loadBlobText);
        rawMetaCache.set(sessionId, meta);
        return meta;
      });
    },
    loadRawToolBucket: async (pieceId) => {
      const cached = rawToolBuckets.get(pieceId);
      if (cached) return cached;
      return dedupe(`raw-tools:${pieceId}`, async () => {
        const raw = await decodeBase64GzipJson<RecordedTool[]>(requirePiece(pieceId));
        const records = await hydratePieceBlobs(raw, loadBlobText);
        rawToolBuckets.set(pieceId, records);
        return records;
      });
    },
    loadSemanticEventBucket: async (pieceId) => {
      const cached = rawEventBuckets.get(pieceId);
      if (cached) return cached;
      return dedupe(`raw-events:${pieceId}`, async () => {
        const raw = await decodeBase64GzipJson<Record<string, unknown>[]>(requirePiece(pieceId));
        const events = await hydratePieceBlobs(raw, loadBlobText);
        rawEventBuckets.set(pieceId, events);
        return events;
      });
    },
    loadToolBodies: async (sessionId, ids) => {
      const pieceMap = index.tool_body_pieces?.[sessionId] ?? {};
      const byPiece = new Map<string, string[]>();
      const unmapped: string[] = [];
      for (const id of ids) {
        const pieceId = pieceMap[id];
        if (pieceId) {
          const list = byPiece.get(pieceId) ?? [];
          list.push(id);
          byPiece.set(pieceId, list);
        } else {
          unmapped.push(id);
        }
      }
      const foundById = new Map<string, ToolInvocation>();
      await Promise.all(
        [...byPiece.entries()].map(async ([pieceId, wanted]) => {
          const bucket = await loadToolBodyBucket(pieceId);
          for (const id of wanted) {
            const tool = bucket.get(id);
            if (tool) foundById.set(id, tool);
          }
        }),
      );
      if (unmapped.length > 0) {
        const view = getLoadedView(sessionId);
        if (view) {
          for (const rawTool of view.tools) {
            const parsed = toolInvocationSchema.safeParse(rawTool);
            if (parsed.success && unmapped.includes(parsed.data.id)) {
              foundById.set(parsed.data.id, parsed.data);
            }
          }
        }
      }
      const tools: ToolInvocation[] = [];
      const missing: string[] = [];
      for (const id of ids) {
        const hit = foundById.get(id);
        if (hit) tools.push(hit);
        else missing.push(id);
      }
      return { tools, missing };
    },
    hasSpilledOutput: (sourcePath) => {
      const key = outputKey(sourcePath);
      return spilledByKey.has(key) || inlineTextByKey.has(key);
    },
    loadSpilledOutput: async (sourcePath) => {
      const key = outputKey(sourcePath);
      const inline = inlineTextByKey.get(key);
      if (inline !== undefined) return inline;
      const descriptor = spilledByKey.get(key);
      if (!descriptor) return undefined;
      if (descriptor.encoding === 'utf8') {
        return loadBlobText(descriptor.piece);
      }
      const bytes = await loadBytesPiece(descriptor.piece);
      return new TextDecoder().decode(bytes);
    },
    loadSpilledBytes: async (sourcePath) => {
      const key = outputKey(sourcePath);
      const descriptor = spilledByKey.get(key);
      if (descriptor) return loadBytesPiece(descriptor.piece);
      const inline = inlineTextByKey.get(key);
      if (inline !== undefined) return new TextEncoder().encode(inline);
      return undefined;
    },
    loadJsonPiece,
    loadBytesPiece,
    loadTextPiece: loadBlobText,
    loadScienceLog: async () => {
      if (!index.science_log_piece) return undefined;
      return loadJsonPiece(index.science_log_piece);
    },
  };
}

/**
 * Wrap a legacy monolithic `window.CLIO_EXPORT_DATA` archive in the same
 * `ArchivePieceStore` interface so the viewer runs one clean codepath.
 */
export function createLegacyArchiveStore(legacy: LegacyArchiveData): ArchivePieceStore {
  const allRows: ArchiveSessionRecord[] = [
    legacy.transcript,
    ...(legacy.transcript.children ?? []),
  ];
  const rowsById = new Map<string, ArchiveSessionRecord>(
    allRows.map((row) => [row.session.id, row] as const),
  );
  const sessions: ArchiveSessionPieceEntry[] = allRows.map((row, index) => ({
    index,
    session: row.session,
    workspace: row.workspace,
    relationship: row.relationship,
    recording: (row.recording as ArchiveSessionPieceEntry['recording']) ?? null,
    counts: {
      messages: row.messages.length,
      tool_records: row.tool_records.length,
      semantic_events: row.semantic_events?.length ?? 0,
      loaded_skills: row.loaded_skills.length,
    },
    view_piece: `legacy-view-${index}`,
    raw_meta_piece: `legacy-raw-meta-${index}`,
  }));
  const sessionsById = new Map(sessions.map((entry) => [entry.session.id, entry] as const));
  const rootId = legacy.transcript.session.id;
  const scienceResponse =
    legacy.snapshot.responses[`GET /v1/sessions/${encodeURIComponent(rootId)}/science-log`]?.json;
  const inStudy = isPlainObject(scienceResponse) && scienceResponse['in_study'] === true;

  const mode =
    legacy.manifest.mode === 'effects' || legacy.manifest.mode === 'full'
      ? legacy.manifest.mode
      : 'transcript';

  const index: ArchivePiecesIndex = {
    format: 'clio.archive-pieces.v1',
    version: 'legacy',
    export_schema: 'legacy',
    mode,
    exported_at: legacy.transcript.exported_at,
    in_study: inStudy,
    science_log_piece: null,
    manifest: legacy.manifest,
    totals: {
      sessions: sessions.length,
      messages: sessions.reduce((sum, entry) => sum + entry.counts.messages, 0),
      tool_records: sessions.reduce((sum, entry) => sum + entry.counts.tool_records, 0),
      semantic_events: sessions.reduce((sum, entry) => sum + entry.counts.semantic_events, 0),
      loaded_skills: sessions.reduce((sum, entry) => sum + entry.counts.loaded_skills, 0),
    },
    sessions,
    spawn_tools: {},
    tool_body_pieces: {},
    spilled_output_pieces: {},
    embedded_tool_outputs: {},
    snapshot: legacy.snapshot,
  };

  const inlineTextByKey = normalizeInlineToolOutputText(
    legacy.snapshot.tool_output_text,
    legacy.manifest.tool_output_files,
  );

  const emptyView: ArchiveTranscriptView = {
    messages: [],
    tools: [],
    tasks: [],
    subagents: [],
    artifacts: [],
    surfaces: [],
  };

  return {
    format: 'legacy',
    isPiecewise: false,
    index,
    snapshot: legacy.snapshot,
    sessions,
    legacyTranscript: legacy.transcript,
    sessionEntry: (sessionId) => sessionsById.get(sessionId),
    getLoadedView: (sessionId) => legacy.transcript_views[sessionId],
    initialViewsForSpawnIndex: () => legacy.transcript_views,
    loadSessionView: async (sessionId) => legacy.transcript_views[sessionId] ?? emptyView,
    loadRawSessionMeta: async (sessionId) => {
      const row = rowsById.get(sessionId);
      if (!row) throw new Error(`Session "${sessionId}" is not in the archive.`);
      const toolPiece = `legacy-raw-tools:${sessionId}`;
      const eventPiece = `legacy-raw-events:${sessionId}`;
      return {
        session: row.session,
        workspace: row.workspace,
        relationship: row.relationship,
        context_files: row.context_files,
        messages: row.messages,
        loaded_skills: row.loaded_skills,
        interactions: row.interactions,
        recording: row.recording,
        tool_record_summaries: row.tool_records.map((record, idx) => ({
          index: idx,
          call_id: record.call_id,
          tool: record.tool,
          status: record.status,
          error: record.error,
          piece: toolPiece,
        })),
        tool_record_pieces: row.tool_records.length ? [toolPiece] : [],
        semantic_event_pieces: row.semantic_events?.length ? [eventPiece] : [],
      };
    },
    loadRawToolBucket: async (pieceId) => {
      const sid = pieceId.replace(/^legacy-raw-tools:/u, '');
      return rowsById.get(sid)?.tool_records ?? [];
    },
    loadSemanticEventBucket: async (pieceId) => {
      const sid = pieceId.replace(/^legacy-raw-events:/u, '');
      return rowsById.get(sid)?.semantic_events ?? [];
    },
    loadToolBodies: async (sessionId, ids) => {
      const view = legacy.transcript_views[sessionId];
      const byId = new Map<string, ToolInvocation>();
      for (const rawTool of view?.tools ?? []) {
        const parsed = toolInvocationSchema.safeParse(rawTool);
        if (parsed.success) byId.set(parsed.data.id, parsed.data);
      }
      const tools: ToolInvocation[] = [];
      const missing: string[] = [];
      for (const id of ids) {
        const hit = byId.get(id);
        if (hit) tools.push(hit);
        else missing.push(id);
      }
      return { tools, missing };
    },
    hasSpilledOutput: (sourcePath) => inlineTextByKey.has(outputKey(sourcePath)),
    loadSpilledOutput: async (sourcePath) => inlineTextByKey.get(outputKey(sourcePath)),
    loadSpilledBytes: async (sourcePath) => {
      const text = inlineTextByKey.get(outputKey(sourcePath));
      return text !== undefined ? new TextEncoder().encode(text) : undefined;
    },
    loadJsonPiece: async <T = unknown>(pieceId: string): Promise<T> => {
      throw new Error(`Piece "${pieceId}" is unavailable in legacy archive mode.`);
    },
    loadBytesPiece: async (pieceId: string): Promise<Uint8Array> => {
      throw new Error(`Piece "${pieceId}" is unavailable in legacy archive mode.`);
    },
    loadTextPiece: async (pieceId: string): Promise<string> => {
      throw new Error(`Piece "${pieceId}" is unavailable in legacy archive mode.`);
    },
    loadScienceLog: async () => scienceResponse,
  };
}
