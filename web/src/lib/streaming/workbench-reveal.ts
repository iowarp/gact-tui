import { decodeEventEnvelope, type TransportFrame } from '@clio/core/v3';

export type WorkbenchRevealPayload =
  | {
      kind: 'browser';
      page_id: string;
      session_id?: string;
      label?: string;
      url?: string;
    }
  | {
      kind: 'workspace-file';
      path: string;
      workspace_id?: string;
      label?: string;
      line?: number;
      find?: string;
    }
  | {
      kind: 'workspace-folder';
      path: string;
      workspace_id?: string;
      label?: string;
    }
  | {
      kind: 'artifact';
      artifact_id: string;
      workspace_id?: string;
      label?: string;
    };

type Listener = (payload: WorkbenchRevealPayload) => void;

const listeners = new Set<Listener>();

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function optionalPositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.trunc(value);
  return rounded > 0 ? rounded : undefined;
}

/** Parse a `workbench.reveal` SSE payload; returns undefined if malformed. */
export function parseWorkbenchRevealPayload(raw: unknown): WorkbenchRevealPayload | undefined {
  const data = asRecord(raw);
  if (!data) return undefined;
  const kind = optionalString(data.kind);
  if (kind === 'browser') {
    const page_id = optionalString(data.page_id);
    if (!page_id) return undefined;
    return {
      kind: 'browser',
      page_id,
      session_id: optionalString(data.session_id),
      label: optionalString(data.label),
      url: optionalString(data.url),
    };
  }
  if (kind === 'workspace-file') {
    const path = optionalString(data.path);
    if (!path) return undefined;
    return {
      kind: 'workspace-file',
      path,
      workspace_id: optionalString(data.workspace_id),
      label: optionalString(data.label),
      line: optionalPositiveInt(data.line),
      find: optionalString(data.find),
    };
  }
  if (kind === 'workspace-folder') {
    const path = optionalString(data.path);
    if (!path) return undefined;
    return {
      kind: 'workspace-folder',
      path,
      workspace_id: optionalString(data.workspace_id),
      label: optionalString(data.label),
    };
  }
  if (kind === 'artifact') {
    const artifact_id = optionalString(data.artifact_id);
    if (!artifact_id) return undefined;
    return {
      kind: 'artifact',
      artifact_id,
      workspace_id: optionalString(data.workspace_id),
      label: optionalString(data.label),
    };
  }
  return undefined;
}

/** Subscribe to `workbench.reveal` events for the active workspace view. */
export function subscribeWorkbenchReveal(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Dispatch a `workbench.reveal` transport frame to active listeners. */
export function dispatchWorkbenchRevealFrame(frame: TransportFrame, sessionId: string): void {
  if (frame.eventName !== 'workbench.reveal') return;
  let rawPayload: unknown;
  let envelopeSession: string | undefined;
  try {
    const envelope = decodeEventEnvelope(frame.data);
    rawPayload = envelope.payload;
    envelopeSession = optionalString(envelope.scope.session_id);
  } catch {
    const dataRecord = asRecord(frame.data);
    rawPayload = dataRecord && 'payload' in dataRecord ? dataRecord.payload : frame.data;
    envelopeSession = optionalString(dataRecord?.session_id);
  }
  const payload = parseWorkbenchRevealPayload(rawPayload);
  if (!payload) return;
  const frameSession = envelopeSession ?? optionalString(asRecord(rawPayload)?.session_id);
  if (frameSession && sessionId && frameSession !== sessionId) return;
  for (const listener of listeners) {
    listener(payload);
  }
}
