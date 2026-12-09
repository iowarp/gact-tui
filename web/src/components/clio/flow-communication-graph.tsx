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
import { ArrowDownIcon, ArrowRightIcon } from 'lucide-react';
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
import { ClioStatus } from './status';
import type { SubagentOpenTarget } from './subagent-card';
import { plural, t } from '@lingui/core/macro';

type LayoutDirection = 'LR' | 'TB';

interface CommNodeData extends Record<string, unknown> {
  node: FlowCommNode;
  direction: LayoutDirection;
  selected: boolean;
}

type CommFlowNode = Node<CommNodeData, 'comm'>;

const NODE_WIDTH = 176;
const NODE_HEIGHT = 104;
const MIN_READABLE_ZOOM = 0.74;
const CANVAS_PAD = 16;

function layoutGraph(
  nodes: CommFlowNode[],
  edges: Edge[],
  direction: LayoutDirection,
): { nodes: CommFlowNode[]; width: number; height: number } {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: direction, nodesep: 16, ranksep: 48 });
  for (const node of nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of edges) {
    graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);
  const rawPositions = nodes.map((node) => {
    const position = graph.node(node.id) ?? { x: NODE_WIDTH / 2, y: NODE_HEIGHT / 2 };
    return { x: position.x - NODE_WIDTH / 2, y: position.y - NODE_HEIGHT / 2 };
  });
  // Preserve natural declaration order (Member 1, 2, 3 left-to-right in TB /
  // top-to-bottom in LR) for sibling nodes sharing the same dagre rank.
  const rankGroups = new Map<number, number[]>();
  rawPositions.forEach((pos, idx) => {
    const rankKey = Math.round(direction === 'TB' ? pos.y : pos.x);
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
    const { x, y } = rawPositions[index];
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + NODE_WIDTH);
    maxY = Math.max(maxY, y + NODE_HEIGHT);
    return {
      ...node,
      position: { x, y },
    };
  });
  const width = Number.isFinite(maxX - minX) ? Math.max(NODE_WIDTH, maxX - minX) : NODE_WIDTH;
  const height = Number.isFinite(maxY - minY) ? Math.max(NODE_HEIGHT, maxY - minY) : NODE_HEIGHT;
  return { nodes: laidOut, width, height };
}

function CommNodeCard({ data }: NodeProps<CommFlowNode>) {
  const { node, direction, selected } = data;
  const targetPosition = direction === 'TB' ? Position.Top : Position.Left;
  const sourcePosition = direction === 'TB' ? Position.Bottom : Position.Right;
  return (
    <div
      className={cn(
        'flex h-[104px] w-[176px] cursor-pointer flex-col rounded-lg border bg-background px-2.5 py-2 text-left shadow-sm transition-colors hover:border-primary',
        selected ? 'border-primary ring-2 ring-primary/25' : 'border-border',
      )}
      data-slot="flow-comm-node"
    >
      <Handle
        className="!size-0 !border-0 !bg-transparent"
        position={targetPosition}
        type="target"
      />
      <p className="line-clamp-2 text-sm font-semibold leading-snug text-foreground" title={node.label}>
        {node.label}
      </p>
      {node.agent && node.agent !== node.label ? (
        <p className="mt-0.5 truncate text-xs text-muted-foreground" title={node.agent}>
          {node.agent}
        </p>
      ) : null}
      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <ClioStatus className="py-0.5" label={node.statusLabel} value={node.status} />
        {node.elapsedMs !== undefined ? (
          <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
            {formatDuration(node.elapsedMs, 'compact')}
          </span>
        ) : null}
      </div>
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
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label: edge.label,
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

  const laidOut = useMemo(
    () =>
      layoutGraph(
        model.nodes.map((node) => ({
          id: node.id,
          type: 'comm' as const,
          position: { x: 0, y: 0 },
          data: {
            node,
            direction,
            selected: selection?.kind === 'node' && selection.id === node.id,
          },
        })),
        rfEdges,
        direction,
      ),
    [direction, model.nodes, rfEdges, selection],
  );

  const rfNodes = laidOut.nodes;
  const minReadableWidth = Math.ceil(laidOut.width * MIN_READABLE_ZOOM + CANVAS_PAD * 2);
  const canvasHeight = Math.max(
    layout === 'wide' ? 460 : 340,
    Math.min(640, Math.ceil(laidOut.height + CANVAS_PAD * 2)),
  );
  const needsHorizontalScroll = frameWidth > 0 && frameWidth < minReadableWidth;
  const canvasWidth = needsHorizontalScroll ? minReadableWidth : undefined;

  const fitGraph = useCallback(() => {
    const instance = rfInstanceRef.current;
    if (!instance) return;
    requestAnimationFrame(() => {
      void instance.fitView({
        padding: 0.08,
        minZoom: MIN_READABLE_ZOOM,
        maxZoom: 1,
        duration: 0,
      });
    });
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => {
      const nextWidth = Math.floor(frame.clientWidth);
      setFrameWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      fitGraph();
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [fitGraph]);

  useEffect(() => {
    fitGraph();
  }, [canvasHeight, canvasWidth, direction, fitGraph, rfEdges.length, rfNodes.length]);

  return (
    <section
      aria-label={t`Flow communication graph`}
      className="grid min-w-0 gap-3"
      data-slot="flow-communication-view"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {plural(model.nodes.length, { one: '# participant', other: '# participants' })},{' '}
          {plural(model.edges.length, { one: '# exchange', other: '# exchanges' })}
        </p>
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
          layout === 'wide' ? 'lg:grid-cols-[minmax(0,1fr)_22rem]' : 'grid-cols-1',
        )}
      >
        <div
          className="clio-scrollbar w-full min-w-0 overflow-x-auto overflow-y-hidden rounded-lg border bg-card/30"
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
              fitViewOptions={{ padding: 0.08, minZoom: MIN_READABLE_ZOOM, maxZoom: 1 }}
              maxZoom={1.5}
              minZoom={0.5}
              nodes={rfNodes}
              nodesConnectable={false}
              nodesDraggable={false}
              nodeTypes={NODE_TYPES}
              onEdgeClick={(_event, edge) => setSelection({ kind: 'edge', id: edge.id })}
              onInit={(instance) => {
                rfInstanceRef.current = instance;
                fitGraph();
              }}
              onNodeClick={(_event, node) => setSelection({ kind: 'node', id: node.id })}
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

        <FlowCommunicationInspector
          edges={model.edges}
          nodes={model.nodes}
          onOpenHandle={onOpenHandle}
          onSelect={setSelection}
          selection={selection}
          sessionId={sessionId}
        />
      </div>
    </section>
  );
}
