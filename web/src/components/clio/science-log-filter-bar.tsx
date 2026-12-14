import type { ScienceStudy, ScienceView } from '@clio/core/v3';
import {
  FilterIcon,
  GitBranchIcon,
  LayersIcon,
  LayoutDashboardIcon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react';
import { useMemo } from 'react';
import { RemoveIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { ENTRY_TYPE_LABELS } from './science-log-model';
import {
  branchDisplayName,
  entryHeadline,
  type ScienceFilters,
  type StudyIndex,
  type StudyStats,
} from './science-log-explorer';
import { ph, plural, t } from '@lingui/core/macro';

export type ScienceLogMode = 'findings' | 'explore' | 'graph';

export interface StudyHeaderProps {
  name: string;
  mode: ScienceLogMode;
  onModeChange: (mode: ScienceLogMode) => void;
  stats: StudyStats;
  staleExperiments: number;
  views: readonly ScienceView[];
  onOpenView: (view: ScienceView) => void;
}

export function StudyHeader({
  name,
  mode,
  onModeChange,
  stats,
  staleExperiments,
  views,
  onOpenView,
}: StudyHeaderProps) {
  const modeTabs: readonly { value: ScienceLogMode; label: string; icon: typeof SparklesIcon }[] = [
    { value: 'findings', label: t`Findings`, icon: SparklesIcon },
    { value: 'explore', label: t`Explore`, icon: LayersIcon },
    { value: 'graph', label: t`Lineage`, icon: GitBranchIcon },
  ];
  return (
    <div className="shrink-0 border-b border-border/70 bg-muted/15 px-4 py-2.5">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{t`Research question`}</p>
        <h2 className="mt-0.5 text-sm leading-snug font-semibold break-words text-foreground">
          {name}
        </h2>
      </div>
      {views.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {views.map((view) => (
            <button
              className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-hover"
              key={view.entry}
              onClick={() => onOpenView(view)}
              type="button"
            >
              <LayoutDashboardIcon
                aria-hidden="true"
                className="size-3.5 text-muted-foreground"
              />
              <span className="max-w-[16rem] truncate">{view.title || t`Study view`}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
        <span>
          {plural(stats.hypotheses, { one: '# hypothesis', other: '# hypotheses' })}
          {stats.hypotheses > 0 ? (
            <>
              {' '}
              (
              {[
                stats.supported > 0
                  ? t`${ph({ count: stats.supported })} supported`
                  : null,
                stats.refuted > 0
                  ? t`${ph({ count: stats.refuted })} refuted`
                  : null,
                stats.open > 0
                  ? t`${ph({ count: stats.open })} open`
                  : null,
              ]
                .filter(Boolean)
                .join(', ')}
              )
            </>
          ) : null}
        </span>
        <span>
          {plural(stats.experiments, { one: '# experiment', other: '# experiments' })}
          {staleExperiments > 0 ? (
            <span className="ml-1 text-warning">
              ({t`${ph({ count: staleExperiments })} with no active run`})
            </span>
          ) : null}
        </span>
        <span>
          {plural(stats.observations, { one: '# observation', other: '# observations' })}
        </span>
        <span>{plural(stats.agents, { one: '# agent', other: '# agents' })}</span>
        {stats.conclusions > 0 ? (
          <span className="font-medium text-foreground">
            {plural(stats.conclusions, { one: '# conclusion', other: '# conclusions' })}
          </span>
        ) : null}
      </div>

      <div
        aria-label={t`Science log views`}
        className="mt-2 inline-flex items-center gap-0.5 rounded-md border border-border bg-background/60 p-0.5"
        role="tablist"
      >
        {modeTabs.map((tab) => {
          const Icon = tab.icon;
          const active = mode === tab.value;
          return (
            <button
              aria-selected={active}
              className={cn(
                'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors',
                active
                  ? 'bg-accent text-accent-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-hover hover:text-foreground',
              )}
              data-science-mode={tab.value}
              key={tab.value}
              onClick={() => onModeChange(tab.value)}
              role="tab"
              type="button"
            >
              <Icon aria-hidden="true" className="size-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface StudyFilterBarProps {
  study: ScienceStudy;
  index: StudyIndex;
  filters: ScienceFilters;
  filtersActive: boolean;
  isNarrow: boolean;
  expanded: boolean;
  resultCount: number;
  totalCount: number;
  onChange: (next: ScienceFilters) => void;
  onReset: () => void;
  onToggleExpanded: () => void;
}

const SELECT_CLS =
  'h-7 max-w-[13rem] rounded-md border border-border bg-card px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring';

const FILTERABLE_TYPES = [
  'conclusion',
  'hypothesis',
  'experiment',
  'observation',
  'evidence',
  'question',
  'conflict',
  'reframe',
] as const;

export function StudyFilterBar({
  study,
  index,
  filters,
  filtersActive,
  isNarrow,
  expanded,
  resultCount,
  totalCount,
  onChange,
  onReset,
  onToggleExpanded,
}: StudyFilterBarProps) {
  const agents = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of study.entries) {
      counts.set(e.branch, (counts.get(e.branch) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([id, count]) => ({
        id,
        label: branchDisplayName(id, study.branches, study.root_session_id),
        count,
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [study]);

  return (
    <div
      className="shrink-0 border-b border-border/70 bg-background px-4 py-2"
      data-science-filter-bar
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[10rem] flex-1">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            aria-label={t`Search entries`}
            className="h-7 w-full rounded-md border border-border bg-card pr-2.5 pl-8 text-xs text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => onChange({ ...filters, query: event.target.value })}
            placeholder={t`Search hypotheses, observations, agents…`}
            type="search"
            value={filters.query}
          />
        </label>

        {isNarrow ? (
          <button
            aria-expanded={expanded}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
              filtersActive
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
            onClick={onToggleExpanded}
            type="button"
          >
            <FilterIcon aria-hidden="true" className="size-3.5" />
            {t`Filters`}
          </button>
        ) : null}

        {filtersActive ? (
          <button
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-hover hover:text-foreground"
            onClick={onReset}
            type="button"
          >
            <RemoveIcon aria-hidden="true" className="size-3" />
            {t`Clear`}
          </button>
        ) : null}

        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {filtersActive
            ? t`${ph({ shown: resultCount })} of ${ph({ total: totalCount })}`
            : plural(totalCount, { one: '# entry', other: '# entries' })}
        </span>
      </div>

      {expanded ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {index.hypotheses.length > 0 ? (
            <select
              aria-label={t`Filter by hypothesis`}
              className={SELECT_CLS}
              onChange={(event) => onChange({ ...filters, hypothesisId: event.target.value })}
              value={filters.hypothesisId}
            >
              <option value="">{t`All hypotheses`}</option>
              {index.hypotheses.map((h) => (
                <option key={h.id} value={h.id}>
                  {entryHeadline(h, 52)}
                </option>
              ))}
            </select>
          ) : null}

          {agents.length > 1 ? (
            <select
              aria-label={t`Filter by agent`}
              className={SELECT_CLS}
              onChange={(event) => onChange({ ...filters, branchId: event.target.value })}
              value={filters.branchId}
            >
              <option value="">{t`All agents`}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.count})
                </option>
              ))}
            </select>
          ) : null}

          <select
            aria-label={t`Filter by status`}
            className={SELECT_CLS}
            onChange={(event) => onChange({ ...filters, status: event.target.value })}
            value={filters.status}
          >
            <option value="">{t`All statuses`}</option>
            <option value="supported">{t`Supported`}</option>
            <option value="refuted">{t`Refuted`}</option>
            <option value="open">{t`Open`}</option>
            <option value="running">{t`Running`}</option>
            <option value="stale_running">{t`No active run`}</option>
            <option value="completed">{t`Completed`}</option>
            <option value="failed">{t`Failed`}</option>
            <option value="superseded">{t`Superseded`}</option>
          </select>

          <select
            aria-label={t`Filter by entry type`}
            className={SELECT_CLS}
            onChange={(event) => onChange({ ...filters, type: event.target.value })}
            value={filters.type}
          >
            <option value="">{t`All types`}</option>
            {FILTERABLE_TYPES.map((kind) => (
              <option key={kind} value={kind}>
                {ENTRY_TYPE_LABELS[kind]}
              </option>
            ))}
          </select>

          {index.experiments.length > 0 ? (
            <select
              aria-label={t`Filter by experiment`}
              className={SELECT_CLS}
              onChange={(event) => onChange({ ...filters, experimentId: event.target.value })}
              value={filters.experimentId}
            >
              <option value="">{t`All experiments`}</option>
              {index.experiments.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {entryHeadline(exp, 48)}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
