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
const MEMORY_WRITE_TOOLS = new Set(['create_memory', 'update_memory', 'forget_memory']);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseRecord(value: unknown): Record<string, unknown> | undefined {
  const direct = asRecord(value);
  if (direct) return direct;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    return asRecord(JSON.parse(trimmed));
  } catch {
    return undefined;
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function baseToolName(name: string | undefined): string {
  if (!name) return '';
  const tail = name.split(/::|\./u).at(-1) ?? name;
  return tail.trim();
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
  if (origin && SILENT_ORIGINS.has(origin)) return undefined;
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

function parseMemoryToolResult(
  toolName: string,
  toolId: string,
  rawOutput: unknown,
): MemoryChangeEvent | undefined {
  if (!MEMORY_WRITE_TOOLS.has(toolName)) return undefined;
  const output = parseRecord(rawOutput);
  if (!output) return undefined;
  const notice = asRecord(output.memory);
  const rawAction = optionalString(notice?.action);
  if (rawAction === 'already_remembered') return undefined;
  const action: MemoryChangeAction | undefined =
    rawAction === 'created' || rawAction === 'updated' || rawAction === 'forgotten'
      ? rawAction
      : toolName === 'create_memory'
        ? 'created'
        : toolName === 'update_memory'
          ? 'updated'
          : toolName === 'forget_memory'
            ? 'forgotten'
            : undefined;
  if (!action) return undefined;
  const name = optionalString(notice?.name);
  if (!name) return undefined;
  const factRecord = asRecord(output.fact);
  const firstForgotten = Array.isArray(output.forgotten_facts)
    ? asRecord(output.forgotten_facts[0])
    : undefined;
  const factId = optionalString(notice?.fact_id) ?? optionalString(factRecord?.id);
  const factText = optionalString(factRecord?.text) ?? optionalString(firstForgotten?.text);
  return {
    id: `tool:${toolId}:${action}:${name}:${factId ?? ''}`,
    action,
    name,
    description: optionalString(notice?.description),
    factId,
    factText,
    documentRemoved: output.document_removed === true,
    origin: 'tool_call',
  };
}

function parseMemoryToolCompletedEvent(
  frame: TransportFrame,
  rawPayload: unknown,
): MemoryChangeEvent | undefined {
  const payload = asRecord(rawPayload);
  if (!payload || payload.ok === false) return undefined;
  const toolName = baseToolName(optionalString(payload.tool) ?? optionalString(payload.name));
  const toolId = optionalString(payload.call_id) ?? optionalString(payload.id) ?? frame.cursor ?? '';
  return parseMemoryToolResult(toolName, toolId, payload.result ?? payload.output);
}

function parseMemoryToolUpsertedEvent(
  frame: TransportFrame,
  rawPayload: unknown,
): MemoryChangeEvent | undefined {
  const payload = asRecord(rawPayload);
  if (!payload || (payload.state !== 'succeeded' && payload.state !== 'completed')) return undefined;
  const toolName = baseToolName(optionalString(payload.name) ?? optionalString(payload.tool));
  const toolId = optionalString(payload.id) ?? optionalString(payload.call_id) ?? frame.cursor ?? '';
  return parseMemoryToolResult(toolName, toolId, payload.output ?? payload.result);
}

/** Parse a `memory.changed` or completed memory-write tool frame. */
export function parseMemoryChangeFrame(frame: TransportFrame): MemoryChangeEvent | undefined {
  const { payload } = unwrapFrame(frame);
  if (frame.eventName === 'memory.changed') return parseMemoryChangedEvent(frame, payload);
  if (frame.eventName === 'tool.call.completed') {
    return parseMemoryToolCompletedEvent(frame, payload);
  }
  if (frame.eventName === 'tool.upserted') return parseMemoryToolUpsertedEvent(frame, payload);
  return undefined;
}

const REPLAY_CLOCK_SKEW_MS = 15_000;

function isFrameLive(
  frame: TransportFrame,
  options: { live?: boolean; connectedAt?: number },
): boolean {
  const dataRecord = asRecord(frame.data);
  if (dataRecord?.replay === true) return false;
  if (dataRecord?.replay === false) return true;
  if (options.live === true) return true;
  if (typeof options.connectedAt !== 'number') return false;
  const { payload, occurredAt } = unwrapFrame(frame);
  const payloadRecord = asRecord(payload);
  const timestamp =
    occurredAt ??
    optionalString(payloadRecord?.completed_at) ??
    optionalString(payloadRecord?.at);
  if (!timestamp) return false;
  const parsedMs = Date.parse(timestamp);
  if (!Number.isFinite(parsedMs)) return false;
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

/** Dispatch a memory change frame once when live; replayed frames are recorded silently. */
export function dispatchMemoryChangeFrame(
  frame: TransportFrame,
  options: { live?: boolean; connectedAt?: number },
): void {
  const event = parseMemoryChangeFrame(frame);
  if (!event) return;
  if (!recordSeen(event.id)) return;
  if (!isFrameLive(frame, options)) return;
  for (const listener of listeners) {
    listener(event);
  }
}
