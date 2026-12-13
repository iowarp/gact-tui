import type { ScienceEntry, ScienceStudy, ScienceView, SubagentRun } from '@clio/core/v3';
import {
  ArrowDownUpIcon,
  ArrowLeftRightIcon,
  ChevronsDownUpIcon,
  CompassIcon,
  FocusIcon,
  GitBranchIcon,
  LayersIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { useOpenTaskHandle } from '@/hooks/use-flow-run';
import { useRepository } from '@/hooks/use-repository';
import { useScienceLog } from '@/hooks/use-science-log';
import { activeA2uiOpenViewRuntime, useStudyViewFocus } from '@/lib/a2ui/open-view';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { useLiveStore } from '@/store/live-store';
import { FrameCommentsUnavailable } from './comments/frame-comments';
import { FileModeControls } from './file-mode-controls';
import { keepFocusInFrame, useFrameKeyRegion } from './file-viewer-modes';
import { FrameTalkTake } from './file-viewer-take';
import { FrameBar, FrameCrumbs, type FrameCrumb } from './primitives/frame-bar';
import { IconButton } from './primitives/icon-button';
import { StateView } from './primitives/state-view';
import {
  buildStudyIndex,
  computeStudyStats,
  EMPTY_SCIENCE_FILTERS,
  entryHeadline,
  filterStudyEntries,
  hasActiveFilters,
  traceThreadIds,
  type ScienceFilters,
  type ScienceGroupBy,
} from './science-log-explorer';
import { ScienceExploreView } from './science-log-explore';
import { StudyFilterBar, StudyHeader } from './science-log-filter-bar';
import {
  backlinks,
  branchTitle,
  isStaleRunningExperiment,
  messageForCall,
  scienceEntryDomId,
  studyName,
  studyViewDomId,
} from './science-log-model';
import { ScienceEntryDetailPanel } from './science-log-panel';
import type { ScienceCallLinks, ScienceFileReference } from './science-log-sources';
import { scienceLogTake } from './science-log-take';
import { ScienceFindingsView } from './science-log-views';
import { StudyGraph } from './study-graph';
import {
  useStudyGraphLayout,
  type StudyGraphDirection,
  type StudyGraphScope,
} from './study-graph-layout';
import { observationGroups } from './study-graph-model';
import { StudyViews } from './study-views';
import type { SubagentOpenTarget } from './subagent-card';
import { ph, plural, t } from '@lingui/core/macro';

export interface ScienceLogTabProps {
  sessionId: string;
  workspaceId: string;
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
  /** Open a folder in the Files view. */
  onOpenFolder?: (path: string) => void;
}

/** The Science log tab: Findings first, filterable Explore, and responsive Lineage graph. */
export function ScienceLogTab({
  sessionId,
  workspaceId,
  onOpenSubagent,
  onOpenFolder,
}: ScienceLogTabProps) {
  const log = useScienceLog(sessionId);
  const openTask = useOpenTaskHandle(onOpenSubagent);
  const viewInTranscript = useTranscriptJump(sessionId, workspaceId);
  if (log.isPending) return <StateView kind="loading" title={t`Loading the study`} />;
  if (log.error)
    return (
      <StateView
        detail={log.error.message}
        kind="error"
        title={t`The science log could not be read`}
      />
    );
  if (!log.data.in_study)
    return <StateView kind="empty" title={t`This session is not part of a study`} />;
  return (
    <ScienceLogView
      key={sessionId}
      onOpenFolder={onOpenFolder}
      onOpenTask={(handle) => openTask.mutate({ handle, target: 'canvas' })}
      onViewCall={(session, callId) => void viewInTranscript(session, callId)}
      onViewInTranscript={(entry) =>
        void viewInTranscript(entry.session || entry.branch, entry.invocation)
      }
      sessionId={sessionId}
      study={log.data}
      views={log.data.views.length ? <StudyViews study={log.data} /> : undefined}
    />
  );
}

export interface ScienceLogViewProps {
  study: ScienceStudy;
  /** The session the tab belongs to. */
  sessionId: string;
  onOpenTask?: (handle: string) => void;
  onOpenFolder?: (path: string) => void;
  onViewInTranscript?: (entry: ScienceEntry) => void;
  /** Scroll the transcript to a call an entry cites (a source or an analysis). */
  onViewCall?: (sessionId: string, callId: string) => void;
  /** A link to a cited file, when this surface carries it. */
  fileHref?: (file: ScienceFileReference) => string | undefined;
  /** Whether a node folder can be opened here; without it every folder opens. */
  folderAvailable?: (path: string) => boolean;
  /** Attached study views, shown in place when opened. */
  views?: ReactNode;
}

type LogMode = 'findings' | 'explore' | 'graph';

const MODES = [
  { value: 'findings', label: t`Findings`, icon: SparklesIcon },
  { value: 'explore', label: t`Explore`, icon: LayersIcon },
  { value: 'graph', label: t`Lineage`, icon: GitBranchIcon, shortcut: 'lineage' },
] as const;

const LARGE_STUDY_GRAPH_THRESHOLD = 35;

/**
 * Each study's chosen mode for this browser tab, defaulting to `findings` so the
 * person starts from results and hypotheses rather than a flat chronological log.
 */
const studyModeKey = (study: string) => `clio.science-log.mode.v2.${study}`;
function chosenStudyMode(study: string): LogMode {
  try {
    const saved = window.sessionStorage.getItem(studyModeKey(study));
    if (saved === 'explore' || saved === 'graph' || saved === 'findings') return saved;
    return 'findings';
  } catch {
    return 'findings';
  }
}
function chooseStudyMode(study: string, mode: LogMode): void {
  try {
    window.sessionStorage.setItem(studyModeKey(study), mode);
  } catch {
    // storage blocked
  }
}

const NO_MESSAGE_REFERENCE = {
  reason: t`Science log entries cannot be added to a message yet`,
  onSelect: () => undefined,
};

const DASHBOARD_ARTIFACT = /^artifact_[A-Za-z0-9_-]+$/u;

/** Full-width science explorer: Findings first, multi-filter Explore, responsive Lineage. */
export function ScienceLogView({
  study,
  onOpenTask,
  onOpenFolder,
  onViewInTranscript,
  onViewCall,
  fileHref,
  folderAvailable,
  views,
}: ScienceLogViewProps) {
  const index = useMemo(() => buildStudyIndex(study), [study]);
  const stats = useMemo(() => computeStudyStats(study, index), [study, index]);
  const staleExperiments = useMemo(
    () => index.experiments.filter((exp) => isStaleRunningExperiment(exp, study.branches)).length,
    [index.experiments, study.branches],
  );
  const name = useMemo(() => studyName(study), [study]);
  const byId = index.byId;
  const titles = useMemo(
    () => new Map(study.branches.map((branch) => [branch.session_id, branchTitle(branch)])),
    [study],
  );
  const cited = useMemo(() => backlinks(study.entries), [study]);
  const groups = useMemo(() => observationGroups(study), [study]);
  const groupOfEntry = useMemo(() => {
    const map = new Map<string, string>();
    for (const [groupId, ids] of groups) for (const id of ids) map.set(id, groupId);
    return map;
  }, [groups]);

  const [mode, setModeState] = useState<LogMode>(() => chosenStudyMode(study.study));
  const setMode = useCallback(
    (next: LogMode) => {
      chooseStudyMode(study.study, next);
      setModeState(next);
    },
    [study.study],
  );

  const [selected, setSelected] = useState<string>();
  const [revealed, setRevealed] = useState<{ id: string; at: number }>();
  const [threadRoot, setThreadRoot] = useState<string>();
  const [filters, setFilters] = useState<ScienceFilters>(EMPTY_SCIENCE_FILTERS);
  const [groupBy, setGroupBy] = useState<ScienceGroupBy>('hypothesis');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [activeViewEntry, setActiveViewEntry] = useState<string>();
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [scope, setScope] = useState<StudyGraphScope>('all');
  const [graphFullMode, setGraphFullMode] = useState(false);
  const [directionOverride, setDirectionOverride] = useState<StudyGraphDirection>();
  const [paneWidth, setPaneWidth] = useState(960);

  const hostRef = useRef<HTMLDivElement>(null);
  const keyRegion = useFrameKeyRegion(hostRef);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width) setPaneWidth(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useShortcut(
    'lineage',
    () => {
      setMode(mode === 'graph' ? 'findings' : 'graph');
      keepFocusInFrame(hostRef.current);
    },
    { region: keyRegion },
  );

  const toggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }, []);
  const collapseAllGroups = useCallback(() => setExpandedGroups(new Set()), []);
  const ensureGroupExpanded = useCallback(
    (entryId: string) => {
      const groupId = groupOfEntry.get(entryId);
      if (!groupId) return;
      setExpandedGroups((current) => {
        if (current.has(groupId)) return current;
        const next = new Set(current);
        next.add(groupId);
        return next;
      });
    },
    [groupOfEntry],
  );

  const activeThreadIds = useMemo(
    () => (threadRoot ? traceThreadIds(threadRoot, index) : undefined),
    [index, threadRoot],
  );
  const threadRootEntry = threadRoot ? byId.get(threadRoot) : undefined;

  const effectiveFilters = useMemo<ScienceFilters>(
    () => (threadRoot ? { ...filters, threadId: threadRoot } : filters),
    [filters, threadRoot],
  );

  const filteredEntries = useMemo(
    () => filterStudyEntries(study, index, effectiveFilters),
    [study, index, effectiveFilters],
  );

  const entry = selected ? byId.get(selected) : undefined;

  /** Follow a citation or node to its entry, switching to Explore if needed. */
  const revealEntry = useCallback(
    (id: string) => {
      if (!byId.has(id)) return;
      ensureGroupExpanded(id);
      setActiveViewEntry(undefined);
      setSelected(id);
      setRevealed({ id, at: Date.now() });
      if (mode === 'findings') setMode('explore');
    },
    [byId, ensureGroupExpanded, mode, setMode],
  );

  /** Focus a single scientific thread across Findings, Explore, and Lineage. */
  const traceThread = useCallback(
    (id: string, targetMode?: LogMode) => {
      if (!byId.has(id)) return;
      setActiveViewEntry(undefined);
      setThreadRoot(id);
      setSelected(id);
      setScope('all');
      if (targetMode) setMode(targetMode);
    },
    [byId, setMode],
  );

  useEffect(() => {
    if (!revealed || mode !== 'explore') return;
    const frame = window.requestAnimationFrame(() => {
      const row = document.getElementById(scienceEntryDomId(revealed.id));
      row?.scrollIntoView?.({ block: 'nearest' });
      row?.querySelector<HTMLElement>('[data-entry-row]')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [revealed, mode]);

  const openView = (view: ScienceView) => {
    const runtime = activeA2uiOpenViewRuntime();
    if (
      runtime &&
      view.kind === 'dashboard' &&
      view.artifact_id &&
      DASHBOARD_ARTIFACT.test(view.artifact_id)
    ) {
      runtime.openView(`artifact://${view.artifact_id}`);
    } else if (views) {
      setActiveViewEntry(view.entry);
    }
  };

  // Honor `openView` focus requests from A2UI surfaces.
  const requestedView = useStudyViewFocus((state) => state.entry);
  const request = useStudyViewFocus((state) => state.nonce);
  const [answered, setAnswered] = useState<number>();
  if (
    views &&
    requestedView &&
    request !== answered &&
    study.views.some((view) => view.entry === requestedView)
  ) {
    setAnswered(request);
    setActiveViewEntry(requestedView);
  }
  useEffect(() => {
    if (answered !== undefined) useStudyViewFocus.getState().clear();
  }, [answered]);
  useEffect(() => {
    if (activeViewEntry) {
      document
        .getElementById(studyViewDomId(activeViewEntry))
        ?.scrollIntoView?.({ block: 'start' });
    }
  }, [activeViewEntry]);

  // Decide which entries the Lineage graph displays so large studies stay crisp.
  const isLargeStudy = study.entries.length > LARGE_STUDY_GRAPH_THRESHOLD;
  const graphAllowedIds = useMemo(() => {
    if (activeThreadIds) return activeThreadIds;
    if (hasActiveFilters(filters)) return new Set(filteredEntries.map((e) => e.id));
    if (isLargeStudy && !graphFullMode) {
      // Study overview spine: questions, hypotheses, conclusions, conflicts, reframes.
      const spine = new Set<string>();
      for (const e of study.entries) {
        if (
          e.type === 'question' ||
          e.type === 'hypothesis' ||
          e.type === 'conclusion' ||
          e.type === 'conflict' ||
          e.type === 'reframe'
        ) {
          spine.add(e.id);
        }
      }
      if (selected) spine.add(selected);
      return spine;
    }
    return undefined;
  }, [activeThreadIds, filters, filteredEntries, isLargeStudy, graphFullMode, study.entries, selected]);

  const effectiveDirection: StudyGraphDirection =
    directionOverride ?? (paneWidth < 640 ? 'vertical' : 'horizontal');

  const graph = useStudyGraphLayout(
    study,
    selected,
    scope,
    mode === 'graph',
    expandedGroups,
    effectiveDirection,
    graphAllowedIds,
  );

  const callLinks: ScienceCallLinks = useMemo(
    () => ({ onViewCall, fileHref, titles }),
    [onViewCall, fileHref, titles],
  );

  const openedView = activeViewEntry
    ? study.views.find((view) => view.entry === activeViewEntry)
    : undefined;

  const crumbs: FrameCrumb[] = openedView
    ? [
        { label: t`Science log`, onSelect: () => setActiveViewEntry(undefined) },
        { label: openedView.title || t`Untitled view` },
      ]
    : [{ label: t`Science log` }];

  const take = scienceLogTake({
    study,
    shown: filteredEntries,
    entry,
    ...(mode === 'graph' && selected
      ? {
          onShowInLog: () => {
            setMode('explore');
            if (!groups.has(selected)) revealEntry(selected);
          },
        }
      : {}),
    onViewInTranscript,
    onOpenTask,
    onOpenFolder,
    folderAvailable,
  });

  const filtersActive = hasActiveFilters(filters);
  const isNarrow = paneWidth < 640;

  return (
    <Tabs
      className="flex h-full min-h-0 min-w-0 flex-col gap-0"
      onValueChange={(value) => {
        setActiveViewEntry(undefined);
        if (value === 'findings' || value === 'explore' || value === 'graph') setMode(value);
      }}
      ref={hostRef}
      value={mode}
    >
      <FrameBar
        actions={
          <FrameTalkTake
            addToMessage={NO_MESSAGE_REFERENCE}
            comments={<FrameCommentsUnavailable reason={t`Not available for the science log`} />}
            copy={take.copy}
            open={take.open}
          />
        }
        format={
          <>
            <FileModeControls
              label={t`Science log views`}
              modes={MODES}
              onChange={(value) => {
                setActiveViewEntry(undefined);
                if (value === 'findings' || value === 'explore' || value === 'graph') setMode(value);
              }}
              value={mode}
            />
            {mode === 'graph' ? (
              <>
                <IconButton
                  aria-pressed={effectiveDirection === 'vertical'}
                  className="[&_svg]:size-3.5"
                  icon={
                    effectiveDirection === 'vertical' ? (
                      <ArrowLeftRightIcon aria-hidden="true" />
                    ) : (
                      <ArrowDownUpIcon aria-hidden="true" />
                    )
                  }
                  label={
                    effectiveDirection === 'vertical'
                      ? t`Switch to left-to-right layout`
                      : t`Switch to top-to-bottom layout`
                  }
                  onClick={() =>
                    setDirectionOverride(
                      effectiveDirection === 'vertical' ? 'horizontal' : 'vertical',
                    )
                  }
                />
                <IconButton
                  aria-pressed={scope === 'linked'}
                  className="[&_svg]:size-3.5"
                  disabledReason={selected ? undefined : t`Select an entry first`}
                  icon={<FocusIcon aria-hidden="true" />}
                  label={t`Only the selected entry and its links`}
                  onClick={() => setScope(scope === 'linked' ? 'all' : 'linked')}
                />
                {expandedGroups.size > 0 ? (
                  <IconButton
                    className="[&_svg]:size-3.5"
                    icon={<ChevronsDownUpIcon aria-hidden="true" />}
                    label={t`Collapse observations`}
                    onClick={collapseAllGroups}
                  />
                ) : null}
              </>
            ) : null}
          </>
        }
        label={t`Science log`}
        what={
          <span className="tabular-nums">
            {plural(filteredEntries.length, { one: '# entry', other: '# entries' })}
          </span>
        }
        where={<FrameCrumbs parts={crumbs} />}
      />

      {/* Shared Study Header: Research Question + plain stats pulse + mode tabs + attached views */}
      {!openedView ? (
        <StudyHeader
          mode={mode}
          name={name}
          onModeChange={(next) => {
            setActiveViewEntry(undefined);
            setMode(next);
          }}
          onOpenView={openView}
          staleExperiments={staleExperiments}
          stats={stats}
          views={study.views}
        />
      ) : null}

      {/* Shared Active Thread Banner */}
      {!openedView && threadRootEntry && activeThreadIds ? (
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-primary/25 bg-primary/5 px-4 py-1.5 text-xs"
          data-thread-banner
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <CompassIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
            <span className="font-medium text-foreground">{t`Tracing thread:`}</span>
            <span className="truncate text-muted-foreground">
              {entryHeadline(threadRootEntry)}
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              ({plural(activeThreadIds.size, { one: '# entry', other: '# entries' })})
            </span>
          </div>
          <div className="flex items-center gap-2">
            {mode !== 'graph' ? (
              <button
                className="font-medium text-primary hover:underline"
                onClick={() => setMode('graph')}
                type="button"
              >
                {t`View in lineage`}
              </button>
            ) : (
              <button
                className="font-medium text-primary hover:underline"
                onClick={() => setMode('explore')}
                type="button"
              >
                {t`View in explore`}
              </button>
            )}
            <button
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-hover hover:text-foreground"
              onClick={() => setThreadRoot(undefined)}
              type="button"
            >
              <XIcon aria-hidden="true" className="size-3" />
              {t`Clear`}
            </button>
          </div>
        </div>
      ) : null}

      {/* Shared Multi-Dimensional Filter Bar (visible in Explore & Lineage) */}
      {!openedView && (mode === 'explore' || mode === 'graph') ? (
        <StudyFilterBar
          expanded={!isNarrow || filtersExpanded}
          filters={filters}
          filtersActive={filtersActive}
          index={index}
          isNarrow={isNarrow}
          onChange={setFilters}
          onReset={() => setFilters(EMPTY_SCIENCE_FILTERS)}
          onToggleExpanded={() => setFiltersExpanded((v) => !v)}
          resultCount={filteredEntries.length}
          study={study}
          totalCount={study.entries.length}
        />
      ) : null}

      {/* Main content area (full width, no redundant Study sidebar) */}
      {openedView ? (
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">{views}</div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TabsContent className="min-h-0 min-w-0 flex-1 overflow-y-auto" value="findings">
            {study.entries.length ? (
              <ScienceFindingsView
                activeThreadId={threadRoot ?? ''}
                filteredEntries={filteredEntries}
                index={index}
                links={callLinks}
                onFollowThread={(id, openLineage) =>
                  traceThread(id, openLineage ? 'graph' : 'explore')
                }
                onSelectEntry={revealEntry}
                onViewInTranscript={onViewInTranscript}
                study={study}
                titles={titles}
              />
            ) : (
              <StateView kind="empty" title={t`This study has written no entries yet`} />
            )}
          </TabsContent>

          <TabsContent className="min-h-0 min-w-0 flex-1 overflow-y-auto" value="explore">
            <ScienceExploreView
              backlinksMap={cited}
              filteredEntries={filteredEntries}
              groupBy={groupBy}
              index={index}
              links={callLinks}
              onGroupByChange={setGroupBy}
              onSelectEntry={(id) => setSelected((current) => (current === id ? undefined : id || undefined))}
              onTraceThread={(id, openLineage) =>
                traceThread(id, openLineage ? 'graph' : 'explore')
              }
              onViewInTranscript={onViewInTranscript}
              selectedEntryId={selected ?? ''}
              study={study}
              titles={titles}
            />
          </TabsContent>

          <TabsContent className="flex min-h-0 min-w-0 flex-1 flex-col" value="graph">
            {isLargeStudy && !activeThreadIds && !filtersActive ? (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-4 py-1.5 text-xs text-muted-foreground">
                <span>
                  {graphFullMode
                    ? t`Showing all ${ph({ count: study.entries.length })} entries.`
                    : t`Showing study overview (questions, hypotheses, and conclusions) for clarity. Click any node to trace its full thread.`}
                </span>
                <button
                  className="font-medium text-primary hover:underline"
                  onClick={() => setGraphFullMode((v) => !v)}
                  type="button"
                >
                  {graphFullMode ? t`Show study overview` : t`Show all entries`}
                </button>
              </div>
            ) : null}
            {graph && !graph.empty ? (
              <>
                <div className="min-h-0 flex-1">
                  <StudyGraph
                    graph={graph}
                    onSelectEntry={(id) =>
                      setSelected((current) => (current === id ? undefined : id))
                    }
                    onToggleGroup={toggleGroup}
                    selectedEntry={selected}
                  />
                </div>
                {entry ? (
                  <ScienceEntryDetailPanel
                    backlinks={cited.get(entry.id) ?? []}
                    branches={study.branches}
                    byId={byId}
                    entry={entry}
                    links={callLinks}
                    onClose={() => setSelected(undefined)}
                    onSelectEntry={revealEntry}
                    onShowInLog={() => {
                      setMode('explore');
                      revealEntry(entry.id);
                    }}
                    onTraceThread={(id) => traceThread(id, 'graph')}
                    onViewInTranscript={onViewInTranscript}
                    titles={titles}
                  />
                ) : null}
              </>
            ) : (
              <StateView kind="empty" title={t`No entries to graph yet`} />
            )}
          </TabsContent>
        </div>
      )}
    </Tabs>
  );
}

/**
 * Scroll the transcript to a recorded tool call (the one that wrote an entry, or
 * one an entry cites): in this session
 * through the transcript's own `#message-…/activity-…` anchor, in another branch
 * by opening that session at the same anchor.
 */
function useTranscriptJump(sessionId: string, workspaceId: string) {
  const navigate = useNavigate();
  const repository = useRepository();
  return useCallback(
    async (session: string, callId: string) => {
      if (!session || !callId) return;
      const { messages: loadedMessages, tools: loadedTools } = useLiveStore.getState().entities;
      const loaded = Object.values(loadedMessages);
      let messageId = messageForCall(loaded, session, callId, loadedTools);
      if (!messageId) {
        try {
          // Page back from the newest messages until the call is found; only one
          // page is held at a time, never the whole conversation.
          let before: string | undefined;
          for (;;) {
            const page = await repository.transcript(session, undefined, {
              limit: TRANSCRIPT_PAGE_SIZE,
              before,
            });
            const pageTools = page.tools.length
              ? {
                  ...loadedTools,
                  ...Object.fromEntries(page.tools.map((tool) => [tool.id, tool])),
                }
              : loadedTools;
            messageId = messageForCall(page.messages, session, callId, pageTools);
            if (messageId || !page.next_cursor || page.next_cursor === before) break;
            before = page.next_cursor;
          }
        } catch {
          messageId = undefined;
        }
      }
      if (!messageId) {
        toast.error(t`That tool call is not in the transcript.`);
        return;
      }
      const hash = `#message-${encodeURIComponent(messageId)}/activity-${encodeURIComponent(callId)}`;
      if (session === sessionId) {
        if (window.location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
        else window.location.hash = hash;
        return;
      }
      navigate(
        `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(session)}${hash}`,
      );
    },
    [navigate, repository, sessionId, workspaceId],
  );
}
