import type { ScienceEntry } from '@clio/core/v3';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ChevronRightIcon } from 'lucide-react';
import { useRef } from 'react';
import { cn } from '@/lib/utils';
import { EntryKindIcon, ScienceStatus } from './science-log-icons';
import { ENTRY_TYPE_LABELS } from './science-log-model';
import { ApplyViewport, GraphControls } from './graph-controls';
import { fitColumns, fitHeight, topLeftViewport, usePaneSize } from './graph-fit';
import { GraphEdgeFade } from './graph-edge-fade';
import {
  STUDY_GRAPH_NODE,
  studyGraphColumns,
  withColumnGap,
  type StudyGraphLayout,
} from './study-graph-layout';
import type { StudyGraphNode } from './study-graph-model';
import { ph, t } from '@lingui/core/macro';

interface EntryNodeData extends Record<string, unknown> {
  entry: StudyGraphNode;
  selected: boolean;
  vertical: boolean;
  onSelect: (id: string) => void;
  onToggleGroup?: (id: string) => void;
}
type EntryNode = Node<EntryNodeData, 'science-entry'>;
const nodeTypes = { 'science-entry': EntryCard };
const { width, height } = STUDY_GRAPH_NODE;
/** Opens readable without clipping cards; Fit brings the whole graph into view. */
const OPEN_FLOOR = 0.65;
/** Fit (the controls' frame button) zooms out this far so the whole study is in view. */
const FIT_FLOOR = 0.12;

export interface StudyGraphProps {
  graph: StudyGraphLayout;
  selectedEntry?: string;
  onSelectEntry: (id: string) => void;
  /** Expand a folded observation group in place. */
  onToggleGroup?: (groupId: string) => void;
}

/**
 * The study's recorded links, left-to-right on wide panes or top-to-bottom on narrow
 * panes, with automatic fitting so cards never clip off-screen.
 */
export function StudyGraph({
  graph,
  selectedEntry,
  onSelectEntry,
  onToggleGroup,
}: StudyGraphProps) {
  const container = useRef<HTMLDivElement>(null);
  const size = usePaneSize(container);
  const vertical = graph.direction === 'vertical';
  const fit = fitColumns(size?.w, studyGraphColumns(graph.nodes), width, OPEN_FLOOR);
  const placed = vertical ? graph.nodes : withColumnGap(graph.nodes, fit.gap);
  const wide = placed.length ? Math.max(...placed.map((node) => node.position.x)) + width : 0;
  const tall = placed.length ? Math.max(...placed.map((node) => node.position.y)) + height : 0;
  const nodes: EntryNode[] = placed.map(({ entry, ...node }) => ({
    ...node,
    data: {
      entry,
      selected:
        node.id === selectedEntry ||
        Boolean(selectedEntry && entry.members?.includes(selectedEntry)),
      vertical,
      onSelect: onSelectEntry,
      onToggleGroup,
    },
  }));
  const viewport = vertical
    ? {
        x: Math.max(16, ((size?.w ?? 360) - wide * Math.min(1, ((size?.w ?? 360) - 32) / Math.max(wide, 1))) / 2),
        y: 16,
        zoom: Math.max(OPEN_FLOOR, Math.min(1, ((size?.w ?? 360) - 32) / Math.max(wide, 1))),
      }
    : topLeftViewport(fitHeight(fit, size?.h, tall, OPEN_FLOOR));
  return (
    <section
      aria-label={t`Study relationship graph`}
      className="relative h-full min-h-0 min-w-0 overflow-hidden bg-background"
      ref={container}
    >
      <ReactFlow<EntryNode, Edge>
        key={`${graph.direction}:${graph.focused ? `entry:${graph.focused}` : `study:${graph.nodes.length}`}`}
        defaultViewport={viewport}
        nodes={nodes}
        edges={graph.edges}
        nodeTypes={nodeTypes}
        minZoom={FIT_FLOOR}
        maxZoom={1.8}
        nodesDraggable={false}
        nodesConnectable={false}
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
      >
        <ApplyViewport viewport={viewport} />
        <GraphEdgeFade width={wide} height={tall} />
        <Background color="var(--border)" gap={16} size={1.2} variant={BackgroundVariant.Dots} />
        <GraphControls label={t`Study graph controls`} region={container} />
      </ReactFlow>
    </section>
  );
}

const HANDLE = '!size-0 !min-h-0 !min-w-0 !border-0 !opacity-0';

function EntryCard({ data }: NodeProps<EntryNode>) {
  const { entry, vertical } = data;
  const isGroup = Boolean(entry.members?.length);
  const type: ScienceEntry['type'] = isGroup
    ? 'observation'
    : entry.kind in ENTRY_TYPE_LABELS
      ? (entry.kind as ScienceEntry['type'])
      : 'unknown';
  const kind = isGroup ? t`Observations` : ENTRY_TYPE_LABELS[type];
  return (
    <div className="relative" style={{ width, height }}>
      <Handle
        className={HANDLE}
        position={vertical ? Position.Bottom : Position.Right}
        type="target"
      />
      <button
        aria-expanded={isGroup ? false : undefined}
        aria-label={t`${kind}: ${ph({ title: entry.title })}, ${ph({ state: entry.state.label })}`}
        aria-pressed={isGroup ? undefined : data.selected}
        className={cn(
          'nodrag nopan grid h-full w-full grid-cols-[14px_minmax(0,1fr)] content-center gap-x-2 gap-y-0.5 rounded-lg border bg-card px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring',
          entry.missing
            ? 'cursor-not-allowed border-dashed text-muted-foreground'
            : 'cursor-pointer hover:border-foreground/25 hover:bg-hover',
          entry.state.tone === 'refuted' && 'border-dashed border-destructive/60',
          data.selected && 'border-primary ring-1 ring-primary',
        )}
        disabled={entry.missing}
        onClick={() =>
          isGroup && data.onToggleGroup ? data.onToggleGroup(entry.id) : data.onSelect(entry.id)
        }
        data-hint={entry.hint}
        type="button"
      >
        <EntryKindIcon className="row-span-3 mt-0.5 text-muted-foreground" type={type} />
        <span className="flex min-w-0 items-center justify-between gap-1 text-[0.65625rem] leading-3 text-muted-foreground">
          <span className="truncate font-medium">{kind}</span>
          <ScienceStatus className="px-1.5 py-0 text-[0.65625rem] leading-3.5" state={entry.state} />
        </span>
        <span className="line-clamp-2 text-xs leading-tight font-semibold break-words text-foreground">
          {entry.title}
        </span>
        {isGroup ? (
          <span className="flex items-center gap-0.5 text-[0.65625rem] leading-3 text-primary">
            {t`Expand observations`}
            <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
          </span>
        ) : null}
      </button>
      <Handle
        className={HANDLE}
        position={vertical ? Position.Top : Position.Left}
        type="source"
      />
    </div>
  );
}
