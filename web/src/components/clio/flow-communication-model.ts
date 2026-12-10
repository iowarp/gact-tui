import type {
  AgentTaskRecord,
  ExecutionProvenanceResult,
  FlowRun,
  SubagentRun,
  ToolInvocation,
} from '@clio/core/v3';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { compactModelName, isVendorApi } from '@/lib/model-options';
import {
  flowRunStatus,
  THIS_AGENT,
  type FlowMember,
  type FlowStep,
} from './flow-run-presentation';
import { flowLabel, flowRunTitle } from './flow-tool-presentation';
import type { ClioStatusValue } from './status';
import { t } from '@lingui/core/macro';

export type FlowCommNodeRole = 'orchestrator' | 'agent' | 'flow' | 'closing';

export interface FlowCommNodeStepUsage {
  totalTokens: number;
  tokensInput?: number;
  tokensOutput?: number;
  tokensCached?: number;
  model?: string;
}

export interface FlowCommNode {
  id: string;
  role: FlowCommNodeRole;
  label: string;
  /** Full role/perspective description when `label` is a shortened title. */
  fullRole?: string;
  /** Structured outcome reported by the backend harness, if available. */
  explicitOutcome?: string;
  /** Token usage recorded on an in-process flow step (e.g. Council._synthesis). */
  stepUsage?: FlowCommNodeStepUsage;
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
  return step.label?.trim() || step.id.replaceAll(/[_-]+/gu, ' ').trim() || step.target;
}

function isGenericTaskLabel(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^(agent|member|entry|call|step)\s*#?\d+$/iu.test(trimmed);
}

function memberFullRole(
  member: FlowMember,
  taskRecord?: AgentTaskRecord,
  subagent?: SubagentRun,
): string | undefined {
  if (member.perspective?.trim()) return member.perspective.trim();
  if (!isGenericTaskLabel(taskRecord?.run_label)) return taskRecord!.run_label.trim();
  if (!isGenericTaskLabel(subagent?.title)) return subagent!.title.trim();
  return undefined;
}

function memberDisplayLabel(
  member: FlowMember,
  taskRecord?: AgentTaskRecord,
): string {
  if (member.title?.trim()) return member.title.trim();
  const taskExtra = taskRecord as unknown as Record<string, unknown> | undefined;
  const taskTitle = typeof taskExtra?.['title'] === 'string' ? taskExtra['title'].trim() : '';
  if (taskTitle) return taskTitle;
  return member.label.trim();
}

function capitalizeLabel(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function formatModelRef(
  model: { provider_id?: string; model_id?: string } | undefined,
): string | undefined {
  const rawModel = model?.model_id?.trim();
  const rawProvider = model?.provider_id?.trim();
  if (rawModel) {
    const slash = rawModel.indexOf('/');
    const providerId = rawProvider || (slash > 0 ? rawModel.slice(0, slash).trim() : '');
    const modelId = slash > 0 ? rawModel.slice(slash + 1).trim() : rawModel;
    const compact = compactModelName(modelId, modelId);
    if (providerId && !isVendorApi(providerId, modelId)) return `${providerId} / ${compact}`;
    return compact;
  }
  if (rawProvider) return rawProvider;
  return undefined;
}

function resolveParticipantAgent({
  rawTarget,
  targetLabel,
  agentRef,
  taskRecord,
  subagent,
  sessionAgentName,
  sessionModel,
}: {
  rawTarget?: string;
  targetLabel?: string;
  agentRef?: string;
  taskRecord?: AgentTaskRecord;
  subagent?: SubagentRun;
  sessionAgentName?: string;
  sessionModel?: string;
}): string {
  const target = rawTarget?.trim() ?? '';
  const isSelf = !target || target === 'self' || (Boolean(agentRef) && target === agentRef);
  const agentName =
    (!isSelf ? target : undefined) ||
    taskRecord?.expert_id?.trim() ||
    subagent?.agent_id?.trim() ||
    sessionAgentName?.trim() ||
    agentRef?.trim() ||
    (targetLabel && targetLabel !== THIS_AGENT ? targetLabel.trim() : undefined);
  const modelName =
    formatModelRef(taskRecord?.model_choice?.ran) ||
    formatModelRef(subagent?.model_choice?.ran) ||
    (sessionModel?.trim() ? formatModelRef({ model_id: sessionModel.trim() }) : undefined);
  if (agentName && modelName && !agentName.includes(modelName)) {
    return `${agentName} (${modelName})`;
  }
  return agentName || modelName || '';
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
  agentTasks,
  sessionAgentName,
  sessionModel,
  agentRef,
}: {
  run: FlowRun;
  presentation: FlowPresentation;
  rootHandle: string;
  label?: string;
  provenance?: ExecutionProvenanceResult;
  subagents?: Readonly<Record<string, SubagentRun>>;
  tools?: Readonly<Record<string, ToolInvocation>>;
  agentTasks?: ReadonlyMap<string, AgentTaskRecord>;
  sessionAgentName?: string;
  sessionModel?: string;
  agentRef?: string;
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

  const stepwise = Boolean(run.view || run.execution?.length);
  const rootStatus = flowRunStatus(run, stepwise ? presentation.steps : presentation.members);
  const effectiveRootHandle = rootHandle || run.root_handle || undefined;
  const rootTiming = effectiveRootHandle ? run.timings?.[effectiveRootHandle] : undefined;
  const rootTask = effectiveRootHandle ? agentTasks?.get(effectiveRootHandle) : undefined;
  const rootSubagent = effectiveRootHandle ? subagents?.[effectiveRootHandle] : undefined;
  const rootLabel = label?.trim() || flowRunTitle(run.flow);
  const rootAgent =
    resolveParticipantAgent({
      agentRef,
      taskRecord: rootTask,
      subagent: rootSubagent,
      sessionAgentName,
      sessionModel,
    }) || flowLabel(run.flow);
  const rootNode = registerNode({
    id: 'flow:root',
    role: 'orchestrator',
    label: rootLabel,
    agent: rootAgent,
    status: rootStatus.value,
    statusLabel: rootStatus.label,
    handle: effectiveRootHandle,
    elapsedMs: presentation.runElapsed,
    startedAt: rootTiming?.created_at,
    settledAt: rootTiming?.terminal_at ?? rootTiming?.updated_at,
    result:
      typeof run.result === 'string'
        ? run.result
        : run.outcome?.message || formatPayload(run.result),
  });

  if (stepwise) {
    const stepNodeIds = new Map<string, string>();
    for (const step of presentation.steps) {
      const timing = step.handle ? run.timings?.[step.handle] : undefined;
      const taskRecord = step.handle ? agentTasks?.get(step.handle) : undefined;
      const subagent = step.handle ? subagents?.[step.handle] : undefined;
      const nodeId = `step:${step.id}`;
      stepNodeIds.set(step.id, nodeId);
      registerNode({
        id: nodeId,
        role: step.kind === 'flow' ? 'flow' : 'agent',
        label: stepDisplayLabel(step),
        agent: resolveParticipantAgent({
          rawTarget: step.target,
          targetLabel: step.targetLabel,
          agentRef,
          taskRecord,
          subagent,
          sessionAgentName,
          sessionModel,
        }),
        status: step.status.value,
        statusLabel: step.status.label,
        handle: step.handle,
        elapsedMs: presentation.elapsed.get(step.id),
        startedAt: timing?.created_at ?? taskRecord?.created_at,
        settledAt: timing?.terminal_at ?? timing?.updated_at ?? taskRecord?.updated_at,
        assignment: stepAssignment(step),
        note: step.note,
        result: taskRecord?.answer_excerpt || taskRecord?.error_reason || undefined,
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
    const questionByHandle = new Map(
      (run.questions ?? [])
        .filter((q) => q.handle && q.question.trim())
        .map((q) => [q.handle, q.question.trim()] as const),
    );
    const memberNodes: FlowCommNode[] = [];
    for (const member of presentation.members) {
      const timing = member.handle ? run.timings?.[member.handle] : undefined;
      const taskRecord = member.handle ? agentTasks?.get(member.handle) : undefined;
      const subagent = member.handle ? subagents?.[member.handle] : undefined;
      const question = member.handle ? questionByHandle.get(member.handle) : undefined;
      const fullRole = memberFullRole(member, taskRecord, subagent);
      const displayLabel = memberDisplayLabel(member, taskRecord);
      const taskExtra = taskRecord as unknown as Record<string, unknown> | undefined;
      const explicitOutcome =
        member.outcome ||
        (typeof taskExtra?.['outcome'] === 'string' ? taskExtra['outcome'] : undefined);
      const node = registerNode({
        id: `member:${member.key}`,
        role: 'agent',
        label: displayLabel,
        ...(fullRole && fullRole !== displayLabel ? { fullRole } : {}),
        ...(explicitOutcome ? { explicitOutcome } : {}),
        agent: resolveParticipantAgent({
          rawTarget: member.target,
          targetLabel: member.targetLabel,
          agentRef,
          taskRecord,
          subagent,
          sessionAgentName,
          sessionModel,
        }),
        status: member.status.value,
        statusLabel: member.status.label,
        handle: member.handle,
        elapsedMs: presentation.elapsed.get(member.key),
        startedAt: timing?.created_at ?? taskRecord?.created_at,
        settledAt: timing?.terminal_at ?? timing?.updated_at ?? taskRecord?.updated_at,
        assignment: question,
        result: taskRecord?.answer_excerpt || taskRecord?.error_reason || undefined,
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
        message: question,
        status: node.status,
        statusLabel: node.statusLabel,
        elapsedMs: node.elapsedMs,
        timestamp: node.startedAt,
        handle: node.handle,
        running: node.status === 'running',
      });
    }

    if (presentation.closing && memberNodes.length > 0) {
      const synthesisStep = (run.steps ?? []).find(
        (step) =>
          step.name === 'Council._synthesis' ||
          step.name.endsWith('._synthesis') ||
          step.name.toLowerCase().includes('synthesis'),
      );
      const memberHandles = new Set(memberNodes.map((m) => m.handle).filter(Boolean));
      const synthesisCall = run.calls.find(
        (call) =>
          call.kind !== 'ask' &&
          (!call.handle || !memberHandles.has(call.handle)) &&
          (call.title?.toLowerCase() === 'synthesis' || call.label?.toLowerCase() === 'synthesis'),
      );
      const synthesisTiming = synthesisStep?.invocation
        ? run.timings?.[synthesisStep.invocation]
        : synthesisCall?.handle
          ? run.timings?.[synthesisCall.handle]
          : undefined;
      const synthesisTask = synthesisCall?.handle
        ? agentTasks?.get(synthesisCall.handle)
        : undefined;
      const closingStartedAt =
        synthesisStep?.started_at ?? synthesisTiming?.created_at ?? synthesisTask?.created_at;
      const closingSettledAt =
        synthesisStep?.completed_at ??
        synthesisTiming?.terminal_at ??
        synthesisTiming?.updated_at ??
        synthesisTask?.updated_at;
      const startMs = closingStartedAt ? Date.parse(closingStartedAt) : NaN;
      const endMs = closingSettledAt ? Date.parse(closingSettledAt) : NaN;
      const closingElapsedMs =
        Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
          ? endMs - startMs
          : undefined;
      const rawStepUsage =
        synthesisStep?.usage ??
        (synthesisStep?.invocation ? run.usage?.steps?.[synthesisStep.invocation] : undefined);
      const closingStepUsage =
        rawStepUsage && rawStepUsage.total_tokens > 0
          ? {
              totalTokens: rawStepUsage.total_tokens,
              tokensInput: rawStepUsage.tokens_input,
              tokensOutput: rawStepUsage.tokens_output,
              tokensCached: rawStepUsage.tokens_cached,
              ...(rawStepUsage.model ? { model: rawStepUsage.model } : {}),
            }
          : undefined;
      const closingNode = registerNode({
        id: 'flow:closing',
        role: 'closing',
        label: capitalizeLabel(presentation.closing.label),
        agent: rootAgent,
        status: presentation.closing.state.value,
        statusLabel: presentation.closing.state.label,
        ...(synthesisCall?.handle ? { handle: synthesisCall.handle } : {}),
        ...(closingElapsedMs !== undefined ? { elapsedMs: closingElapsedMs } : {}),
        ...(closingStartedAt ? { startedAt: closingStartedAt } : {}),
        ...(closingSettledAt ? { settledAt: closingSettledAt } : {}),
        ...(closingStepUsage ? { stepUsage: closingStepUsage } : {}),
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
