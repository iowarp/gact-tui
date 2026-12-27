import { decodeEventEnvelope, type TransportFrame } from '@clio/core/v3';

export type MemoryChangeAction =
  | 'created'
  | 'updated'
  | 'refined'
  | 'merged'
  | 'forgotten'
  | 'proposed';

export interface MemoryChangeEvent {
  id: string;
  action: MemoryChangeAction;
  name: string;
  description?: string;
  factId?: string;
  factText?: string;
  proposalId?: string;
  documentRemoved?: boolean;
  origin?: string;
  scope?: string;
}

type Listener = (event: MemoryChangeEvent) => void;

const listeners = new Set<Listener>();
const seenIds = new Set<string>();
const MAX_SEEN_IDS = 200;

const MEMORY_ACTIONS = new Set<MemoryChangeAction>([
  'created',
  'updated',
  'refined',
  'merged',
  'forgotten',
  'proposed',
]);

const SILENT_ORIGINS = new Set(['user_edit', 'restore', 'import']);

/** True for user-driven mutations that already show their own confirmation toast. */
export function isSilentMemoryOrigin(origin: string | undefined): boolean {
  return Boolean(origin && SILENT_ORIGINS.has(origin));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function unwrapFrame(frame: TransportFrame): { payload: unknown; occurredAt?: string } {
  try {
    const env = decodeEventEnvelope(frame.data);
    return { payload: env.payload, occurredAt: env.occurred_at };
  } catch {
    const dataRecord = asRecord(frame.data);
    if (dataRecord && 'payload' in dataRecord) {
      return {
        payload: dataRecord.payload,
        occurredAt: optionalString(dataRecord.occurred_at),
      };
    }
    return { payload: frame.data };
  }
}

function parseMemoryChangedEvent(
  frame: TransportFrame,
  rawPayload: unknown,
): MemoryChangeEvent | undefined {
  const data = asRecord(rawPayload);
  if (!data) return undefined;
  const origin = optionalString(data.origin);
  const rawAction = optionalString(data.action) as MemoryChangeAction | undefined;
  if (!rawAction || !MEMORY_ACTIONS.has(rawAction)) return undefined;
  const name = optionalString(data.name) ?? optionalString(data.target) ?? '';
  if (!name && rawAction !== 'proposed') return undefined;
  const factId = optionalString(data.fact_id);
  const proposalId = optionalString(data.proposal_id);
  const id =
    optionalString(data.event_id) ??
    optionalString(data.id) ??
    `memory:${rawAction}:${name}:${factId ?? proposalId ?? frame.cursor ?? ''}`;
  return {
    id,
    action: rawAction,
    name,
    description: optionalString(data.description),
    factId,
    factText: optionalString(data.fact_text) ?? optionalString(data.fact),
    proposalId,
    documentRemoved: data.document_removed === true,
    origin,
  };
}

/** Parse a `memory.changed` SSE frame. */
export function parseMemoryChangeFrame(frame: TransportFrame): MemoryChangeEvent | undefined {
  if (frame.eventName !== 'memory.changed') return undefined;
  const { payload } = unwrapFrame(frame);
  return parseMemoryChangedEvent(frame, payload);
}

const REPLAY_CLOCK_SKEW_MS = 2_000;

export interface MemoryFrameDispatchOptions {
  live?: boolean;
  connectedAt?: number;
  /** Connection scope that emitted this frame, so cache invalidation and toasts stay bound to it. */
  scope?: string;
  /** True when reconnecting an already-active tab (e.g. after hidden-tab return or cancelled navigation). */
  resuming?: boolean;
  /** True when the reconnect sent a saved Last-Event-ID cursor. */
  hadCursor?: boolean;
  /** Timestamp when the stream last disconnected or the tab became hidden. */
  resumeSince?: number;
  /** Timestamp when this tab first established the stream for the current endpoint. */
  tabConnectedAt?: number;
}

function frameTimestampMs(frame: TransportFrame): number | undefined {
  const { payload, occurredAt } = unwrapFrame(frame);
  const payloadRecord = asRecord(payload);
  const timestamp =
    occurredAt ??
    optionalString(payloadRecord?.completed_at) ??
    optionalString(payloadRecord?.at);
  if (!timestamp) return undefined;
  const parsedMs = Date.parse(timestamp);
  return Number.isFinite(parsedMs) ? parsedMs : undefined;
}

function isFrameLive(
  frame: TransportFrame,
  options: MemoryFrameDispatchOptions,
): boolean {
  const dataRecord = asRecord(frame.data);
  if (dataRecord?.replay === false) return true;
  if (options.live === true) return true;
  if (options.resuming === true) {
    const parsedMs = frameTimestampMs(frame);
    const floor = options.hadCursor
      ? (options.tabConnectedAt ?? options.resumeSince)
      : (options.resumeSince ?? options.connectedAt);
    if (parsedMs !== undefined && typeof floor === 'number') {
      return parsedMs >= floor - REPLAY_CLOCK_SKEW_MS;
    }
    return options.hadCursor === true;
  }
  if (dataRecord?.replay === true) return false;
  if (typeof options.connectedAt !== 'number') return false;
  const parsedMs = frameTimestampMs(frame);
  if (parsedMs === undefined) return false;
  return parsedMs >= options.connectedAt - REPLAY_CLOCK_SKEW_MS;
}

/** Route in Settings > Memory for a memory event, matching source links. */
export function memoryEventRoute(event: MemoryChangeEvent): string {
  if (event.action === 'proposed') return '/settings/memory?view=review';
  if (event.documentRemoved || !event.name) return '/settings/memory?view=memories';
  const params = new URLSearchParams({ doc: event.name });
  if (event.factId && event.action !== 'forgotten') params.set('fact', event.factId);
  return `/settings/memory?${params}`;
}

/** Subscribe to live memory change events for notifications. */
export function subscribeMemoryChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function recordSeen(id: string): boolean {
  if (seenIds.has(id)) return false;
  if (seenIds.size >= MAX_SEEN_IDS) {
    const oldest = seenIds.values().next().value;
    if (oldest !== undefined) seenIds.delete(oldest);
  }
  seenIds.add(id);
  return true;
}

/** Clear deduplication state when switching connection endpoint or signed-in identity. */
export function resetMemoryChangeSeenIds(): void {
  seenIds.clear();
}

/** Dispatch a memory change frame once when live or newly replayed after resume; initial replay is recorded silently. */
export function dispatchMemoryChangeFrame(
  frame: TransportFrame,
  options: MemoryFrameDispatchOptions,
): void {
  const parsed = parseMemoryChangeFrame(frame);
  if (!parsed) return;
  const event: MemoryChangeEvent =
    options.scope !== undefined ? { ...parsed, scope: options.scope } : parsed;
  const seenKey = options.scope ? `${options.scope}:${event.id}` : event.id;
  if (!recordSeen(seenKey)) return;
  if (!isFrameLive(frame, options)) return;
  for (const listener of listeners) {
    listener(event);
  }
}
