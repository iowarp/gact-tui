import type { ScienceStudy } from '@clio/core/v3';
import { graphlib, layout } from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import { useMemo } from 'react';
import { GRAPH_ARROW, GRAPH_EDGE_STYLE, GRAPH_GAP } from './graph-fit';
import {
  studyGraph,
  studyGraphNeighborhood,
  studyGraphOverview,
  type StudyGraphModel,
  type StudyGraphNode,
} from './study-graph-model';

/**
 * Each drawn entry's box, in graph units. The spec's card is 120 x 40 for short
 * titles; recorded titles run longer, so the card is wider and a little taller
 * to show the whole title on up to two lines instead of cutting it.
 */
export const STUDY_GRAPH_NODE = { width: 204, height: 64 };
const { width, height } = STUDY_GRAPH_NODE;

type PositionedEntry = Pick<Node, 'id' | 'position' | 'style'> & {
  type: 'science-entry';
  entry: StudyGraphNode;
};

export type StudyGraphScope = 'all' | 'linked';
export type StudyGraphDirection = 'horizontal' | 'vertical';

export interface StudyGraphLayout {
  /** Whether the study has any entry to draw. */
  empty: boolean;
  /** The entry the drawing is narrowed to, when the scope is the selection's links. */
  focused?: string;
  direction: StudyGraphDirection;
  nodes: PositionedEntry[];
  edges: Edge[];
  /** Entries drawn, counting each grouped observation. */
  entryCount: number;
  /** Recorded links drawn, counting each grouped link. */
  linkCount: number;
}

/**
 * The study graph's drawing: the whole study (or filtered/overview subset, with
 * an experiment's observations grouped as one node) or the selected entry with its
 * direct links. Adapts between horizontal (LR) and vertical (TB) flow.
 */
export function useStudyGraphLayout(
  study: ScienceStudy,
  selectedEntry: string | undefined,
  scope: StudyGraphScope,
  enabled = true,
  expandedGroups?: ReadonlySet<string>,
  direction: StudyGraphDirection = 'horizontal',
  allowedEntryIds?: ReadonlySet<string>,
): StudyGraphLayout | undefined {
  const effectiveStudy = useMemo(() => {
    if (!allowedEntryIds) return study;
    return {
      ...study,
      entries: study.entries.filter((entry) => allowedEntryIds.has(entry.id)),
    };
  }, [study, allowedEntryIds]);

  const model = useMemo(
    () => (enabled ? studyGraph(effectiveStudy) : undefined),
    [effectiveStudy, enabled],
  );
  const overview = useMemo(
    () => (model ? studyGraphOverview(effectiveStudy, model, expandedGroups) : undefined),
    [effectiveStudy, model, expandedGroups],
  );
  const focused = scope === 'linked' && selectedEntry ? selectedEntry : undefined;
  return useMemo(() => {
    if (!model || !overview) return undefined;
    const source = focused?.startsWith('group:') ? overview : model;
    const graph = layoutStudyGraph(
      focused ? studyGraphNeighborhood(source, focused) : overview,
      direction,
    );
    return {
      empty: !model.nodes.length,
      ...(focused ? { focused } : {}),
      direction,
      ...graph,
      entryCount: graph.nodes.reduce((total, { entry }) => total + (entry.members?.length ?? 1), 0),
      linkCount: graph.edges.reduce(
        (total, edge) => total + Number((edge.data as { count?: number } | undefined)?.count ?? 1),
        0,
      ),
    };
  }, [model, overview, focused, direction]);
}

function layoutStudyGraph(
  model: StudyGraphModel,
  direction: StudyGraphDirection,
): Pick<StudyGraphLayout, 'nodes' | 'edges'> {
  // Links run from the citing entry to the cited one.
  // RL puts Question on the left -> Conclusion on the right;
  // BT puts Question at the top -> Conclusion at the bottom (ideal for narrow panes).
  const dag = new graphlib.Graph({ multigraph: true }).setDefaultEdgeLabel(() => ({}));
  dag.setGraph({
    rankdir: direction === 'vertical' ? 'BT' : 'RL',
    nodesep: direction === 'vertical' ? 18 : 22,
    ranksep: direction === 'vertical' ? 32 : GRAPH_GAP.min,
    marginx: 0,
    marginy: 0,
  });
  for (const node of model.nodes) dag.setNode(node.id, { width, height });
  for (const edge of model.edges) dag.setEdge(edge.source, edge.target, {}, edge.id);
  layout(dag);
  const positioned = model.nodes.map((entry) => {
    const position = dag.node(entry.id);
    return {
      id: entry.id,
      type: 'science-entry' as const,
      position: { x: position.x - width / 2, y: position.y - height / 2 },
      style: { width, height },
      entry,
    };
  });
  const minX = positioned.length ? Math.min(...positioned.map((n) => n.position.x)) : 0;
  const minY = positioned.length ? Math.min(...positioned.map((n) => n.position.y)) : 0;
  return {
    nodes: positioned.map((n) => ({
      ...n,
      position: { x: n.position.x - minX, y: n.position.y - minY },
    })),
    edges: model.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ariaLabel: edge.count && edge.count > 1 ? `${edge.relation} (${edge.count})` : edge.relation,
      data: { count: edge.count ?? 1 },
      markerStart: GRAPH_ARROW,
      style: GRAPH_EDGE_STYLE,
    })),
  };
}

/** How many columns (ranks) the drawing has. */
export function studyGraphColumns(nodes: readonly Pick<Node, 'position'>[]): number {
  return new Set(nodes.map((node) => Math.round(node.position.x))).size;
}

/**
 * The drawing with its columns `gap` apart, from the top-left at 0, 0: the layout
 * is made at the narrowest gap and each column keeps its rank.
 */
export function withColumnGap<T extends Pick<Node, 'position'>>(
  nodes: readonly T[],
  gap: number,
): T[] {
  const columns = [...new Set(nodes.map((node) => Math.round(node.position.x)))].sort(
    (a, b) => a - b,
  );
  const top = Math.min(...nodes.map((node) => node.position.y));
  return nodes.map((node) => ({
    ...node,
    position: {
      x: columns.indexOf(Math.round(node.position.x)) * (width + gap),
      y: node.position.y - top,
    },
  }));
}
