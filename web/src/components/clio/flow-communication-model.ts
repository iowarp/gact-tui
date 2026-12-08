import type {
  ExecutionProvenanceResult,
  FlowRun,
  SubagentRun,
  ToolInvocation,
} from '@clio/core/v3';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { flowRunStatus, type FlowMember, type FlowStep } from './flow-run-presentation';
import { flowLabel } from './flow-tool-presentation';
import type { ClioStatusValue } from './status';
import { t } from '@lingui/core/macro';

export type FlowCommNodeRole = 'orchestrator' | 'agent' | 'flow' | 'closing';

export interface FlowCommNode {
  id: string;
  role: FlowCommNodeRole;
  label: string;
  agent: string;
  status: ClioStatusValue;
  statusLabel: string;
  handle?: string;
  elapsedMs?: number;
  startedAt?: string;
  settledAt?: string;
  assignment?: string;
  note?: string;
  result?: string;
  attempts?: number;
}

export type FlowCommEdgeKind = 'delegation' | 'handoff' | 'message' | 'result';

export interface FlowCommEdge {
  id: string;
  source: string;
  target: string;
  sourceLabel: string;
  targetLabel: string;
  kind: FlowCommEdgeKind;
  label: string;
  message?: string;
  result?: string;
  status: ClioStatusValue;
  statusLabel: string;
  elapsedMs?: number;
  timestamp?: string;
  handle?: string;
  running: boolean;
}

export interface FlowCommunicationModel {
  nodes: FlowCommNode[];
  edges: FlowCommEdge[];
}

function formatPayload(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    const serialized = JSON.stringify(value, null, 2);
    return serialized && serialized !== '{}' && serialized !== '[]' ? serialized : undefined;
  } catch {
    return undefined;
  }
}

function stepAssignment(step: FlowStep): string | undefined {
  return step.asked?.trim() || formatPayload(step.input);
}

function stepDisplayLabel(step: FlowStep): string {
  return step.label?.trim() || step.id.replaceAll(/[_-]+/gu, ' ').trim() || step.targetLabel;
}

function memberDisplayLabel(member: FlowMember): string {
  return member.label.trim() || member.targetLabel;
}

function edgeKindLabel(kind: FlowCommEdgeKind): string {
  switch (kind) {
    case 'delegation':
      return t`Delegates`;
    case 'handoff':
      return t`Hands off`;
    case 'message':
      return t`Message`;
    case 'result':
      return t`Returns`;
  }
}

function provenanceEdgeKind(relation: string): FlowCommEdgeKind {
  if (relation === 'spawned') return 'delegation';
  if (relation === 'reported_to') return 'result';
  if (relation === 'waited_on' || relation === 'consumed') return 'handoff';
  return 'message';
}

function sentMessageText(tool: ToolInvocation): string | undefined {
  const input =
    tool.input && typeof tool.input === 'object' && !Array.isArray(tool.input)
      ? (tool.input as Record<string, unknown>)
      : undefined;
  if (!input) return undefined;
  for (const key of ['message', 'content', 'text', 'prompt', 'body']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function sentMessageTarget(tool: ToolInvocation): string | undefined {
  const input =
    tool.input && typeof tool.input === 'object' && !Array.isArray(tool.input)
      ? (tool.input as Record<string, unknown>)
      : undefined;
  if (!input) return undefined;
  for (const key of ['handle', 'target', 'session_id', 'to', 'recipient']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * Build the per-flow communication graph (orchestrator, delegated agents/steps,
 * handoffs, agent messages, results, and timings) from a FlowRun and optional
 * execution provenance / live session records.
 */
export function buildFlowCommunicationModel({
  run,
  presentation,
  rootHandle,
  label,
  provenance,
  subagents,
  tools,
}: {
  run: FlowRun;
  presentation: FlowPresentation;
  rootHandle: string;
  label?: string;
  provenance?: ExecutionProvenanceResult;
  subagents?: Readonly<Record<string, SubagentRun>>;
  tools?: Readonly<Record<string, ToolInvocation>>;
}): FlowCommunicationModel {
  const nodes: FlowCommNode[] = [];
  const edges: FlowCommEdge[] = [];
  const nodeById = new Map<string, FlowCommNode>();
  const nodeByHandle = new Map<string, FlowCommNode>();
  const nodeBySessionId = new Map<string, FlowCommNode>();

  const registerNode = (node: FlowCommNode) => {
    if (nodeById.has(node.id)) return nodeById.get(node.id)!;
    nodes.push(node);
    nodeById.set(node.id, node);
    if (node.handle) nodeByHandle.set(node.handle, node);
    return node;
  };

  const rootStatus = flowRunStatus(run);
  const rootTiming = rootHandle ? run.timings?.[rootHandle] : undefined;
  const rootLabel = label?.trim() || t`${flowLabel(run.flow)} orchestrator`;
  const rootNode = registerNode({
    id: 'flow:root',
    role: 'orchestrator',
    label: rootLabel,
    agent: flowLabel(run.flow),
    status: rootStatus.value,
    statusLabel: rootStatus.label,
    handle: rootHandle || run.root_handle || undefined,
    elapsedMs: presentation.runElapsed,
    startedAt: rootTiming?.created_at,
    settledAt: rootTiming?.terminal_at ?? rootTiming?.updated_at,
    result:
      typeof run.result === 'string'
        ? run.result
        : run.outcome?.message || formatPayload(run.result),
  });

  const stepwise = Boolean(run.view || run.execution?.length);

  if (stepwise) {
    const stepNodeIds = new Map<string, string>();
    for (const step of presentation.steps) {
      const timing = step.handle ? run.timings?.[step.handle] : undefined;
      const nodeId = `step:${step.id}`;
      stepNodeIds.set(step.id, nodeId);
      registerNode({
        id: nodeId,
        role: step.kind === 'flow' ? 'flow' : 'agent',
        label: stepDisplayLabel(step),
        agent: step.targetLabel,
        status: step.status.value,
        statusLabel: step.status.label,
        handle: step.handle,
        elapsedMs: presentation.elapsed.get(step.id),
        startedAt: timing?.created_at,
        settledAt: timing?.terminal_at ?? timing?.updated_at,
        assignment: stepAssignment(step),
        note: step.note,
        attempts: step.attempts > 1 ? step.attempts : undefined,
      });
    }

    for (const step of presentation.steps) {
      const targetId = stepNodeIds.get(step.id);
      const targetNode = targetId ? nodeById.get(targetId) : undefined;
      if (!targetNode) continue;
      const deps = step.after.filter((dep) => stepNodeIds.has(dep));
      const assignment = stepAssignment(step);
      const running = step.status.value === 'running';
      if (deps.length === 0) {
        edges.push({
          id: `edge:root->${targetNode.id}`,
          source: rootNode.id,
          target: targetNode.id,
          sourceLabel: rootNode.label,
          targetLabel: targetNode.label,
          kind: 'delegation',
          label: edgeKindLabel('delegation'),
          message: assignment,
          status: targetNode.status,
          statusLabel: targetNode.statusLabel,
          elapsedMs: targetNode.elapsedMs,
          timestamp: targetNode.startedAt,
          handle: targetNode.handle,
          running,
        });
      } else {
        for (const dep of deps) {
          const sourceNode = nodeById.get(stepNodeIds.get(dep)!);
          if (!sourceNode) continue;
          edges.push({
            id: `edge:${sourceNode.id}->${targetNode.id}`,
            source: sourceNode.id,
            target: targetNode.id,
            sourceLabel: sourceNode.label,
            targetLabel: targetNode.label,
            kind: 'handoff',
            label: edgeKindLabel('handoff'),
            message: assignment,
            status: targetNode.status,
            statusLabel: targetNode.statusLabel,
            elapsedMs: targetNode.elapsedMs,
            timestamp: targetNode.startedAt,
            handle: targetNode.handle,
            running,
          });
        }
      }
    }
  } else {
    const memberNodes: FlowCommNode[] = [];
    for (const member of presentation.members) {
      const timing = member.handle ? run.timings?.[member.handle] : undefined;
      const node = registerNode({
        id: `member:${member.key}`,
        role: 'agent',
        label: memberDisplayLabel(member),
        agent: member.targetLabel,
        status: member.status.value,
        statusLabel: member.status.label,
        handle: member.handle,
        elapsedMs: presentation.elapsed.get(member.key),
        startedAt: timing?.created_at,
        settledAt: timing?.terminal_at ?? timing?.updated_at,
      });
      memberNodes.push(node);
      edges.push({
        id: `edge:root->${node.id}`,
        source: rootNode.id,
        target: node.id,
        sourceLabel: rootNode.label,
        targetLabel: node.label,
        kind: 'delegation',
        label: edgeKindLabel('delegation'),
        status: node.status,
        statusLabel: node.statusLabel,
        elapsedMs: node.elapsedMs,
        timestamp: node.startedAt,
        handle: node.handle,
        running: node.status === 'running',
      });
    }

    if (presentation.closing && memberNodes.length > 0) {
      const closingNode = registerNode({
        id: 'flow:closing',
        role: 'closing',
        label: presentation.closing.label,
        agent: flowLabel(run.flow),
        status: presentation.closing.state.value,
        statusLabel: presentation.closing.state.label,
        result: presentation.verdict.answer || presentation.verdict.rationale || undefined,
      });
      for (const memberNode of memberNodes) {
        edges.push({
          id: `edge:${memberNode.id}->closing`,
          source: memberNode.id,
          target: closingNode.id,
          sourceLabel: memberNode.label,
          targetLabel: closingNode.label,
          kind: 'result',
          label: edgeKindLabel('result'),
          status: memberNode.status,
          statusLabel: memberNode.statusLabel,
          elapsedMs: memberNode.elapsedMs,
          timestamp: memberNode.settledAt,
          handle: memberNode.handle,
          running: closingNode.status === 'running',
        });
      }
    }
  }

  // Map subagent child sessions to known flow nodes for message/provenance matching.
  if (subagents) {
    for (const sub of Object.values(subagents)) {
      const match = nodeByHandle.get(sub.id);
      if (match && sub.child_session_id) {
        nodeBySessionId.set(sub.child_session_id, match);
        if (!match.assignment && sub.task) match.assignment = sub.task;
        if (!match.result && sub.summary) match.result = sub.summary;
      }
    }
  }

  // Enrich with execution provenance edges between participating handles/sessions.
  if (provenance) {
    const provNodeToFlow = new Map<string, FlowCommNode>();
    for (const pNode of provenance.nodes) {
      const handleAttr =
        typeof pNode.attributes?.handle === 'string'
          ? pNode.attributes.handle
          : typeof pNode.attributes?.task_id === 'string'
            ? pNode.attributes.task_id
            : undefined;
      const match =
        (handleAttr ? nodeByHandle.get(handleAttr) : undefined) ??
        (pNode.session_id ? nodeBySessionId.get(pNode.session_id) : undefined);
      if (match) provNodeToFlow.set(pNode.id, match);
    }
    const existingByPair = new Map<string, FlowCommEdge>();
    for (const edge of edges) {
      existingByPair.set(`${edge.source}->${edge.target}`, edge);
    }
    const existingPairs = new Set(edges.map((e) => `${e.source}->${e.target}:${e.kind}`));
    for (const pEdge of provenance.edges) {
      const source = provNodeToFlow.get(pEdge.source);
      const target = provNodeToFlow.get(pEdge.target);
      if (!source || !target || source.id === target.id) continue;
      const kind = provenanceEdgeKind(pEdge.kind);
      const pairKey = `${source.id}->${target.id}:${kind}`;
      if (existingPairs.has(pairKey)) continue;
      const existing = existingByPair.get(`${source.id}->${target.id}`);
      const attrs = pEdge.attributes as Record<string, unknown> | undefined;
      const provMessage =
        typeof attrs?.message === 'string'
          ? attrs.message
          : typeof attrs?.prompt === 'string'
            ? attrs.prompt
            : undefined;
      if (existing && (existing.kind === 'delegation' || existing.kind === 'handoff')) {
        if (!existing.message && provMessage) existing.message = provMessage;
        if (!existing.timestamp && typeof pEdge.timestamp === 'string') {
          existing.timestamp = pEdge.timestamp;
        }
        continue;
      }
      existingPairs.add(pairKey);
      edges.push({
        id: `prov:${pEdge.id}`,
        source: source.id,
        target: target.id,
        sourceLabel: source.label,
        targetLabel: target.label,
        kind,
        label: edgeKindLabel(kind),
        status: target.status,
        statusLabel: target.statusLabel,
        handle: target.handle,
        running: target.status === 'running',
      });
    }
  }

  // Enrich with explicit agent message tool calls targeting participating flow nodes.
  if (tools) {
    const MESSAGE_TOOLS = new Set(['send_message', 'message_agent', 'send_agent_message']);
    for (const tool of Object.values(tools)) {
      if (!MESSAGE_TOOLS.has(tool.name)) continue;
      const targetKey = sentMessageTarget(tool);
      if (!targetKey) continue;
      const targetNode = nodeByHandle.get(targetKey) ?? nodeBySessionId.get(targetKey);
      if (!targetNode) continue;
      const sourceNode =
        (tool.session_id ? nodeBySessionId.get(tool.session_id) : undefined) ?? rootNode;
      if (sourceNode.id === targetNode.id) continue;
      edges.push({
        id: `msg:${tool.id}`,
        source: sourceNode.id,
        target: targetNode.id,
        sourceLabel: sourceNode.label,
        targetLabel: targetNode.label,
        kind: 'message',
        label: edgeKindLabel('message'),
        message: sentMessageText(tool),
        status: tool.state === 'failed' ? 'failed' : tool.state === 'running' ? 'running' : 'completed',
        statusLabel:
          tool.state === 'failed'
            ? t`Failed`
            : tool.state === 'running'
              ? t`Sending`
              : t`Sent`,
        timestamp: tool.started_at,
        handle: targetNode.handle,
        running: tool.state === 'running',
      });
    }
  }

  return { nodes, edges };
}
