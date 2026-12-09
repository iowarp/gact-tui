import { childToolInvocations, type ToolInvocation } from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/** The tools that start a flow as owned work and return its task handle at acceptance. */
const FLOW_TOOLS = new Set(['run_flow', 'run_workflow']);

export interface FlowToolDescriptor {
  /** The flow id: `workflow` for run_workflow, otherwise the flow the model named. */
  flow: string;
  label: string;
  /** The accepted task that runs the flow; absent until the start is accepted. */
  handle?: string;
  /**
   * Present when the start was refused before acceptance (for example
   * `workflow_invalid`, or `flow_not_trusted` with the step whose flow is not trusted).
   */
  refusal?: { reason: string; message: string; step?: string };
  /**
   * What the agent wrote when it started the flow: run_workflow's workflow, task and
   * editing bounds, or run_flow's input and options.
   */
  args?: Record<string, unknown>;
}

/** A started flow tool with its confirmed task handle. */
export type StartedFlowTool = FlowToolDescriptor & { handle: string };

/** One started flow owned by a tool row (either the call itself or a script's nested call). */
export interface OwnedFlowStart {
  id: string;
  sessionId: string;
  flow: StartedFlowTool;
}

/** Read a run_flow / run_workflow invocation without inventing a flow or a handle. */
export function flowToolDescriptor(
  tool: ToolInvocation | undefined,
): FlowToolDescriptor | undefined {
  if (!tool || !FLOW_TOOLS.has(tool.name)) return undefined;
  const input = asRecord(tool.input);
  const kwargs = asRecord(input?.kwargs) ?? input;
  // When an async execution task is joined, the server moves the original acceptance
  // receipt into `tool.submission.output` and replaces `tool.output` with the execution result.
  const result = findAcceptance(tool.output) ?? findAcceptance(tool.submission?.output);
  const named = typeof kwargs?.flow === 'string' ? kwargs.flow.trim() : '';
  const flow =
    tool.name === 'run_workflow'
      ? 'workflow'
      : typeof result?.flow === 'string' && result.flow
        ? result.flow
        : named;
  const refused = result?.accepted === false;
  const handle = refused
    ? undefined
    : result?.accepted === true && typeof result.handle === 'string' && result.handle.trim()
      ? result.handle.trim()
      : nonEmptyString(tool.execution_task?.handle) ?? presentationFlowHandle(tool);
  const refusal = refused
    ? {
        reason: typeof result.reason === 'string' ? result.reason : 'not_accepted',
        message: typeof result.error === 'string' ? result.error : t`The flow did not start.`,
        ...(typeof result.step === 'string' && result.step ? { step: result.step } : {}),
      }
    : undefined;
  return { flow: flow || 'flow', label: flowLabel(flow), handle, refusal, args: kwargs };
}

/** The flow a run_flow / run_workflow call started, once its start was accepted. */
export function startedFlowTool(
  tool: ToolInvocation | undefined,
): StartedFlowTool | undefined {
  const flow = flowToolDescriptor(tool);
  return flow?.handle ? (flow as StartedFlowTool) : undefined;
}

/**
 * Every accepted flow started by `tool`: directly (run_flow / run_workflow) or
 * from inside a `run_code` script whose nested calls are hidden under its row.
 */
export function startedFlowsForTool(
  tool: ToolInvocation | undefined,
  tools?: Readonly<Record<string, ToolInvocation>>,
  fallbackSessionId = '',
): OwnedFlowStart[] {
  if (!tool) return [];
  const direct = startedFlowTool(tool);
  if (direct) {
    const sessionId = fallbackSessionId || tool.session_id || '';
    return sessionId ? [{ id: tool.id, sessionId, flow: direct }] : [];
  }
  if (!tools) return [];
  const owned: OwnedFlowStart[] = [];
  const seen = new Set<string>();
  const visit = (parentId: string, depth: number) => {
    if (depth > 4) return;
    for (const child of childToolInvocations(tools, parentId)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const started = startedFlowTool(child);
      if (started) {
        const sessionId = fallbackSessionId || child.session_id || tool.session_id || '';
        if (sessionId) owned.push({ id: child.id, sessionId, flow: started });
      } else {
        visit(child.id, depth + 1);
      }
    }
  };
  visit(tool.id, 0);
  return owned;
}

/** A person-facing localized name for a flow id. */
export function flowLabel(flow: string): string {
  if (!flow) return t`Flow`;
  switch (flow.toLowerCase()) {
    case 'council':
      return t`Council`;
    case 'arena':
      return t`Arena`;
    case 'workflow':
      return t`Workflow`;
    default:
      return flow.charAt(0).toUpperCase() + flow.slice(1).replaceAll(/[-_]/gu, ' ');
  }
}

/** A natural localized title for a run of a given flow (e.g. "Council run" / "Ejecución del consejo"). */
export function flowRunTitle(flow: string, restarted = false): string {
  const normalized = flow.toLowerCase();
  if (normalized === 'council') {
    return restarted ? t`Council run, restarted` : t`Council run`;
  }
  if (normalized === 'arena') {
    return restarted ? t`Arena run, restarted` : t`Arena run`;
  }
  if (normalized === 'workflow') {
    return restarted ? t`Workflow run, restarted` : t`Workflow run`;
  }
  const name = flowLabel(flow);
  return restarted ? t`${name} run, restarted` : t`${name} run`;
}

function findAcceptance(value: unknown, depth = 0): Record<string, unknown> | undefined {
  if (depth > 8) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return findAcceptance(JSON.parse(trimmed), depth + 1);
      } catch {
        // Bounded transcript previews can truncate JSON mid-payload; recover explicit acceptance fields.
        return extractAcceptanceFromPreview(trimmed);
      }
    }
    return undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findAcceptance(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  const record = asRecord(value);
  if (!record) return undefined;
  if (typeof record.accepted === 'boolean') return record;
  for (const child of Object.values(record)) {
    const found = findAcceptance(child, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/**
 * Recover explicit acceptance fields from a truncated or non-strict preview string
 * (for example a bounded transcript preview cut mid-JSON) without inventing a handle.
 */
function extractAcceptanceFromPreview(text: string): Record<string, unknown> | undefined {
  const acceptedMatch = /["']accepted["']\s*:\s*(true|false|True|False)\b/u.exec(text);
  if (!acceptedMatch) return undefined;
  const accepted = acceptedMatch[1]!.toLowerCase() === 'true';
  const result: Record<string, unknown> = { accepted };
  for (const key of ['handle', 'flow', 'reason', 'error', 'step'] as const) {
    const match = new RegExp(`["']${key}["']\\s*:\\s*(?:"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"|'([^'\\\\]*(?:\\\\.[^'\\\\]*)*)')`, 'u').exec(
      text,
    );
    const raw = match?.[1] ?? match?.[2];
    if (raw !== undefined) result[key] = raw;
  }
  return result;
}

/**
 * Fallback for reloaded or stripped flow receipts where `tool.presentation` kept
 * the accepted task identity (`task-0-identity` / `task-submission` detail).
 */
function presentationFlowHandle(tool: ToolInvocation): string | undefined {
  const presentation = tool.presentation;
  if (!presentation || tool.state === 'failed' || tool.state === 'denied') return undefined;
  if (
    presentation.status === 'failed' ||
    presentation.status === 'denied' ||
    presentation.blocks.some((block) => block.severity === 'error')
  ) {
    return undefined;
  }
  for (const block of presentation.blocks) {
    if (
      !block.id.endsWith('task-0-identity') &&
      !block.id.endsWith('task-submission')
    ) {
      continue;
    }
    const detail = nonEmptyString(block.detail);
    if (!detail) continue;
    const stripped = detail.replace(/^Task handle:\s*/iu, '').trim();
    if (stripped) return stripped;
  }
  return undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
