import type { ScienceStudy } from '@clio/core/v3';
import {
  branchTitle,
  entryHoverHint,
  entryState,
  entrySummary,
  observationGroupHint,
  observationGroupKey,
  outgoing,
  type ScienceState,
} from './science-log-model';
import { ph, plural, t } from '@lingui/core/macro';

export interface StudyGraphNode {
  id: string;
  kind: string;
  title: string;
  /** Full hover hint for this node (never repeats the study question for observation groups). */
  hint: string;
  branch: string;
  state: ScienceState;
  missing: boolean;
  /** For a group node: the entries it stands for. */
  members?: string[];
}

export interface StudyGraphEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  /** How many recorded links this edge stands for (more than one into a group). */
  count?: number;
}

export interface StudyGraphModel {
  nodes: StudyGraphNode[];
  edges: StudyGraphEdge[];
}

/** Recorded entry relationships, including references whose targets are unavailable. */
export function studyGraph(study: ScienceStudy): StudyGraphModel {
  const titles = new Map(study.branches.map((branch) => [branch.session_id, branchTitle(branch)]));
  const entries = new Map(study.entries.map((entry) => [entry.id, entry]));
  const nodes: StudyGraphNode[] = [...entries.values()].map((entry) => ({
    id: entry.id,
    kind: entry.type,
    title: entrySummary(entry) || entry.id,
    hint: entryHoverHint(entry),
    branch: titles.get(entry.branch) || entry.branch,
    state: entryState(entry, study.branches),
    missing: false,
  }));
  const missingMeta = new Map<string, { relation: string; fromBranch: string }>();
  const edges: StudyGraphEdge[] = [];
  for (const entry of entries.values()) {
    for (const link of outgoing(entry)) {
      if (!link.to) continue;
      edges.push({
        id: JSON.stringify([entry.id, link.to, link.relation]),
        source: entry.id,
        target: link.to,
        relation: link.relation.replaceAll('_', ' '),
      });
      if (!entries.has(link.to) && !missingMeta.has(link.to)) {
        missingMeta.set(link.to, {
          relation: link.relation.replaceAll('_', ' '),
          fromBranch: titles.get(entry.branch) || entry.branch,
        });
      }
    }
  }
  for (const [id, meta] of missingMeta) {
    const title = meta.relation
      ? t`Referenced ${ph({ role: meta.relation })} not loaded`
      : t`Referenced entry not loaded`;
    const branch = meta.fromBranch
      ? t`Cited from ${ph({ branch: meta.fromBranch })}`
      : t`Outside loaded branches`;
    nodes.push({
      id,
      kind: 'unknown',
      title,
      hint: t`${ph({ title })} (${ph({ branch })})`,
      branch,
      state: { label: t`Not loaded`, tone: 'neutral' },
      missing: true,
    });
  }
  return { nodes, edges };
}

/** An entry and every directly linked entry, in either direction. No inferred links. */
export function studyGraphNeighborhood(
  graph: StudyGraphModel,
  selectedId: string,
): StudyGraphModel {
  const ids = new Set([selectedId]);
  for (const edge of graph.edges) {
    if (edge.source === selectedId) ids.add(edge.target);
    if (edge.target === selectedId) ids.add(edge.source);
  }
  return {
    nodes: graph.nodes.filter((node) => ids.has(node.id)),
    edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  };
}

/** Each experiment's observations (two or more), keyed by their group node id. */
export function observationGroups(study: ScienceStudy): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const entry of study.entries) {
    if (entry.type !== 'observation') continue;
    const key = observationGroupKey(entry);
    groups.set(key, [...(groups.get(key) ?? []), entry.id]);
  }
  for (const [key, ids] of groups) if (ids.length < 2) groups.delete(key);
  return groups;
}

/**
 * The whole study at a readable size: each experiment's observations drawn as one node,
 * except for any group ids in `expandedGroups`, which stay expanded in place.
 */
export function studyGraphOverview(
  study: ScienceStudy,
  graph: StudyGraphModel = studyGraph(study),
  expandedGroups?: ReadonlySet<string>,
): StudyGraphModel {
  const groups = observationGroups(study);
  const groupOf = new Map<string, string>();
  for (const [key, ids] of groups) {
    if (expandedGroups?.has(key)) continue;
    for (const id of ids) groupOf.set(id, key);
  }
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const nodes = graph.nodes.filter((node) => !groupOf.has(node.id));
  for (const [key, ids] of groups) {
    if (expandedGroups?.has(key)) continue;
    const members = ids.map((id) => byId.get(id)).filter((node) => node !== undefined);
    const labels = new Set(members.map((node) => node.state.label));
    const branches = new Set(members.map((node) => node.branch));
    const [first] = members;
    const state: ScienceState =
      labels.size === 1 && first
        ? { ...first.state, label: t`All ${ph({ state: first.state.label.toLowerCase() })}` }
        : { label: t`Mixed`, tone: 'neutral' };
    nodes.push({
      id: key,
      kind: 'observations',
      title: plural(ids.length, { one: '# observation', other: '# observations' }),
      hint: observationGroupHint(members, state.label),
      branch:
        branches.size === 1
          ? (first?.branch ?? '')
          : plural(branches.size, { one: '# branch', other: '# branches' }),
      state,
      missing: false,
      members: ids,
    });
  }
  const edges = new Map<string, StudyGraphEdge>();
  for (const edge of graph.edges) {
    const source = groupOf.get(edge.source) ?? edge.source;
    const target = groupOf.get(edge.target) ?? edge.target;
    if (source === target) continue;
    const id = JSON.stringify([source, target, edge.relation]);
    const seen = edges.get(id);
    edges.set(id, { ...edge, id, source, target, count: (seen?.count ?? 0) + (edge.count ?? 1) });
  }
  return { nodes, edges: [...edges.values()] };
}
