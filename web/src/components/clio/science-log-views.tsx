import type { ScienceEntry, ScienceStudy } from '@clio/core/v3';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GitBranchIcon,
  MessageSquareTextIcon,
  SparklesIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { EntryKindIcon, ScienceStatus } from './science-log-icons';
import {
  ENTRY_TYPE_LABELS,
  entryState,
  entrySummary,
  isStaleRunningExperiment,
  measurements,
} from './science-log-model';
import {
  branchDisplayName,
  entryHeadline,
  plainProvenanceBadges,
  traceThreadIds,
  type StudyIndex,
} from './science-log-explorer';
import { ScienceEntryDetail } from './science-log-panel';
import type { ScienceCallLinks } from './science-log-sources';
import { ph, plural, t } from '@lingui/core/macro';

type HypothesisBucket = 'all' | 'supported' | 'open' | 'refuted' | 'dropped';

function hypothesisBucket(entry: ScienceEntry): Exclude<HypothesisBucket, 'all'> {
  const s = entry.status.trim().toLowerCase();
  if (s === 'supported') return 'supported';
  if (s === 'refuted') return 'refuted';
  if (s === 'superseded' || s === 'abandoned' || s === 'dropped') return 'dropped';
  return 'open';
}

export interface ScienceFindingsViewProps {
  study: ScienceStudy;
  index: StudyIndex;
  filteredEntries: readonly ScienceEntry[];
  links: ScienceCallLinks;
  titles: ReadonlyMap<string, string>;
  activeThreadId: string;
  onFollowThread: (entryId: string, openLineage?: boolean) => void;
  onSelectEntry: (entryId: string) => void;
  onViewInTranscript?: (entry: ScienceEntry) => void;
}

export function ScienceFindingsView({
  study,
  index,
  filteredEntries,
  links,
  titles,
  activeThreadId,
  onFollowThread,
  onSelectEntry,
  onViewInTranscript,
}: ScienceFindingsViewProps) {
  const [hypFilter, setHypFilter] = useState<HypothesisBucket>('all');
  const [expandedHypIds, setExpandedHypIds] = useState<Set<string>>(() => {
    const first = index.hypotheses[0]?.id;
    return first ? new Set([first]) : new Set();
  });
  const [expandedEntryId, setExpandedEntryId] = useState<string>('');

  const filteredIds = useMemo(() => new Set(filteredEntries.map((e) => e.id)), [filteredEntries]);

  const conclusions = useMemo(
    () => index.conclusions.filter((c) => filteredIds.has(c.id)),
    [index.conclusions, filteredIds],
  );

  const visibleHypotheses = useMemo(() => {
    // Include a hypothesis if the hypothesis itself OR any of its child entries match the active filters
    return index.hypotheses.filter((h) => {
      if (filteredIds.has(h.id)) return true;
      const children = index.entriesByHypothesis.get(h.id) ?? [];
      return children.some((c) => filteredIds.has(c.id));
    });
  }, [index, filteredIds]);

  const bucketCounts = useMemo(() => {
    const counts = { all: visibleHypotheses.length, supported: 0, open: 0, refuted: 0, dropped: 0 };
    for (const h of visibleHypotheses) counts[hypothesisBucket(h)]++;
    return counts;
  }, [visibleHypotheses]);

  const shownHypotheses = useMemo(() => {
    if (hypFilter === 'all') return visibleHypotheses;
    return visibleHypotheses.filter((h) => hypothesisBucket(h) === hypFilter);
  }, [visibleHypotheses, hypFilter]);

  const conflictsAndReframes = useMemo(
    () =>
      [...index.conflicts, ...index.reframes].filter((e) => filteredIds.has(e.id)),
    [index.conflicts, index.reframes, filteredIds],
  );

  const toggleHypothesis = (id: string) => {
    setExpandedHypIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      className="flex flex-col gap-5 px-3 py-3 sm:px-4"
      data-slot="science-findings-view"
    >
      {/* 1. CONCLUSIONS & FINAL RESULTS */}
      <section aria-label={t`Conclusions and final results`} className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-overline font-semibold tracking-wider text-muted-foreground uppercase">
            {conclusions.length
              ? t`Conclusions & final results (${ph({ count: conclusions.length })})`
              : t`Conclusions & final results`}
          </h2>
        </div>

        {conclusions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3.5 py-3 text-body-sm">
            <p className="font-medium text-foreground">{t`No conclusion recorded yet`}</p>
            <p className="mt-1 text-caption text-muted-foreground">
              {t`Review the hypotheses and experiments below to see what has been tested so far, or switch to Lineage to inspect how entries connect.`}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {conclusions.map((conclusion) => {
              const threadIds = traceThreadIds(conclusion.id, index);
              const threadEntries = [...threadIds]
                .map((id) => index.byId.get(id))
                .filter((e): e is ScienceEntry => e !== undefined && e.id !== conclusion.id);
              const hypCount = threadEntries.filter((e) => e.type === 'hypothesis').length;
              const expCount = threadEntries.filter((e) => e.type === 'experiment').length;
              const obsCount = threadEntries.filter((e) => e.type === 'observation').length;
              const caveats =
                typeof conclusion.fields['caveats'] === 'string'
                  ? conclusion.fields['caveats'].trim()
                  : '';
              const confidence =
                typeof conclusion.fields['confidence'] === 'string'
                  ? conclusion.fields['confidence'].trim()
                  : '';
              const isTracing = activeThreadId === conclusion.id;
              const isOpen = expandedEntryId === conclusion.id;
              return (
                <article
                  className={cn(
                    'rounded-lg border border-success/30 bg-success/5 p-3.5',
                    isTracing && 'ring-1 ring-primary',
                  )}
                  data-slot="science-conclusion-card"
                  key={conclusion.id}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-caption">
                      <span className="inline-flex items-center gap-1 rounded-full border border-success/35 bg-success/15 px-2 py-0.5 font-medium text-success">
                        <SparklesIcon aria-hidden="true" className="size-3" />
                        {t`Conclusion`}
                      </span>
                      {confidence ? (
                        <span className="text-muted-foreground">
                          {t`Confidence: ${confidence}`}
                        </span>
                      ) : null}
                      <span className="text-muted-foreground">
                        {branchDisplayName(
                          conclusion.branch,
                          study.branches,
                          study.root_session_id,
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-caption font-medium text-primary hover:bg-primary/15"
                        onClick={() => onFollowThread(conclusion.id, true)}
                        type="button"
                      >
                        {t`Trace what produced this`}
                        <ArrowRightIcon aria-hidden="true" className="size-3" />
                      </button>
                      <button
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-caption text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          setExpandedEntryId(isOpen ? '' : conclusion.id)
                        }
                        type="button"
                      >
                        {isOpen ? t`Hide details` : t`Details`}
                      </button>
                      {conclusion.invocation && onViewInTranscript ? (
                        <button
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-caption text-muted-foreground hover:text-foreground"
                          onClick={() => onViewInTranscript(conclusion)}
                          type="button"
                        >
                          <MessageSquareTextIcon aria-hidden="true" className="size-3" />
                          {t`Conversation`}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <p className="mt-2 text-body leading-snug font-semibold text-foreground">
                    {entrySummary(conclusion)}
                  </p>
                  {caveats ? (
                    <p className="mt-1.5 text-caption text-muted-foreground">
                      <span className="font-medium text-foreground/80">{t`Caveats:`} </span>
                      {caveats}
                    </p>
                  ) : null}
                  <p className="mt-2 text-caption text-muted-foreground">
                    {t`Based on ${ph({
                      hypotheses: plural(hypCount, { one: '# hypothesis', other: '# hypotheses' }),
                    })}, ${ph({
                      experiments: plural(expCount, { one: '# experiment', other: '# experiments' }),
                    })}, ${ph({
                      observations: plural(obsCount, {
                        one: '# observation',
                        other: '# observations',
                      }),
                    })}`}
                  </p>
                  {isOpen ? (
                    <div className="mt-3 border-t border-border/60 pt-2.5">
                      <ScienceEntryDetail
                        backlinks={index.incomingById.get(conclusion.id) ?? []}
                        byId={index.byId}
                        entry={conclusion}
                        links={links}
                        onSelectEntry={onSelectEntry}
                        titles={titles}
                      />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. HYPOTHESES CONSIDERED */}
      <section aria-label={t`Hypotheses considered`} className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-overline font-semibold tracking-wider text-muted-foreground uppercase">
            {t`Hypotheses considered (${ph({ count: visibleHypotheses.length })})`}
          </h2>
          {visibleHypotheses.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t`Filter hypotheses by status`}>
              {(
                [
                  ['all', t`All`, bucketCounts.all],
                  ['supported', t`Supported`, bucketCounts.supported],
                  ['open', t`Open`, bucketCounts.open],
                  ['refuted', t`Refuted`, bucketCounts.refuted],
                  ['dropped', t`Dropped`, bucketCounts.dropped],
                ] as const
              )
                .filter(([key, , count]) => key === 'all' || count > 0)
                .map(([key, label, count]) => (
                  <button
                    aria-pressed={hypFilter === key}
                    className={cn(
                      'cursor-pointer rounded-full border px-2.5 py-0.5 text-caption transition-colors',
                      hypFilter === key
                        ? 'border-primary/50 bg-primary/15 font-medium text-foreground'
                        : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground',
                    )}
                    key={key}
                    onClick={() => setHypFilter(key)}
                    type="button"
                  >
                    {label} ({count})
                  </button>
                ))}
            </div>
          ) : null}
        </div>

        {shownHypotheses.length === 0 ? (
          <p className="rounded-lg border border-border/60 bg-muted/10 px-3 py-2.5 text-caption text-muted-foreground">
            {t`No hypotheses match the current filter.`}
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {shownHypotheses.map((hyp) => {
              const state = entryState(hyp, study.branches);
              const children = (index.entriesByHypothesis.get(hyp.id) ?? []).filter((c) =>
                filteredIds.has(c.id),
              );
              const experiments = children.filter((c) => c.type === 'experiment');
              const observations = children.filter((c) => c.type === 'observation');
              const evidence = children.filter((c) => c.type === 'evidence');
              const agents = new Set([hyp.branch, ...children.map((c) => c.branch)].filter(Boolean))
                .size;
              const isExpanded = expandedHypIds.has(hyp.id);
              const isTracing = activeThreadId === hyp.id;
              const refuting =
                typeof hyp.fields['refuting_prediction'] === 'string'
                  ? hyp.fields['refuting_prediction'].trim()
                  : '';

              return (
                <article
                  className={cn(
                    'rounded-lg border border-border bg-card/60 transition-colors',
                    isTracing && 'border-primary/60 ring-1 ring-primary/30',
                  )}
                  data-slot="science-hypothesis-card"
                  key={hyp.id}
                >
                  <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <ScienceStatus state={state} />
                        <span className="text-caption text-muted-foreground">
                          {branchDisplayName(hyp.branch, study.branches, study.root_session_id)}
                        </span>
                        <span className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground tabular-nums">
                          <span>
                            {plural(experiments.length, {
                              one: '# experiment',
                              other: '# experiments',
                            })}
                          </span>
                          <span>
                            {plural(observations.length, {
                              one: '# observation',
                              other: '# observations',
                            })}
                          </span>
                          {agents > 1 ? (
                            <span>
                              {plural(agents, { one: '# agent', other: '# agents' })}
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <p className="mt-1.5 text-body-sm leading-snug font-semibold text-foreground">
                        {entrySummary(hyp)}
                      </p>
                      {hyp.status_reason ? (
                        <p className="mt-1 text-caption text-muted-foreground">
                          <span className="font-medium text-foreground/80">{t`Why:`} </span>
                          {hyp.status_reason}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        className={cn(
                          'inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-caption font-medium',
                          isTracing
                            ? 'border-primary bg-primary/15 text-primary'
                            : 'border-border bg-background text-foreground hover:bg-hover',
                        )}
                        onClick={() => onFollowThread(hyp.id, true)}
                        type="button"
                      >
                        <GitBranchIcon aria-hidden="true" className="size-3" />
                        {t`Follow thread`}
                      </button>
                      <button
                        aria-expanded={isExpanded}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-caption text-muted-foreground hover:text-foreground"
                        onClick={() => toggleHypothesis(hyp.id)}
                        type="button"
                      >
                        {isExpanded ? (
                          <>
                            {t`Collapse`}
                            <ChevronDownIcon aria-hidden="true" className="size-3.5" />
                          </>
                        ) : (
                          <>
                            {t`Expand`}
                            <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="flex flex-col gap-2.5 border-t border-border/60 bg-background/50 px-3 py-2.5">
                      {refuting ? (
                        <p className="text-caption text-muted-foreground">
                          <span className="font-medium text-foreground/80">
                            {t`Would be disproved if:`}{' '}
                          </span>
                          {refuting}
                        </p>
                      ) : null}

                      {experiments.length === 0 && observations.length === 0 ? (
                        <p className="text-caption text-muted-foreground">
                          {t`No experiments or observations linked to this hypothesis yet.`}
                        </p>
                      ) : null}

                      {experiments.map((exp) => {
                        const expState = entryState(exp, study.branches);
                        const stale = isStaleRunningExperiment(exp, study.branches);
                        const expObs = (index.entriesByExperiment.get(exp.id) ?? []).filter(
                          (o) => o.type === 'observation' && filteredIds.has(o.id),
                        );
                        const expOpen = expandedEntryId === exp.id;
                        // Gather up to 3 top measurements across this experiment's observations
                        const keyMetrics = expObs
                          .flatMap((o) => measurements(o))
                          .slice(0, 3);
                        const provenance = [
                          ...new Set(expObs.flatMap((o) => plainProvenanceBadges(o))),
                        ].slice(0, 3);

                        return (
                          <div
                            className="rounded-md border border-border/70 bg-background p-2.5"
                            data-slot="science-experiment-subcard"
                            key={exp.id}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                <EntryKindIcon
                                  className="text-muted-foreground"
                                  type="experiment"
                                />
                                <ScienceStatus state={expState} />
                                {stale ? (
                                  <span className="text-caption text-muted-foreground">
                                    {t`(no job active)`}
                                  </span>
                                ) : null}
                                <span className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground tabular-nums">
                                  <span>
                                    {branchDisplayName(
                                      exp.branch,
                                      study.branches,
                                      study.root_session_id,
                                    )}
                                  </span>
                                  <span>
                                    {plural(expObs.length, {
                                      one: '# observation',
                                      other: '# observations',
                                    })}
                                  </span>
                                </span>
                              </div>
                              <button
                                className="cursor-pointer text-caption text-primary hover:underline"
                                onClick={() => setExpandedEntryId(expOpen ? '' : exp.id)}
                                type="button"
                              >
                                {expOpen ? t`Hide details` : t`Inspect run`}
                              </button>
                            </div>
                            <p className="mt-1 text-body-sm font-medium text-foreground">
                              {entryHeadline(exp, 180)}
                            </p>
                            {keyMetrics.length > 0 ? (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {keyMetrics.map((m, idx) => (
                                  <span
                                    className="rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 text-caption tabular-nums text-foreground/90"
                                    key={idx}
                                  >
                                    {m.metric}: {[m.value, m.unit].filter(Boolean).join(' ')}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                            {provenance.length > 0 ? (
                              <p className="mt-1.5 text-caption text-muted-foreground">
                                {t`Produced by: ${ph({ actions: provenance.join(', ') })}`}
                              </p>
                            ) : null}
                            {expOpen ? (
                              <div className="mt-2.5 border-t border-border/60 pt-2">
                                <ScienceEntryDetail
                                  backlinks={index.incomingById.get(exp.id) ?? []}
                                  byId={index.byId}
                                  entry={exp}
                                  links={links}
                                  onSelectEntry={onSelectEntry}
                                  titles={titles}
                                />
                                {expObs.length > 0 ? (
                                  <div className="mt-2.5 flex flex-col gap-1.5 border-t border-border/50 pt-2">
                                    <p className="text-caption font-medium text-muted-foreground">
                                      {t`Observations from this run (${ph({ count: expObs.length })})`}
                                    </p>
                                    {expObs.slice(0, 6).map((obs) => (
                                      <button
                                        className="flex w-full cursor-pointer items-start justify-between gap-2 rounded border border-border/50 bg-muted/20 px-2 py-1.5 text-left text-caption hover:bg-hover"
                                        key={obs.id}
                                        onClick={() => onSelectEntry(obs.id)}
                                        type="button"
                                      >
                                        <span className="min-w-0 flex-1 text-foreground">
                                          {entryHeadline(obs, 140)}
                                        </span>
                                        <span className="shrink-0 text-primary">{t`Inspect`}</span>
                                      </button>
                                    ))}
                                    {expObs.length > 6 ? (
                                      <button
                                        className="w-fit cursor-pointer text-caption text-primary hover:underline"
                                        onClick={() => onFollowThread(exp.id, false)}
                                        type="button"
                                      >
                                        {t`View all ${ph({ count: expObs.length })} observations in Explore`}
                                      </button>
                                    ) : null}
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}

                      {evidence.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          <p className="text-caption font-medium text-muted-foreground">
                            {t`Evidence (${ph({ count: evidence.length })})`}
                          </p>
                          {evidence.slice(0, 4).map((ev) => (
                            <button
                              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded border border-border/60 bg-background px-2.5 py-1.5 text-left text-caption hover:bg-hover"
                              key={ev.id}
                              onClick={() => onSelectEntry(ev.id)}
                              type="button"
                            >
                              <span className="min-w-0 flex-1 text-foreground">
                                {entryHeadline(ev, 140)}
                              </span>
                              <span className="shrink-0 text-primary">{t`Inspect`}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. CONFLICTS & REFRAMES */}
      {conflictsAndReframes.length > 0 ? (
        <section aria-label={t`Conflicts and reframes`} className="flex flex-col gap-2">
          <h2 className="text-overline font-semibold tracking-wider text-muted-foreground uppercase">
            {t`Conflicts & reframes (${ph({ count: conflictsAndReframes.length })})`}
          </h2>
          <div className="flex flex-col gap-2">
            {conflictsAndReframes.map((item) => (
              <div
                className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-warning/35 bg-warning/5 p-3"
                key={item.id}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-caption font-medium text-warning">
                    <AlertTriangleIcon aria-hidden="true" className="size-3.5" />
                    {ENTRY_TYPE_LABELS[item.type]}
                  </div>
                  <p className="mt-1 text-body-sm text-foreground">{entrySummary(item)}</p>
                </div>
                <button
                  className="cursor-pointer rounded-md border border-border bg-background px-2 py-1 text-caption text-foreground hover:bg-hover"
                  onClick={() => onFollowThread(item.id, true)}
                  type="button"
                >
                  {t`Trace`}
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
