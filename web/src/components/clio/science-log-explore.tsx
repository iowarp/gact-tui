import type { ScienceEntry, ScienceStudy } from '@clio/core/v3';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  GitBranchIcon,
  LayersIcon,
  MessageSquareTextIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { cn } from '@clio/view-kit/react/cn';
import { EntryKindIcon, ScienceStatus } from './science-log-icons';
import { entryLabel, entryState, humanizeText, type EntryEdge } from './science-log-model';
import {
  branchDisplayName,
  entryHeadline,
  groupStudyEntries,
  plainProvenanceBadges,
  type ScienceGroupBy,
  type StudyIndex,
} from './science-log-explorer';
import { ScienceEntryDetail } from './science-log-panel';
import type { ScienceCallLinks } from './science-log-sources';
import type { ScienceVerticalSpace } from './science-map-layout';
import { ph, plural, t } from '@lingui/core/macro';

export interface ScienceExploreViewProps {
  study: ScienceStudy;
  index: StudyIndex;
  filteredEntries: readonly ScienceEntry[];
  groupBy: ScienceGroupBy;
  onGroupByChange: (next: ScienceGroupBy) => void;
  selectedEntryId: string;
  onSelectEntry: (entryId: string) => void;
  onFollowEntry?: (entryId: string) => void;
  /** Bring an entry's card into view on the Map. */
  onShowOnMap: (entryId: string) => void;
  onViewInTranscript?: (entry: ScienceEntry) => void;
  backlinksMap: ReadonlyMap<string, EntryEdge[]>;
  links: ScienceCallLinks;
  titles: ReadonlyMap<string, string>;
  verticalSpace?: ScienceVerticalSpace;
}

const GROUP_PAGE_SIZE = 25;

export function ScienceExploreView({
  study,
  index,
  filteredEntries,
  groupBy,
  onGroupByChange,
  selectedEntryId,
  onSelectEntry,
  onFollowEntry = onSelectEntry,
  onShowOnMap,
  onViewInTranscript,
  backlinksMap,
  links,
  titles,
  verticalSpace = 'normal',
}: ScienceExploreViewProps) {
  const groups = useMemo(
    () => groupStudyEntries(filteredEntries, groupBy, study, index),
    [filteredEntries, groupBy, study, index],
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-3 px-3 py-3 sm:px-4" data-slot="science-explore-view">
      {/* Group-by selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
            <LayersIcon aria-hidden="true" className="size-3.5" />
            {t`Group by:`}
          </span>
          {(
            [
              ['hypothesis', t`Idea`],
              ['experiment', t`Method`],
              ['agent', t`Agent`],
              ['status', t`Status`],
              ['timeline', t`Timeline`],
            ] as const
          ).map(([key, label]) => (
            <button
              aria-pressed={groupBy === key}
              className={cn(
                'cursor-pointer rounded-full border px-2.5 py-0.5 text-caption transition-colors',
                groupBy === key
                  ? 'border-primary/50 bg-primary/15 font-medium text-foreground'
                  : 'border-border bg-muted/30 text-muted-foreground hover:text-foreground',
              )}
              key={key}
              onClick={() => onGroupByChange(key)}
              type="button"
            >
              {label}
            </button>
          ))}
        </div>
        <span className="flex items-center gap-2 text-caption text-muted-foreground tabular-nums">
          <span>{plural(filteredEntries.length, { one: '# entry', other: '# entries' })}</span>
          <span>{plural(groups.length, { one: '# group', other: '# groups' })}</span>
        </span>
      </div>

      {groups.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-body-sm text-muted-foreground">
          {t`No entries match the current filters. Clear a filter or search term to see more of the study.`}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {groups.map((group) => {
            const selectedIndex = group.entries.findIndex((e) => e.id === selectedEntryId);
            const isCollapsed = selectedIndex < 0 && collapsedGroups.has(group.key);
            const limit = Math.max(visibleCounts[group.key] ?? GROUP_PAGE_SIZE, selectedIndex + 1);
            const visibleRows = group.entries.slice(0, limit);
            const remaining = group.entries.length - visibleRows.length;

            return (
              <section
                className="overflow-hidden rounded-lg border border-border bg-card/50"
                data-slot="science-explore-group"
                key={group.key}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/30 px-3 py-2">
                  <button
                    aria-expanded={!isCollapsed}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                    onClick={() => toggleGroup(group.key)}
                    type="button"
                  >
                    {isCollapsed ? (
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    ) : (
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    )}
                    {group.stateLabel && group.stateTone ? (
                      <ScienceStatus
                        state={{ label: group.stateLabel, tone: group.stateTone }}
                      />
                    ) : null}
                    <span
                      className={cn(
                        'min-w-0 text-ui font-semibold text-foreground',
                        verticalSpace === 'normal' && 'truncate',
                        verticalSpace === 'tall' && 'line-clamp-3 break-words whitespace-normal',
                        verticalSpace === 'full' && 'break-words whitespace-normal',
                      )}
                    >
                      {group.title}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-2 text-caption text-muted-foreground tabular-nums">
                    <span>
                      {plural(group.entries.length, { one: '# entry', other: '# entries' })}
                    </span>
                    {group.agentCount > 1 ? (
                      <span>
                        {plural(group.agentCount, { one: '# agent', other: '# agents' })}
                      </span>
                    ) : null}
                    {group.anchorEntryId ? (
                      <button
                        className="inline-flex cursor-pointer items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-caption text-primary hover:bg-primary/10"
                        onClick={() => onShowOnMap(group.anchorEntryId!)}
                        type="button"
                      >
                        <GitBranchIcon aria-hidden="true" className="size-3" />
                        {t`Show on the map`}
                      </button>
                    ) : null}
                  </div>
                </div>

                {!isCollapsed ? (
                  <div className="divide-y divide-border/50">
                    {visibleRows.map((entry) => {
                      const expanded = selectedEntryId === entry.id;
                      const state = entryState(entry, study.branches);
                      const agentLabel = branchDisplayName(
                        entry.branch,
                        study.branches,
                        study.root_session_id,
                      );
                      const prov =
                        entry.type === 'observation' ? plainProvenanceBadges(entry) : [];

                      return (
                        <div className="bg-background" key={entry.id}>
                          <button
                            aria-expanded={expanded}
                            className={cn(
                              'flex w-full cursor-pointer items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-hover/60',
                              expanded && 'bg-muted/35',
                            )}
                            data-entry-row
                            onClick={() => onSelectEntry(expanded ? '' : entry.id)}
                            type="button"
                          >
                            <ChevronRightIcon
                              aria-hidden="true"
                              className={cn(
                                'mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform',
                                expanded && 'rotate-90',
                              )}
                            />
                            <EntryKindIcon
                              className="mt-1 shrink-0 text-muted-foreground"
                              type={entry.type}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-meta font-medium text-muted-foreground">
                                  {entryLabel(entry)}
                                </span>
                                <ScienceStatus state={state} />
                                <span className="ml-auto text-caption text-muted-foreground">
                                  {humanizeText(agentLabel, index.nameOf)}
                                </span>
                              </div>
                              <p className="mt-0.5 text-ui leading-relaxed font-normal text-foreground [overflow-wrap:anywhere]">
                                {entryHeadline(
                                  entry,
                                  expanded || verticalSpace === 'full'
                                    ? Number.POSITIVE_INFINITY
                                    : verticalSpace === 'tall'
                                      ? 400
                                      : 160,
                                  index.nameOf,
                                )}
                              </p>
                              {!expanded && prov.length > 0 ? (
                                <p className="mt-0.5 text-caption text-muted-foreground">
                                  {t`Produced by: ${ph({ actions: humanizeText(prov.join(', '), index.nameOf) })}`}
                                </p>
                              ) : null}
                            </div>
                          </button>

                          {expanded ? (
                            <div
                              className="border-t border-border/50 bg-muted/15 px-3 py-2.5 pl-9"
                              data-slot="science-inline-detail"
                            >
                              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                                <button
                                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 py-0.5 text-caption font-medium text-primary hover:bg-primary/15"
                                  onClick={() => onShowOnMap(entry.id)}
                                  type="button"
                                >
                                  <GitBranchIcon aria-hidden="true" className="size-3" />
                                  {t`Show on the map`}
                                </button>
                                {entry.invocation && onViewInTranscript ? (
                                  <button
                                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-caption text-muted-foreground hover:text-foreground"
                                    onClick={() => onViewInTranscript(entry)}
                                    type="button"
                                  >
                                    <MessageSquareTextIcon aria-hidden="true" className="size-3" />
                                    {t`Show in conversation`}
                                  </button>
                                ) : null}
                              </div>
                              <ScienceEntryDetail
                                backlinks={backlinksMap.get(entry.id) ?? []}
                                byId={index.byId}
                                entry={entry}
                                links={links}
                                onSelectEntry={onFollowEntry}
                                titles={titles}
                              />
                            </div>
                          ) : null}
                        </div>
                      );
                    })}

                    {remaining > 0 ? (
                      <div className="flex justify-center bg-muted/10 py-2">
                        <button
                          className="cursor-pointer rounded-md border border-border bg-background px-3 py-1 text-caption font-medium text-primary hover:bg-hover"
                          onClick={() =>
                            setVisibleCounts((prev) => ({
                              ...prev,
                              [group.key]: limit + GROUP_PAGE_SIZE,
                            }))
                          }
                          type="button"
                        >
                          {t`Show ${ph({ next: Math.min(remaining, GROUP_PAGE_SIZE) })} more of ${ph({ total: group.entries.length })}`}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
