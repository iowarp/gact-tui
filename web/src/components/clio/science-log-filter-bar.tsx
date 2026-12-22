import type { ScienceStudy, ScienceView, StudyReportStatus } from '@clio/core/v3';
import {
  AlertTriangleIcon,
  CheckIcon,
  CircleDotIcon,
  EyeIcon,
  FileTextIcon,
  FilterIcon,
  LayersIcon,
  LayoutDashboardIcon,
  LoaderCircleIcon,
  LoaderIcon,
  SearchIcon,
  ShieldCheckIcon,
  WorkflowIcon,
} from 'lucide-react';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { useMemo } from 'react';
import { RemoveIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { ENTRY_TYPE_LABELS } from './science-log-model';
import {
  branchDisplayName,
  entryHeadline,
  type ScienceFilters,
  type StudyIndex,
} from './science-log-explorer';
import type { StudyHeaderFacts } from './science-study-view';
import { ph, plural, t } from '@lingui/core/macro';

export type ScienceLogMode = 'map' | 'findings' | 'checks' | 'explore';

export interface StudyHeaderProps {
  name: string;
  mode: ScienceLogMode;
  onModeChange: (mode: ScienceLogMode) => void;
  facts: StudyHeaderFacts;
  views: readonly ScienceView[];
  onOpenView: (view: ScienceView) => void;
  /** Compiled report status from `GET /v1/sessions/{sid}/science-log`. */
  report?: StudyReportStatus | null;
  /** Open the compiled report file in the workbench viewer. */
  onOpenReport?: (path: string) => void;
  /** Start the report writer; absent where a report cannot be written. */
  onWriteReport?: () => void;
  writingReport?: boolean;
}

/** The question, one line of where the study stands, the modes, and Write/Open report. */
export function StudyHeader({
  name,
  mode,
  onModeChange,
  facts,
  views,
  onOpenView,
  report,
  onOpenReport,
  onWriteReport,
  writingReport,
}: StudyHeaderProps) {
  const reportBusy = Boolean(writingReport || report?.writing);
  const modeTabs: readonly { value: ScienceLogMode; label: string; icon: typeof EyeIcon }[] = [
    { value: 'map', label: t`Map`, icon: WorkflowIcon },
    { value: 'findings', label: t`Findings`, icon: EyeIcon },
    { value: 'checks', label: t`Checks`, icon: ShieldCheckIcon },
    { value: 'explore', label: t`Explore`, icon: LayersIcon },
  ];
  const status =
    facts.status === 'concluded'
      ? { label: t`Concluded`, icon: CheckIcon, tone: 'text-primary' }
      : facts.status === 'needs_you'
        ? { label: t`Needs you`, icon: CircleDotIcon, tone: 'text-warning' }
        : { label: t`In progress`, icon: LoaderIcon, tone: 'text-muted-foreground' };
  const StatusIcon = status.icon;
  return (
    <div className="shrink-0 border-b border-border/70 bg-muted/15 px-4 py-2.5" data-slot="study-header">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{t`Research question`}</p>
        <h2 className="mt-0.5 font-voice text-lg leading-snug font-semibold break-words text-foreground">
          {name}
        </h2>
      </div>
      <div
        className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums"
        data-study-facts
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground" data-study-status={facts.status}>
          <StatusIcon aria-hidden="true" className={cn('size-4', status.tone)} />
          {status.label}
        </span>
        <span>{t`${ph({ met: facts.targetsMet })} of ${ph({ targets: facts.targets })} targets met`}</span>
        <span>
          {t`${ph({ passed: facts.evidencePassed })} of ${ph({ evidence: facts.evidence })} evidence checks passed`}
        </span>
        <span>{t`${ph({ count: facts.notChecked })} not checked`}</span>
        <span>
          {plural(facts.openConflicts, { one: '# open conflict', other: '# open conflicts' })}
        </span>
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
              <LayoutDashboardIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <span className="max-w-[16rem] truncate">{view.title || t`Study view`}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div
          aria-label={t`Science log views`}
          className="inline-flex items-center gap-0.5 rounded-md border border-border bg-background/60 p-0.5"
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
        {report?.exists && onOpenReport ? (
          <div className="flex flex-wrap items-center gap-1.5" data-slot="study-report-actions">
            <button
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-hover"
              data-slot="open-report"
              onClick={() => onOpenReport(report.path)}
              type="button"
            >
              <FileTextIcon aria-hidden="true" className="size-4" />
              {t`Open report`}
              {report.out_of_date ? (
                <AlertTriangleIcon
                  aria-label={t`Report is out of date`}
                  className="size-3.5 text-warning"
                />
              ) : null}
            </button>
            {report.out_of_date && onWriteReport ? (
              <button
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
                data-slot="rewrite-report"
                disabled={reportBusy}
                onClick={onWriteReport}
                type="button"
              >
                {reportBusy ? (
                  <LoaderCircleIcon aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <RetryIcon aria-hidden="true" className="size-3.5" />
                )}
                {reportBusy ? t`Writing report…` : t`Write again`}
              </button>
            ) : null}
          </div>
        ) : onWriteReport ? (
          <button
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60"
            data-slot="write-report"
            disabled={reportBusy}
            onClick={onWriteReport}
            type="button"
          >
            {reportBusy ? (
              <LoaderCircleIcon aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <FileTextIcon aria-hidden="true" className="size-4" />
            )}
            {reportBusy ? t`Writing report…` : t`Write report`}
          </button>
        ) : null}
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
