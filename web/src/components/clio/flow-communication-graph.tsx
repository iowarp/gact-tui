import dagre from '@dagrejs/dagre';
import type { FlowRun } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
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
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowDownIcon, ArrowRightIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { useRepository } from '@/hooks/use-repository';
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

const NODE_WIDTH = 204;
const NODE_HEIGHT = 82;

function layoutGraph(
  nodes: CommFlowNode[],
  edges: Edge[],
  direction: LayoutDirection,
): CommFlowNode[] {
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: direction, nodesep: 42, ranksep: 68 });
  for (const node of nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of edges) {
    graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);
  return nodes.map((node) => {
    const position = graph.node(node.id) ?? { x: NODE_WIDTH / 2, y: NODE_HEIGHT / 2 };
    return {
      ...node,
      position: { x: position.x - NODE_WIDTH / 2, y: position.y - NODE_HEIGHT / 2 },
    };
  });
}

function CommNodeCard({ data }: NodeProps<CommFlowNode>) {
  const { node, direction, selected } = data;
  const targetPosition = direction === 'TB' ? Position.Top : Position.Left;
  const sourcePosition = direction === 'TB' ? Position.Bottom : Position.Right;
  return (
    <div
      className={cn(
        'w-[204px] cursor-pointer rounded-lg border bg-background px-3 py-2 text-left shadow-sm transition-colors hover:border-primary',
        selected ? 'border-primary ring-2 ring-primary/25' : 'border-border',
      )}
      data-slot="flow-comm-node"
    >
      <Handle
        className="!size-0 !border-0 !bg-transparent"
        position={targetPosition}
        type="target"
      />
      <p className="truncate text-xs font-semibold text-foreground">{node.label}</p>
      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{node.agent}</p>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <ClioStatus className="py-0.5" label={node.statusLabel} value={node.status} />
        {node.elapsedMs !== undefined ? (
          <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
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
  const [direction, setDirection] = useState<LayoutDirection>(layout === 'wide' ? 'LR' : 'TB');
  const [selection, setSelection] = useState<FlowCommSelection>(undefined);

  const provenance = useQuery({
    queryKey: queryKeys.key('execution-provenance', settings.endpoint, sessionId),
    enabled: Boolean(sessionId),
    queryFn: ({ signal }) =>
      repository.executionProvenance(sessionId!, { includeChildren: true }, signal),
    staleTime: 10_000,
    retry: false,
  });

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
      }),
    [handle, label, presentation, provenance.data, run, subagents, tools],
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
            fontSize: 10,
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

  const rfNodes = useMemo<CommFlowNode[]>(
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
          className={cn(
            'w-full min-w-0 overflow-hidden rounded-lg border bg-card/30',
            layout === 'wide' ? 'h-[480px]' : 'h-[320px]',
          )}
        >
          <ReactFlow
            edges={rfEdges}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            nodes={rfNodes}
            nodesConnectable={false}
            nodesDraggable={false}
            nodeTypes={NODE_TYPES}
            onEdgeClick={(_event, edge) => setSelection({ kind: 'edge', id: edge.id })}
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

        <FlowCommunicationInspector
          edges={model.edges}
          nodes={model.nodes}
          onOpenHandle={onOpenHandle}
          onSelect={setSelection}
          selection={selection}
        />
      </div>
    </section>
  );
}
