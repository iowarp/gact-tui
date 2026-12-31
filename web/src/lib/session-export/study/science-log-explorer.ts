import type { ScienceBranch, ScienceEntry, ScienceStudy } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import {
  backlinks,
  branchTitle,
  entryLabel,
  entryReference,
  entryState,
  entrySummary,
  humanizeText,
  lineage,
  outgoing,
  statusReason,
  type EntryName,
  type LineageRow,
} from './science-log-model';


export type ScienceGroupBy = 'hypothesis' | 'experiment' | 'agent' | 'status' | 'timeline';

export interface ScienceFilters {
  query: string;
  threadId: string;
  hypothesisId: string;
  branchId: string;
  status: string;
  type: string;
  experimentId: string;
}

export const EMPTY_SCIENCE_FILTERS: ScienceFilters = {
  query: '',
  threadId: '',
  hypothesisId: '',
  branchId: '',
  status: '',
  type: '',
  experimentId: '',
};

/** Plain-English action label for a recorded tool call (never raw snake_case tool ids). */
export function humanizeToolName(rawTool: string): string {
  const cleaned = rawTool.trim().replace(/^mcp__[^_]+__/i, '');
  const key = cleaned.toLowerCase();
  if (!key) return t`Analysis step`;
  if (key === 'relay_run' || key === 'run_job' || key === 'slurm_submit') return t`Remote job run`;
  if (key === 'relay_exec_read' || key === 'relay_read') return t`Remote file check`;
  if (key === 'relay_exec' || key === 'relay_shell') return t`Remote command`;
  if (key === 'run_python' || key === 'run_code' || key === 'python') return t`Python analysis`;
  if (key === 'shell' || key === 'run_shell' || key === 'bash' || key === 'powershell')
    return t`Command run`;
  if (key === 'look_at_view' || key === 'capture_view' || key === 'screenshot')
    return t`Visual inspection`;
  if (key.includes('paraview') && key.includes('state')) return t`Scene state check`;
  if (key.includes('paraview') || key.includes('render')) return t`Visualization check`;
  if (key === 'read_file' || key === 'view_file') return t`File read`;
  if (key === 'write_file' || key === 'edit_file') return t`File update`;
  if (key === 'export_measurements') return t`Measurement export`;
  if (key === 'query_log') return t`Study log query`;
  if (key === 'web_search' || key === 'fetch_url') return t`Literature check`;
  const words = cleaned
    .replaceAll(/[_-]+/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (!words) return t`Analysis step`;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Concise plain-language summary of a recorded tool call (script, file, or host). */
export function summarizeCallAction(row: LineageRow): { label: string; detail: string } {
  const label = humanizeToolName(row.tool);
  const args = row.args;
  const candidate =
    args['script'] ||
    args['file'] ||
    args['path'] ||
    args['job_name'] ||
    args['name'] ||
    args['target'] ||
    args['site'] ||
    args['command'] ||
    args['cmd'] ||
    '';
  const raw = typeof candidate === 'string' ? candidate.trim() : '';
  if (!raw) return { label, detail: '' };
  const basename = raw.includes('/') || raw.includes('\\') ? raw.split(/[/\\]/).pop() || raw : raw;
  return { label, detail: basename };
}

/** Plain-language summary of an observation's producing calls (deduplicated). */
export function plainProvenanceBadges(entry: ScienceEntry): string[] {
  const rows = lineage(entry);
  if (!rows.length) return [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const row of rows) {
    const { label, detail } = summarizeCallAction(row);
    const text = detail ? `${label} (${detail})` : label;
    if (seen.has(text)) continue;
    seen.add(text);
    labels.push(text);
    if (labels.length >= 4) break;
  }
  return labels;
}

/** First concise sentence or primary line for crisp scanning. */
export function entryHeadline(entry: ScienceEntry, maxLength = 150, nameOf?: EntryName): string {
  const full = humanizeText(entrySummary(entry), nameOf).replaceAll(/\s+/g, ' ').trim();
  if (!full) return entryLabel(entry);
  if (full.length <= maxLength) return full;
  const sentenceEnd = full.search(/[.!?]\s/);
  if (sentenceEnd > 24 && sentenceEnd <= maxLength) {
    return full.slice(0, sentenceEnd + 1);
  }
  return `${full.slice(0, maxLength - 1).trimEnd()}…`;
}

/** Human-readable name for a branch / agent. */
export function branchDisplayName(
  branchId: string,
  branches: readonly ScienceBranch[],
  rootSessionId?: string,
): string {
  const branch = branches.find((b) => b.session_id === branchId);
  if (!branch) return branchId || t`Main study`;
  if (branch.title.trim()) return branch.title.trim();
  if (branch.workflow_step.trim()) return branch.workflow_step.trim();
  if (branch.relation === 'root' || branch.session_id === rootSessionId) return t`Main study`;
  if (branch.agent.trim()) return branch.agent.trim();
  return branchTitle(branch);
}

/** Precomputed indexes for fast O(1) lookups at 1,000+ entries / 25 hypotheses / 70 agents. */
export interface StudyIndex {
  nameOf: EntryName;
  byId: Map<string, ScienceEntry>;
  outgoingById: Map<string, ReturnType<typeof outgoing>>;
  incomingById: Map<string, ReturnType<typeof outgoing>>;
  /** Map from entry id -> owning hypothesis id(s). */
  hypothesisIdsByEntry: Map<string, string[]>;
  /** Map from entry id -> owning experiment id(s). */
  experimentIdsByEntry: Map<string, string[]>;
  /** Map from hypothesis id -> all entries belonging to it (excluding the hypothesis itself). */
  entriesByHypothesis: Map<string, ScienceEntry[]>;
  /** Map from experiment id -> all entries belonging to it (excluding the experiment itself). */
  entriesByExperiment: Map<string, ScienceEntry[]>;
  questions: ScienceEntry[];
  conclusions: ScienceEntry[];
  hypotheses: ScienceEntry[];
  experiments: ScienceEntry[];
  conflicts: ScienceEntry[];
  reframes: ScienceEntry[];
}

export function buildStudyIndex(study: ScienceStudy, nameOf?: EntryName): StudyIndex {
  const entries = study.entries;
  const byId = new Map<string, ScienceEntry>();
  const outgoingById = new Map<string, ReturnType<typeof outgoing>>();
  for (const entry of entries) {
    byId.set(entry.id, entry);
    outgoingById.set(entry.id, outgoing(entry));
  }
  const incomingById = backlinks(entries);

  const hypothesisIdsByEntry = new Map<string, string[]>();
  const experimentIdsByEntry = new Map<string, string[]>();

  const findAncestorsOfType = (
    startId: string,
    targetType: ScienceEntry['type'],
  ): string[] => {
    const start = byId.get(startId);
    if (!start) return [];
    if (start.type === targetType) return [start.id];
    const found = new Set<string>();
    const visited = new Set<string>([startId]);
    const queue = [startId];
    while (queue.length) {
      const current = queue.shift()!;
      for (const edge of outgoingById.get(current) ?? []) {
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        const target = byId.get(edge.to);
        if (!target) continue;
        if (target.type === targetType) {
          found.add(target.id);
        } else {
          queue.push(target.id);
        }
      }
    }
    return [...found];
  };

  const entriesByHypothesis = new Map<string, ScienceEntry[]>();
  const entriesByExperiment = new Map<string, ScienceEntry[]>();

  for (const entry of entries) {
    const hyps = findAncestorsOfType(entry.id, 'hypothesis');
    hypothesisIdsByEntry.set(entry.id, hyps);
    for (const hId of hyps) {
      if (hId !== entry.id) {
        const list = entriesByHypothesis.get(hId);
        if (list) list.push(entry);
        else entriesByHypothesis.set(hId, [entry]);
      }
    }
    const exps = findAncestorsOfType(entry.id, 'experiment');
    experimentIdsByEntry.set(entry.id, exps);
    for (const eId of exps) {
      if (eId !== entry.id) {
        const list = entriesByExperiment.get(eId);
        if (list) list.push(entry);
        else entriesByExperiment.set(eId, [entry]);
      }
    }
  }

  return {
    nameOf: nameOf ?? ((id) => entryReference(byId.get(id))),
    byId,
    outgoingById,
    incomingById,
    hypothesisIdsByEntry,
    experimentIdsByEntry,
    entriesByHypothesis,
    entriesByExperiment,
    questions: entries.filter((e) => e.type === 'question'),
    conclusions: entries.filter((e) => e.type === 'conclusion'),
    hypotheses: entries.filter((e) => e.type === 'hypothesis'),
    experiments: entries.filter((e) => e.type === 'experiment'),
    conflicts: entries.filter((e) => e.type === 'conflict'),
    reframes: entries.filter((e) => e.type === 'reframe'),
  };
}

/**
 * Trace the full causal thread of one anchor entry:
 * - all upstream ancestors (what produced it)
 * - all downstream descendants (what used it)
 */
export function traceThreadIds(anchorId: string, index: StudyIndex): Set<string> {
  const result = new Set<string>();
  if (!anchorId || !index.byId.has(anchorId)) return result;
  result.add(anchorId);

  // Walk upstream (outgoing links: conclusion -> evidence -> observation -> experiment -> hypothesis -> question)
  const upQueue = [anchorId];
  const upSeen = new Set<string>([anchorId]);
  while (upQueue.length) {
    const cur = upQueue.shift()!;
    for (const edge of index.outgoingById.get(cur) ?? []) {
      if (!index.byId.has(edge.to) || upSeen.has(edge.to)) continue;
      upSeen.add(edge.to);
      result.add(edge.to);
      upQueue.push(edge.to);
    }
  }

  // Walk downstream (incoming links: hypothesis -> experiments -> observations -> evidence -> conclusions)
  const downQueue = [anchorId];
  const downSeen = new Set<string>([anchorId]);
  while (downQueue.length) {
    const cur = downQueue.shift()!;
    for (const edge of index.incomingById.get(cur) ?? []) {
      if (!index.byId.has(edge.from) || downSeen.has(edge.from)) continue;
      downSeen.add(edge.from);
      result.add(edge.from);
      downQueue.push(edge.from);
    }
  }

  return result;
}

export interface StudyStats {
  conclusions: number;
  hypotheses: number;
  supported: number;
  refuted: number;
  open: number;
  superseded: number;
  experiments: number;
  observations: number;
  conflicts: number;
  agents: number;
  totalEntries: number;
}

export function computeStudyStats(study: ScienceStudy, index: StudyIndex): StudyStats {
  let supported = 0;
  let refuted = 0;
  let open = 0;
  let superseded = 0;
  for (const h of index.hypotheses) {
    const s = h.status.trim().toLowerCase();
    if (s === 'supported') supported++;
    else if (s === 'refuted') refuted++;
    else if (s === 'superseded' || s === 'abandoned' || s === 'dropped') superseded++;
    else open++;
  }
  const branchSet = new Set<string>();
  for (const b of study.branches) branchSet.add(b.session_id);
  for (const e of study.entries) if (e.branch) branchSet.add(e.branch);
  return {
    conclusions: index.conclusions.length,
    hypotheses: index.hypotheses.length,
    supported,
    refuted,
    open,
    superseded,
    experiments: index.experiments.length,
    observations: study.entries.filter((e) => e.type === 'observation').length,
    conflicts: index.conflicts.length,
    agents: Math.max(branchSet.size, study.branches.length),
    totalEntries: study.entries.length,
  };
}

export function normalizedStatusKey(
  entry: ScienceEntry,
  _branches?: readonly ScienceBranch[],
): string {
  const s = entry.status.trim().toLowerCase();
  if (s) return s;
  if (entry.type === 'hypothesis') return 'open';
  return 'recorded';
}

export function hasActiveFilters(filters: ScienceFilters): boolean {
  return Boolean(
    filters.query.trim() ||
      filters.threadId ||
      filters.hypothesisId ||
      filters.branchId ||
      filters.status ||
      filters.type ||
      filters.experimentId,
  );
}

export function filterStudyEntries(
  study: ScienceStudy,
  index: StudyIndex,
  filters: ScienceFilters,
): ScienceEntry[] {
  const threadSet = filters.threadId ? traceThreadIds(filters.threadId, index) : null;
  const query = filters.query.trim().toLowerCase();

  return study.entries.filter((entry) => {
    if (threadSet && !threadSet.has(entry.id)) return false;
    if (filters.hypothesisId) {
      const hyps = index.hypothesisIdsByEntry.get(entry.id) ?? [];
      if (filters.hypothesisId === '__unassigned__') {
        if (hyps.length > 0) return false;
      } else if (!hyps.includes(filters.hypothesisId)) {
        return false;
      }
    }
    if (filters.experimentId) {
      const exps = index.experimentIdsByEntry.get(entry.id) ?? [];
      if (!exps.includes(filters.experimentId)) return false;
    }
    if (filters.branchId && entry.branch !== filters.branchId) return false;
    if (filters.type && entry.type !== filters.type) return false;
    if (filters.status) {
      const key = normalizedStatusKey(entry, study.branches);
      if (key !== filters.status) return false;
    }
    if (query) {
      const summary = humanizeText(entrySummary(entry), index.nameOf).toLowerCase();
      const reason = humanizeText(statusReason(entry), index.nameOf).toLowerCase();
      const agent = branchDisplayName(entry.branch, study.branches, study.root_session_id).toLowerCase();
      const haystack = `${summary} ${reason} ${agent} ${entry.type} ${entry.id}`.toLowerCase();
      if (!haystack.includes(query)) {
        // Check measurements & fields only if primary text didn't match
        const fieldsText = JSON.stringify(entry.fields).toLowerCase();
        if (!fieldsText.includes(query)) return false;
      }
    }
    return true;
  });
}

export interface EntryGroup {
  key: string;
  title: string;
  subtitle?: string;
  anchorEntryId?: string;
  stateLabel?: string;
  stateTone?: ReturnType<typeof entryState>['tone'];
  entries: ScienceEntry[];
  agentCount: number;
}

export function groupStudyEntries(
  entries: readonly ScienceEntry[],
  groupBy: ScienceGroupBy,
  study: ScienceStudy,
  index: StudyIndex,
): EntryGroup[] {
  if (groupBy === 'timeline') {
    const sorted = [...entries].toSorted((a, b) => b.created_at.localeCompare(a.created_at));
    const agents = new Set(sorted.map((e) => e.branch).filter(Boolean)).size;
    return [
      {
        key: 'timeline',
        title: t`All matching entries (newest first)`,
        entries: sorted,
        agentCount: agents,
      },
    ];
  }

  const buckets = new Map<string, ScienceEntry[]>();
  const add = (key: string, entry: ScienceEntry) => {
    const list = buckets.get(key);
    if (list) list.push(entry);
    else buckets.set(key, [entry]);
  };

  for (const entry of entries) {
    if (groupBy === 'hypothesis') {
      const hyps = index.hypothesisIdsByEntry.get(entry.id) ?? [];
      if (hyps.length) {
        add(hyps[0]!, entry);
      } else if (entry.type === 'conclusion') {
        add('__conclusions__', entry);
      } else if (entry.type === 'question' || entry.type === 'reframe') {
        add('__study_frame__', entry);
      } else {
        add('__other__', entry);
      }
    } else if (groupBy === 'experiment') {
      const exps = index.experimentIdsByEntry.get(entry.id) ?? [];
      if (exps.length) add(exps[0]!, entry);
      else add('__no_experiment__', entry);
    } else if (groupBy === 'agent') {
      add(entry.branch || '__unknown_agent__', entry);
    } else if (groupBy === 'status') {
      add(normalizedStatusKey(entry, study.branches), entry);
    }
  }

  const groups: EntryGroup[] = [];
  for (const [key, list] of buckets.entries()) {
    const agents = new Set(list.map((e) => e.branch).filter(Boolean)).size;
    const sorted = [...list].toSorted((a, b) => a.created_at.localeCompare(b.created_at));

    if (groupBy === 'hypothesis') {
      const hyp = index.byId.get(key);
      if (hyp) {
        const st = entryState(hyp, study.branches);
        groups.push({
          key,
          title: entryHeadline(hyp, 120, index.nameOf),
          subtitle: humanizeText(statusReason(hyp), index.nameOf) || undefined,
          anchorEntryId: hyp.id,
          stateLabel: st.label,
          stateTone: st.tone,
          entries: sorted,
          agentCount: agents,
        });
      } else if (key === '__conclusions__') {
        groups.push({
          key,
          title: t`Answers & final results`,
          entries: sorted,
          agentCount: agents,
        });
      } else if (key === '__study_frame__') {
        groups.push({
          key,
          title: t`Research question & framing`,
          entries: sorted,
          agentCount: agents,
        });
      } else {
        groups.push({
          key,
          title: t`General study entries`,
          entries: sorted,
          agentCount: agents,
        });
      }
    } else if (groupBy === 'experiment') {
      const exp = index.byId.get(key);
      if (exp) {
        const st = entryState(exp, study.branches);
        groups.push({
          key,
          title: entryHeadline(exp, 120, index.nameOf),
          anchorEntryId: exp.id,
          stateLabel: st.label,
          stateTone: st.tone,
          entries: sorted,
          agentCount: agents,
        });
      } else {
        groups.push({
          key,
          title: t`General study entries`,
          entries: sorted,
          agentCount: agents,
        });
      }
    } else if (groupBy === 'agent') {
      groups.push({
        key,
        title: humanizeText(branchDisplayName(key, study.branches, study.root_session_id), index.nameOf),
        entries: sorted,
        agentCount: 1,
      });
    } else {
      const sample = sorted[0];
      const st = sample ? entryState(sample, study.branches) : { label: key, tone: 'neutral' as const };
      groups.push({
        key,
        title: st.label.charAt(0).toUpperCase() + st.label.slice(1),
        stateLabel: st.label,
        stateTone: st.tone,
        entries: sorted,
        agentCount: agents,
      });
    }
  }

  // Order hypothesis groups: Conclusions first, then Supported, Open, Refuted, Superseded, General
  if (groupBy === 'hypothesis') {
    const rank = (g: EntryGroup) => {
      if (g.key === '__conclusions__') return 0;
      if (g.stateTone === 'supported') return 1;
      if (g.stateTone === 'running') return 2;
      if (g.stateTone === 'neutral' && g.anchorEntryId) return 3;
      if (g.stateTone === 'refuted') return 4;
      if (g.stateTone === 'superseded') return 5;
      if (g.key === '__study_frame__') return 6;
      return 7;
    };
    groups.sort((a, b) => rank(a) - rank(b) || b.entries.length - a.entries.length);
  } else {
    groups.sort((a, b) => b.entries.length - a.entries.length);
  }

  return groups;
}
