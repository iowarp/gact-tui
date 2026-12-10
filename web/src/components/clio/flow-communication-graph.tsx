import dagre from '@dagrejs/dagre';
import { sessionAgentRef, type AgentTaskRecord, type FlowRun } from '@clio/core/v3';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AlertTriangleIcon, ArrowDownIcon, ArrowRightIcon, WrenchIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { useRepository } from '@/hooks/use-repository';
import { useSessionAgent } from '@/hooks/use-session-agent';
import { formatDuration } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import {
  FlowCommunicationInspector,
  type FlowCommSelection,
} from './flow-communication-inspector';
import {
  buildFlowCommunicationModel,
  type FlowCommNode,
} from './flow-communication-model';
import {
  resolveMemberOutcome,
  summarizeTranscriptMetrics,
  useFlowMembersTranscripts,
  type MemberOutcome,
} from './flow-member-transcript';
import { FlowParallelTimeline } from './flow-timeline';
import { ClioStatus } from './status';
import type { SubagentOpenTarget } from './subagent-card';
import { ph, plural, t } from '@lingui/core/macro';

type LayoutDirection = 'LR' | 'TB';

interface CommNodeData extends Record<string, unknown> {
  node: FlowCommNode;
  direction: LayoutDirection;
  selected: boolean;
  hideAgent: boolean;
  toolCount?: number;
  failedToolCount?: number;
  outcome: MemberOutcome;
}

type CommFlowNode = Node<CommNodeData, 'comm'>;

const NODE_WIDTH = 168;
const MIN_READABLE_ZOOM = 0.72;
const CANVAS_PAD = 12;

function estimateNodeHeight(data: CommNodeData): number {
  const { node, hideAgent, toolCount, outcome } = data;
  const showRole = Boolean(node.fullRole && node.fullRole !== node.label);
  const showAgent = !hideAgent && Boolean(node.agent && node.agent !== node.label);
  const showFooter =
    outcome.kind !== 'done' ||
    Boolean(toolCount && toolCount > 0) ||
    node.elapsedMs !== undefined;
  let height = 38; // padding + 1-line title
  if (node.label.length > 20) height += 16; // wraps to 2 lines
  if (showRole) height += 30; // 2-line perspective subtitle
  if (showAgent) height += 18;
  if (showFooter) height += 24;
  return height;
}

function layoutGraph(
  nodes: CommFlowNode[],
  edges: Edge[],
  direction: LayoutDirection,
): { nodes: CommFlowNode[]; width: number; height: number } {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: direction, nodesep: 12, ranksep: 38 });
  const heights = new Map<string, number>();
  for (const node of nodes) {
    const h = estimateNodeHeight(node.data);
    heights.set(node.id, h);
    graph.setNode(node.id, { width: NODE_WIDTH, height: h });
  }
  for (const edge of edges) {
    graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);
  const rawPositions = nodes.map((node) => {
    const h = heights.get(node.id) ?? 44;
    const position = graph.node(node.id) ?? { x: NODE_WIDTH / 2, y: h / 2 };
    return { x: position.x - NODE_WIDTH / 2, y: position.y - h / 2, h };
  });
  // Preserve natural declaration order (Member 1, 2, 3 left-to-right in TB /
  // top-to-bottom in LR) for sibling nodes sharing the same dagre rank.
  const rankGroups = new Map<number, number[]>();
  rawPositions.forEach((pos, idx) => {
    const rankKey = Math.round(direction === 'TB' ? pos.y + pos.h / 2 : pos.x);
    const group = rankGroups.get(rankKey);
    if (group) group.push(idx);
    else rankGroups.set(rankKey, [idx]);
  });
  for (const indices of rankGroups.values()) {
    if (indices.length <= 1) continue;
    const sortedSlots = indices
      .map((i) => (direction === 'TB' ? rawPositions[i].x : rawPositions[i].y))
      .sort((a, b) => a - b);
    indices.forEach((nodeIdx, slotIdx) => {
      if (direction === 'TB') rawPositions[nodeIdx].x = sortedSlots[slotIdx];
      else rawPositions[nodeIdx].y = sortedSlots[slotIdx];
    });
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const laidOut = nodes.map((node, index) => {
    const { x, y, h } = rawPositions[index];
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + NODE_WIDTH);
    maxY = Math.max(maxY, y + h);
    return {
      ...node,
      position: { x, y },
    };
  });
  const width = Number.isFinite(maxX - minX) ? Math.max(NODE_WIDTH, maxX - minX) : NODE_WIDTH;
  const height = Number.isFinite(maxY - minY) ? Math.max(44, maxY - minY) : 44;
  return { nodes: laidOut, width, height };
}

function CommNodeCard({ data }: NodeProps<CommFlowNode>) {
  const { node, direction, selected, hideAgent, toolCount, failedToolCount, outcome } = data;
  const targetPosition = direction === 'TB' ? Position.Top : Position.Left;
  const sourcePosition = direction === 'TB' ? Position.Bottom : Position.Right;
  const showRole = Boolean(node.fullRole && node.fullRole !== node.label);
  const showAgent = !hideAgent && Boolean(node.agent && node.agent !== node.label);
  const showStatus = outcome.kind !== 'done';
  const showFooter =
    showStatus || Boolean(toolCount && toolCount > 0) || node.elapsedMs !== undefined;
  const statusValue =
    outcome.kind === 'failed'
      ? 'failed'
      : outcome.kind === 'blocked' || outcome.kind === 'partial'
        ? 'waiting_user'
        : outcome.kind === 'running'
          ? 'running'
          : outcome.kind === 'queued'
            ? 'queued'
            : 'completed';
  return (
    <div
      aria-label={node.label}
      aria-pressed={selected}
      className={cn(
        'flex w-[168px] cursor-pointer flex-col rounded-lg border bg-background px-2.5 py-2 text-left shadow-sm transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary',
        selected ? 'border-primary ring-2 ring-primary/25' : 'border-border',
      )}
      data-slot="flow-comm-node"
      role="button"
      tabIndex={0}
    >
      <Handle
        className="!size-0 !border-0 !bg-transparent"
        position={targetPosition}
        type="target"
      />
      <p
        className="line-clamp-2 text-sm font-semibold leading-snug text-foreground"
        title={node.fullRole || node.label}
      >
        {node.label}
      </p>
      {showRole ? (
        <p
          className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground"
          title={node.fullRole}
        >
          {node.fullRole}
        </p>
      ) : null}
      {showAgent ? (
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={node.agent}>
          {node.agent}
        </p>
      ) : null}
      {showFooter ? (
        <div className="mt-1.5 flex items-center justify-between gap-1.5">
          {showStatus ? (
            <ClioStatus className="py-0.5" label={outcome.label} value={statusValue} />
          ) : (
            <span />
          )}
          <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            {toolCount && toolCount > 0 ? (
              <span
                className="inline-flex items-center gap-0.5 tabular-nums"
                title={
                  failedToolCount && failedToolCount > 0
                    ? t`${plural(toolCount, { one: '# tool', other: '# tools' })}, ${plural(failedToolCount, { one: '# failed', other: '# failed' })}`
                    : plural(toolCount, { one: '# tool call', other: '# tool calls' })
                }
              >
                <WrenchIcon aria-hidden="true" className="size-3" />
                {toolCount}
                {failedToolCount && failedToolCount > 0 ? (
                  <span className="inline-flex items-center gap-0.5 font-medium text-warning-foreground">
                    <AlertTriangleIcon aria-hidden="true" className="size-3 text-warning" />
                    {failedToolCount}
                  </span>
                ) : null}
              </span>
            ) : null}
            {node.elapsedMs !== undefined ? (
              <span className="tabular-nums">
                {formatDuration(node.elapsedMs, 'short')}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      <Handle
        className="!size-0 !border-0 !bg-transparent"
        position={sourcePosition}
        type="source"
      />
    </div>
  );
}

const NODE_TYPES = { comm: CommNodeCard };

export function FlowCommunicationView({
  run,
  presentation,
  sessionId,
  handle,
  label,
  layout = 'panel',
  onOpenHandle,
}: {
  run: FlowRun;
  presentation: FlowPresentation;
  sessionId?: string;
  handle: string;
  label?: string;
  layout?: 'panel' | 'wide';
  onOpenHandle: (handle: string, target?: SubagentOpenTarget) => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const subagents = useLiveStore((state) => state.entities.subagents);
  const tools = useLiveStore((state) => state.entities.tools);
  const session = useLiveStore((state) =>
    sessionId ? state.entities.sessions[sessionId] : undefined,
  );
  const { agent: sessionAgent } = useSessionAgent(sessionId);
  const [direction, setDirection] = useState<LayoutDirection>(layout === 'wide' ? 'LR' : 'TB');
  const [selection, setSelection] = useState<FlowCommSelection>(undefined);
  const frameRef = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const rfInstanceRef = useRef<ReactFlowInstance<CommFlowNode, Edge> | null>(null);

  const provenance = useQuery({
    queryKey: queryKeys.key('execution-provenance', settings.endpoint, sessionId),
    enabled: Boolean(sessionId),
    queryFn: ({ signal }) =>
      repository.executionProvenance(sessionId!, { includeChildren: true }, signal),
    staleTime: 10_000,
    retry: false,
  });

  const participantHandles = useMemo(() => {
    const unique = new Set<string>();
    if (handle) unique.add(handle);
    if (run.root_handle) unique.add(run.root_handle);
    for (const step of presentation.steps) if (step.handle) unique.add(step.handle);
    for (const member of presentation.members) if (member.handle) unique.add(member.handle);
    return [...unique];
  }, [handle, presentation.members, presentation.steps, run.root_handle]);

  const taskQueries = useQueries({
    queries: participantHandles.map((taskHandle) => ({
      queryKey: queryKeys.key('flow-task-record', settings.endpoint, taskHandle),
      queryFn: ({ signal }: { signal: AbortSignal }) => repository.agentTask(taskHandle, signal),
      staleTime: 30_000,
      retry: false,
    })),
  });

  const agentTasks = useMemo(() => {
    const map = new Map<string, AgentTaskRecord>();
    participantHandles.forEach((taskHandle, index) => {
      const data = taskQueries[index]?.data;
      if (data) map.set(taskHandle, data);
    });
    return map;
  }, [participantHandles, taskQueries]);

  const agentRef = sessionAgent.data?.resolution.agent.ref || sessionAgentRef(session);
  const sessionAgentName =
    sessionAgent.data?.resolution.agent.name ||
    sessionAgent.data?.resolution.agent.id ||
    agentRef ||
    undefined;
  const sessionModel = session?.model_id || session?.provider_id || undefined;

  const model = useMemo(
    () =>
      buildFlowCommunicationModel({
        run,
        presentation,
        rootHandle: handle,
        label,
        provenance: provenance.data,
        subagents,
        tools,
        agentTasks,
        sessionAgentName,
        sessionModel,
        agentRef,
      }),
    [
      agentRef,
      agentTasks,
      handle,
      label,
      presentation,
      provenance.data,
      run,
      sessionAgentName,
      sessionModel,
      subagents,
      tools,
    ],
  );

  const rfEdges = useMemo<Edge[]>(
    () =>
      model.edges.map((edge) => {
        const isSelected = selection?.kind === 'edge' && selection.id === edge.id;
        // Standard delegation/result edges are explained once in the header legend
        // instead of repeating "Delegates" / "Returns" on every edge.
        const showInlineLabel =
          isSelected || (edge.kind !== 'delegation' && edge.kind !== 'result');
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          ...(showInlineLabel ? { label: edge.label } : {}),
          animated: edge.running,
          selected: isSelected,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: isSelected ? 'var(--primary)' : 'var(--muted-foreground)',
          },
          style: {
            cursor: 'pointer',
            stroke: isSelected ? 'var(--primary)' : 'var(--muted-foreground)',
            strokeWidth: isSelected ? 2.2 : 1.4,
          },
          labelStyle: {
            fontSize: 11,
            fill: isSelected ? 'var(--primary)' : 'var(--muted-foreground)',
            cursor: 'pointer',
          },
          labelBgStyle: {
            fill: 'var(--background)',
            fillOpacity: 0.9,
          },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 4,
        };
      }),
    [model.edges, selection],
  );

  const sharedAgent = useMemo(() => {
    const distinct = new Set(
      model.nodes.map((node) => node.agent?.trim()).filter((value): value is string => Boolean(value)),
    );
    return distinct.size === 1 ? [...distinct][0] : undefined;
  }, [model.nodes]);

  const edgeLegend = useMemo(() => {
    const kinds = new Set(model.edges.map((edge) => edge.kind));
    if (kinds.has('delegation') && kinds.has('result')) return t`Delegates → Returns`;
    if (kinds.has('delegation')) return t`Delegates`;
    if (kinds.has('result')) return t`Returns`;
    return undefined;
  }, [model.edges]);

  const memberTranscriptRequests = useMemo(
    () =>
      model.nodes.map((node) => {
        const taskRecord = node.handle ? agentTasks.get(node.handle) : undefined;
        return {
          id: node.id,
          childSessionId: taskRecord?.child_session_id || undefined,
          settled: node.status !== 'running' && node.status !== 'queued',
        };
      }),
    [agentTasks, model.nodes],
  );

  const memberTranscripts = useFlowMembersTranscripts(memberTranscriptRequests);

  const memberMetricsMap = useMemo(() => {
    const map = new Map<string, { toolCount: number; failedToolCount: number }>();
    for (const [nodeId, snapshot] of memberTranscripts) {
      const metrics = summarizeTranscriptMetrics(snapshot);
      if (metrics && metrics.toolCount > 0) {
        map.set(nodeId, {
          toolCount: metrics.toolCount,
          failedToolCount: metrics.failedToolCount,
        });
      }
    }
    return map;
  }, [memberTranscripts]);

  const outcomesById = useMemo(() => {
    const map = new Map<string, MemberOutcome>();
    for (const node of model.nodes) {
      map.set(node.id, resolveMemberOutcome(node.status, node.explicitOutcome));
    }
    return map;
  }, [model.nodes]);

  const inspectorRef = useRef<HTMLDivElement>(null);
  const selectAndReveal = useCallback((next: FlowCommSelection | undefined) => {
    setSelection(next);
    if (next) {
      requestAnimationFrame(() => {
        inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  }, []);

  const chronologicalEdges = useMemo(() => {
    const withIndex = model.edges.map((edge, index) => ({
      edge,
      index,
      ms: edge.timestamp ? Date.parse(edge.timestamp) : Number.NaN,
    }));
    withIndex.sort((a, b) => {
      const aHas = Number.isFinite(a.ms);
      const bHas = Number.isFinite(b.ms);
      if (aHas && bHas && a.ms !== b.ms) return a.ms - b.ms;
      return a.index - b.index;
    });
    return withIndex.map((item) => item.edge);
  }, [model.edges]);

  const hideNodeAgent = Boolean(sharedAgent);

  const laidOut = useMemo(
    () =>
      layoutGraph(
        model.nodes.map((node) => {
          const metric = memberMetricsMap.get(node.id);
          return {
            id: node.id,
            type: 'comm' as const,
            position: { x: 0, y: 0 },
            data: {
              node,
              direction,
              selected: selection?.kind === 'node' && selection.id === node.id,
              hideAgent: hideNodeAgent,
              toolCount: metric?.toolCount,
              failedToolCount: metric?.failedToolCount,
              outcome:
                outcomesById.get(node.id) ??
                resolveMemberOutcome(node.status, node.explicitOutcome),
            },
          };
        }),
        rfEdges,
        direction,
      ),
    [direction, hideNodeAgent, memberMetricsMap, model.nodes, outcomesById, rfEdges, selection],
  );

  const rfNodes = laidOut.nodes;
  const minReadableWidth = Math.ceil(laidOut.width * MIN_READABLE_ZOOM + CANVAS_PAD * 2);
  const canvasHeight = Math.max(
    layout === 'wide' ? 440 : 320,
    Math.min(640, Math.ceil(laidOut.height + CANVAS_PAD * 2)),
  );
  const needsHorizontalScroll = frameWidth > 0 && minReadableWidth - frameWidth > 16;
  const canvasWidth = needsHorizontalScroll ? minReadableWidth : undefined;

  const fitGraph = useCallback(() => {
    const instance = rfInstanceRef.current;
    if (!instance) return;
    requestAnimationFrame(() => {
      void instance.fitView({
        padding: 0.05,
        minZoom: 0.65,
        maxZoom: 1,
        duration: 0,
      });
    });
  }, []);

  const syncScrollCue = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const overflow = frame.scrollWidth - frame.clientWidth;
    setHasHorizontalOverflow(overflow > 16);
    const remaining = overflow - frame.scrollLeft;
    setCanScrollRight(overflow > 16 && remaining > 6);
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => {
      const nextWidth = Math.floor(frame.clientWidth);
      setFrameWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      syncScrollCue();
      fitGraph();
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [fitGraph, syncScrollCue]);

  useEffect(() => {
    syncScrollCue();
    fitGraph();
  }, [canvasHeight, canvasWidth, direction, fitGraph, rfEdges.length, rfNodes.length, syncScrollCue]);

  return (
    <section
      aria-label={t`Flow communication graph`}
      className="grid min-w-0 gap-3"
      data-slot="flow-communication-view"
    >
      <FlowParallelTimeline
        nodes={model.nodes}
        onSelectNode={(nodeId) => selectAndReveal({ kind: 'node', id: nodeId })}
        outcomes={outcomesById}
        selectedNodeId={selection?.kind === 'node' ? selection.id : undefined}
        transcripts={memberTranscripts}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span>
            {plural(model.nodes.length, { one: '# participant', other: '# participants' })},{' '}
            {plural(model.edges.length, { one: '# exchange', other: '# exchanges' })}
          </span>
          {edgeLegend ? (
            <span className="text-muted-foreground/80">{edgeLegend}</span>
          ) : null}
          {sharedAgent ? (
            <span className="truncate text-muted-foreground/85" title={sharedAgent}>
              {sharedAgent}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1" role="group" aria-label={t`Graph direction`}>
          <Button
            aria-pressed={direction === 'LR'}
            className="cursor-pointer"
            onClick={() => setDirection('LR')}
            size="xs"
            variant={direction === 'LR' ? 'secondary' : 'ghost'}
          >
            <ArrowRightIcon aria-hidden="true" className="size-3" />
            {t`Left to right`}
          </Button>
          <Button
            aria-pressed={direction === 'TB'}
            className="cursor-pointer"
            onClick={() => setDirection('TB')}
            size="xs"
            variant={direction === 'TB' ? 'secondary' : 'ghost'}
          >
            <ArrowDownIcon aria-hidden="true" className="size-3" />
            {t`Top to bottom`}
          </Button>
        </div>
      </div>

      <div
        className={cn(
          'grid min-w-0 gap-3',
          layout === 'wide' ? 'lg:grid-cols-[minmax(0,1fr)_25rem]' : 'grid-cols-1',
        )}
      >
        <div className="min-w-0">
          <div className="relative min-w-0">
            <div
              className="clio-scrollbar w-full min-w-0 overflow-x-auto overflow-y-hidden rounded-lg border bg-card/30"
              onScroll={syncScrollCue}
              ref={frameRef}
            >
              <div
                style={{
                  width: canvasWidth ? `${canvasWidth}px` : '100%',
                  height: `${canvasHeight}px`,
                }}
              >
                <ReactFlow
                  edges={rfEdges}
                  fitView
                  fitViewOptions={{ padding: 0.05, minZoom: MIN_READABLE_ZOOM, maxZoom: 1 }}
                  maxZoom={1.5}
                  minZoom={0.5}
                  nodes={rfNodes}
                  nodesConnectable={false}
                  nodesDraggable={false}
                  nodeTypes={NODE_TYPES}
                  onEdgeClick={(_event, edge) => selectAndReveal({ kind: 'edge', id: edge.id })}
                  onInit={(instance) => {
                    rfInstanceRef.current = instance;
                    fitGraph();
                  }}
                  onNodeClick={(_event, node) => selectAndReveal({ kind: 'node', id: node.id })}
                  onPaneClick={() => setSelection(undefined)}
                  proOptions={{ hideAttribution: true }}
                  style={
                    {
                      '--xy-controls-button-background-color': 'var(--card)',
                      '--xy-controls-button-background-color-hover': 'var(--hover)',
                      '--xy-controls-button-color': 'var(--foreground)',
                      '--xy-controls-button-color-hover': 'var(--foreground)',
                      '--xy-controls-button-border-color': 'var(--border)',
                    } as React.CSSProperties
                  }
                >
                  <Background gap={18} size={1} />
                  <Controls showInteractive={false} />
                </ReactFlow>
              </div>
            </div>
            {hasHorizontalOverflow && canScrollRight ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-px right-px w-10 rounded-r-lg bg-gradient-to-l from-background/90 via-background/45 to-transparent"
              />
            ) : null}
          </div>
          {hasHorizontalOverflow ? (
            <p className="mt-1.5 text-right text-xs text-muted-foreground">
              {t`Scroll horizontally to see all participants`}
            </p>
          ) : null}
        </div>

        <div className="min-w-0" ref={inspectorRef}>
          <FlowCommunicationInspector
            edges={model.edges}
            nodes={model.nodes}
            onOpenHandle={onOpenHandle}
            onSelect={selectAndReveal}
            outcomes={outcomesById}
            selection={selection}
            sessionId={sessionId}
            transcripts={memberTranscripts}
          />
        </div>
      </div>

      {chronologicalEdges.length > 0 ? (
        <section
          aria-label={t`Messages between participants`}
          className="grid min-w-0 gap-1.5 rounded-lg border bg-card/30 p-3"
          data-slot="flow-messages-log"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-foreground">
              {t`Messages (${ph({ count: chronologicalEdges.length })})`}
            </h3>
            <span className="text-[11px] text-muted-foreground">
              {t`Select a message to highlight it in the graph`}
            </span>
          </div>
          <ol className="grid min-w-0 gap-1">
            {chronologicalEdges.map((edge, idx) => {
              const isEdgeSelected = selection?.kind === 'edge' && selection.id === edge.id;
              const isLinkedToSelectedNode =
                selection?.kind === 'node' &&
                (edge.source === selection.id || edge.target === selection.id);
              const preview = (edge.result || edge.message || '').replace(/\s+/g, ' ').trim();
              return (
                <li key={edge.id}>
                  <button
                    aria-pressed={isEdgeSelected}
                    className={cn(
                      'grid w-full cursor-pointer gap-0.5 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors hover:border-primary/60 hover:bg-hover',
                      isEdgeSelected
                        ? 'border-primary bg-primary/8'
                        : isLinkedToSelectedNode
                          ? 'border-primary/40 bg-primary/4'
                          : 'border-transparent bg-background/60',
                    )}
                    onClick={() => selectAndReveal({ kind: 'edge', id: edge.id })}
                    type="button"
                  >
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className="flex min-w-0 flex-1 items-center gap-1 font-medium text-foreground">
                        <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                          {idx + 1}.
                        </span>
                        <span className="max-w-[42%] shrink-0 truncate">{edge.sourceLabel}</span>
                        <ArrowRightIcon
                          aria-hidden="true"
                          className="size-3 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate">{edge.targetLabel}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{edge.label}</span>
                        {edge.elapsedMs !== undefined ? (
                          <span className="tabular-nums">
                            {formatDuration(edge.elapsedMs, 'short')}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    {preview ? (
                      <p className="line-clamp-1 text-[11px] text-muted-foreground">{preview}</p>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
    </section>
  );
}
