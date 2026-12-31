import type {
  ScienceBuildsOn,
  ScienceEntry,
  ScienceStudy,
  ScienceView,
  ScienceWaitingQuestion,
  SubagentRun,
} from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Tabs, TabsContent } from '@clio/view-kit/react/tabs';
import { useOpenTaskHandle } from '@/hooks/use-flow-run';
import { useRepository } from '@/hooks/use-repository';
import { scienceLogQueryKey, useWriteStudyReport } from '@/hooks/use-science-log';
import {
  activeA2uiOpenViewRuntime,
  useScienceEntryFocus,
  useStudyViewFocus,
} from '@/lib/a2ui/open-view';
import { connectionScope } from '@/lib/connection-scope';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { FrameCommentsUnavailable } from './comments/frame-comments';
import { FrameTalkTake } from './file-viewer-take';
import { PresentationNavigation } from './presentation-navigation';
import { FrameBar, FrameCrumbs, type FrameCrumb } from '@clio/view-kit/react/frame-bar';
import { StateView } from '@clio/view-kit/react/state-view';
import { RunDrawer, ScienceChecksGrid } from './science-checks-grid';
import { ScienceFindings } from './science-findings';
import { HowWeKnow, type TraceStart } from './science-how-we-know';
import {
  buildStudyIndex,
  EMPTY_SCIENCE_FILTERS,
  filterStudyEntries,
  hasActiveFilters,
  type ScienceFilters,
  type ScienceGroupBy,
} from './science-log-explorer';
import { ScienceExploreView } from './science-log-explore';
import {
  StudyFilterBar,
  StudyHeader,
  type ScienceLogMode,
  type ScienceVerticalSpace,
} from './science-log-filter-bar';
import { VERTICAL_SPACE_STEPS } from './science-map-layout';
import {
  backlinks,
  branchTitle,
  messageForCall,
  studyName,
  studyViewDomId,
} from './science-log-model';
import { ScienceEntryDetailPanel } from './science-log-panel';
import type { ScienceCallLinks, ScienceFileReference } from './science-log-sources';
import { scienceLogTake } from './science-log-take';
import { ScienceMap } from './science-map';
import { PaneResizeHandle } from './science-marks';
import { ReportPreview, type ReportProgress } from './science-report';
import { buildStudyView } from './science-study-view';
import { StudyViews } from './study-views';
import type { SubagentOpenTarget } from './subagent-card';
import { plural, t } from '@lingui/core/macro';

export interface ScienceLogTabProps {
  sessionId: string;
  workspaceId: string;
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
  /** Open a folder in the Files view. */
  onOpenFolder?: (path: string) => void;
  /** Open a workspace file in the workbench viewer (defaults to PresentationNavigation). */
  onOpenFile?: (path: string) => void;
}

/** The Science log tab: the Map, Findings, Checks by runs, and the filterable Explore. */
export function ScienceLogTab({
  sessionId,
  workspaceId,
  onOpenSubagent,
  onOpenFolder,
  onOpenFile,
}: ScienceLogTabProps) {
  const openTask = useOpenTaskHandle(onOpenSubagent);
  const viewInTranscript = useTranscriptJump(sessionId, workspaceId);
  const navigation = useContext(PresentationNavigation);
  const openFile = onOpenFile ?? navigation?.onOpenFile;
  const repository = useRepository();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const currentTargetRef = useRef({ scope, sessionId });
  useEffect(() => {
    currentTargetRef.current = { scope, sessionId };
  }, [scope, sessionId]);
  const writer = useWriteStudyReport(sessionId, workspaceId, openFile);
  const { log } = writer;
  const answer = useMutation({
    mutationFn: ({
      question,
      value,
      repository: targetRepository,
    }: {
      question: ScienceWaitingQuestion;
      value: string;
      repository: typeof repository;
      scope: string;
      sessionId: string;
    }) =>
      targetRepository.answerQuestion(question.session_id, question.handle, {
        answer: value,
        selected_options: [value],
      }),
    onError: (error: Error, variables) => {
      if (
        variables.scope === currentTargetRef.current.scope &&
        variables.sessionId === currentTargetRef.current.sessionId
      ) {
        toast.error(error.message);
      }
    },
    onSettled: (_data, _error, variables) =>
      queryClient.invalidateQueries({
        queryKey: scienceLogQueryKey(variables.scope, variables.sessionId),
      }),
  });
  if (log.isPending) return <StateView kind="loading" title={t`Loading the study`} />;
  if (!log.data)
    return (
      <StateView
        detail={log.error?.message}
        kind="error"
        title={t`The science log could not be read`}
      />
    );
  if (!log.data.in_study)
    return <StateView kind="empty" title={t`This session is not part of a study`} />;
  return (
    <ScienceLogView
      answering={
        answer.isPending &&
        answer.variables?.scope === scope &&
        answer.variables?.sessionId === sessionId
      }
      key={`${scope}:${sessionId}`}
      onAnswerQuestion={(question, value) =>
        answer.mutate({ question, value, repository, scope, sessionId })
      }
      onOpenFolder={onOpenFolder}
      onOpenReport={openFile}
      onOpenStudy={(row) =>
        row.session_id
          ? navigate(
              `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(row.session_id)}?panel=science-log`,
            )
          : undefined
      }
      onOpenTask={(handle) => openTask.mutate({ handle, target: 'canvas' })}
      onViewCall={(session, callId) => void viewInTranscript(session, callId)}
      onViewInTranscript={(entry) =>
        void viewInTranscript(entry.session || entry.branch, entry.invocation)
      }
      onWriteReport={writer.start}
      reportError={writer.error}
      reportStartedAt={writer.startedAt}
      sessionId={sessionId}
      study={log.data}
      views={log.data.views.length ? <StudyViews study={log.data} /> : undefined}
      writingReport={writer.active}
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
  /** Answer a question of the study that waits on the person. */
  onAnswerQuestion?: (question: ScienceWaitingQuestion, value: string) => void;
  answering?: boolean;
  /** Open the study a question builds on. */
  onOpenStudy?: (row: ScienceBuildsOn) => void;
  /** Open the compiled report file in the workbench viewer. */
  onOpenReport?: (path: string) => void;
  onWriteReport?: () => void;
  writingReport?: boolean;
  reportError?: string | null;
  reportStartedAt?: number;
}

type LogMode = ScienceLogMode;

const MODES: readonly LogMode[] = ['map', 'findings', 'checks', 'explore'];

/** Each study's chosen mode for this browser tab. A study opens on the Map. */
const studyModeKey = (study: string) => `clio.science-log.mode.v3.${study}`;
function chosenStudyMode(study: string): LogMode {
  try {
    const saved = window.sessionStorage.getItem(studyModeKey(study));
    return MODES.find((mode) => mode === saved) ?? 'map';
  } catch {
    return 'map';
  }
}
function chooseStudyMode(study: string, mode: LogMode): void {
  try {
    window.sessionStorage.setItem(studyModeKey(study), mode);
  } catch {
    // storage blocked
  }
}

const studySpaceKey = (study: string) => `clio.science-log.vspace.v1.${study}`;
function chosenVerticalSpace(study: string): ScienceVerticalSpace {
  try {
    const saved = window.sessionStorage.getItem(studySpaceKey(study));
    return VERTICAL_SPACE_STEPS.find((value) => value === saved) ?? 'normal';
  } catch {
    return 'normal';
  }
}
function chooseVerticalSpace(study: string, space: ScienceVerticalSpace): void {
  try {
    window.sessionStorage.setItem(studySpaceKey(study), space);
  } catch {
    // storage blocked
  }
}

const studyHeaderCollapsedKey = (study: string) => `clio.science-log.header-collapsed.v2.${study}`;
function chosenHeaderCollapsed(study: string): boolean {
  try {
    const saved = window.sessionStorage.getItem(studyHeaderCollapsedKey(study));
    return saved === null ? true : saved === '1';
  } catch {
    return true;
  }
}
function chooseHeaderCollapsed(study: string, collapsed: boolean): void {
  try {
    window.sessionStorage.setItem(studyHeaderCollapsedKey(study), collapsed ? '1' : '0');
  } catch {
    // storage blocked
  }
}

const DASHBOARD_ARTIFACT = /^artifact_[A-Za-z0-9_-]+$/u;
const TRACE_DEFAULT = 440;
const TRACE_MIN = 280;
const TRACE_MAX = 900;

/** The Science log: Map first, Findings, Checks by runs, and the filterable Explore. */
export function ScienceLogView({
  study,
  onOpenTask,
  onOpenFolder,
  onViewInTranscript,
  onViewCall,
  fileHref,
  folderAvailable,
  views,
  onAnswerQuestion,
  answering,
  onOpenStudy,
  onOpenReport,
  onWriteReport,
  writingReport,
  reportError,
  reportStartedAt,
}: ScienceLogViewProps) {
  const view = useMemo(() => buildStudyView(study), [study]);
  const index = useMemo(() => buildStudyIndex(study, view.nameOf), [study, view.nameOf]);
  const name = view.humanizeText(view.current?.statement || studyName(study));
  const byId = index.byId;
  const titles = useMemo(
    () => new Map(study.branches.map((branch) => [branch.session_id, view.humanizeText(branchTitle(branch))])),
    [study, view],
  );
  const cited = useMemo(() => backlinks(study.entries), [study]);

  const [mode, setModeState] = useState<LogMode>(() => chosenStudyMode(study.study));
  const setMode = useCallback(
    (next: LogMode) => {
      chooseStudyMode(study.study, next);
      setModeState(next);
    },
    [study.study],
  );
  const [verticalSpace, setVerticalSpaceState] = useState<ScienceVerticalSpace>(() =>
    chosenVerticalSpace(study.study),
  );
  const setVerticalSpace = useCallback(
    (next: ScienceVerticalSpace) => {
      chooseVerticalSpace(study.study, next);
      setVerticalSpaceState(next);
    },
    [study.study],
  );
  const [headerCollapsed, setHeaderCollapsedState] = useState<boolean>(() =>
    chosenHeaderCollapsed(study.study),
  );
  const toggleHeaderCollapsed = useCallback(() => {
    setHeaderCollapsedState((prev) => {
      const next = !prev;
      chooseHeaderCollapsed(study.study, next);
      return next;
    });
  }, [study.study]);

  const [selected, setSelected] = useState<string>();
  const [selectedRun, setSelectedRun] = useState<string>();
  const [trace, setTrace] = useState<TraceStart>();
  const [traceWidth, setTraceWidth] = useState(TRACE_DEFAULT);
  const [revealed, setRevealed] = useState<{ id: string; at: number }>();
  const [mapReveal, setMapReveal] = useState<{ id: string; at: number }>();
  const [filters, setFilters] = useState<ScienceFilters>(EMPTY_SCIENCE_FILTERS);
  const [groupBy, setGroupBy] = useState<ScienceGroupBy>('hypothesis');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [activeViewEntry, setActiveViewEntry] = useState<string>();
  const [showReport, setShowReport] = useState(false);
  const [paneWidth, setPaneWidth] = useState(960);

  const hostRef = useRef<HTMLDivElement>(null);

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

  const filteredEntries = useMemo(
    () => filterStudyEntries(study, index, filters),
    [study, index, filters],
  );

  const entry = selected ? byId.get(selected) : undefined;
  const run = selectedRun ? view.resultById.get(selectedRun) : undefined;

  /** Open an entry's details where the person is; a run that resolved a check opens as a run. */
  const selectEntry = useCallback(
    (id: string) => {
      if (!byId.has(id)) return;
      setActiveViewEntry(undefined);
      if (view.resultById.get(id)?.check) {
        setSelected(undefined);
        setSelectedRun((current) => (current === id ? undefined : id));
        return;
      }
      setSelectedRun(undefined);
      setSelected((current) => (current === id ? undefined : id));
    },
    [byId, view.resultById],
  );

  /** Show an entry in Explore, scrolled to and focused. */
  const showInExplore = useCallback(
    (id: string) => {
      if (!byId.has(id)) return;
      setActiveViewEntry(undefined);
      setSelectedRun(undefined);
      setSelected(id);
      if (!filteredEntries.some((item) => item.id === id)) setFilters(EMPTY_SCIENCE_FILTERS);
      setRevealed({ id, at: Date.now() });
      setMode('explore');
    },
    [byId, filteredEntries, setMode],
  );

  const showOnMap = useCallback(
    (id: string) => {
      const target = view.resultById.get(id)?.experiment ?? id;
      setMode('map');
      setMapReveal({ id: target, at: Date.now() });
    },
    [setMode, view.resultById],
  );

  useEffect(() => {
    if (!revealed || mode !== 'explore') return;
    const frame = window.requestAnimationFrame(() => {
      const row = hostRef.current?.querySelector('[data-slot="science-inline-detail"]')?.parentElement;
      row?.scrollIntoView?.({ block: 'nearest' });
      row?.querySelector<HTMLElement>('[data-entry-row]')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [revealed, mode]);

  const openView = (opened: ScienceView) => {
    const runtime = activeA2uiOpenViewRuntime();
    if (
      runtime &&
      opened.kind === 'dashboard' &&
      opened.artifact_id &&
      DASHBOARD_ARTIFACT.test(opened.artifact_id)
    ) {
      runtime.openView(`artifact://${opened.artifact_id}`);
    } else if (views) {
      setActiveViewEntry(opened.entry);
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
    study.views.some((candidate) => candidate.entry === requestedView)
  ) {
    setAnswered(request);
    setShowReport(false);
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

  // Honor `science-entry:` focus requests from report or transcript links.
  const requestedEntryId = useScienceEntryFocus((state) => state.entryId);
  const requestedStudyId = useScienceEntryFocus((state) => state.studyId);
  const entryRequest = useScienceEntryFocus((state) => state.nonce);
  const [answeredEntry, setAnsweredEntry] = useState<number>();
  if (
    requestedEntryId &&
    entryRequest !== answeredEntry &&
    (!requestedStudyId || requestedStudyId === study.study) &&
    byId.has(requestedEntryId)
  ) {
    setAnsweredEntry(entryRequest);
    setShowReport(false);
    setActiveViewEntry(undefined);
    const targetEntry = byId.get(requestedEntryId);
    if (targetEntry?.type === 'check') {
      setSelected(undefined);
      setSelectedRun(undefined);
      setTrace({ kind: 'check', check: requestedEntryId });
      if (mode === 'explore') setMode('findings');
    } else if (view.resultById.get(requestedEntryId)?.check) {
      setTrace(undefined);
      setSelected(undefined);
      setSelectedRun(requestedEntryId);
      const nextMode = mode === 'explore' ? 'map' : mode;
      if (nextMode !== mode) setMode(nextMode);
      if (nextMode === 'map') {
        const target = view.resultById.get(requestedEntryId)?.experiment ?? requestedEntryId;
        setMapReveal({ id: target, at: entryRequest });
      }
    } else {
      setTrace(undefined);
      setSelectedRun(undefined);
      setSelected(requestedEntryId);
      const nextMode = mode === 'explore' || mode === 'checks' ? 'map' : mode;
      if (nextMode !== mode) setMode(nextMode);
      if (nextMode === 'map') {
        const target = view.resultById.get(requestedEntryId)?.experiment ?? requestedEntryId;
        setMapReveal({ id: target, at: entryRequest });
      }
    }
  }
  useEffect(() => {
    if (answeredEntry !== undefined) useScienceEntryFocus.getState().clear();
  }, [answeredEntry]);

  const callLinks: ScienceCallLinks = useMemo(
    () => ({ onViewCall, fileHref, titles, nameOf: view.nameOf }),
    [onViewCall, fileHref, titles, view.nameOf],
  );

  const openedView = activeViewEntry
    ? study.views.find((candidate) => candidate.entry === activeViewEntry)
    : undefined;

  const progress: ReportProgress | undefined = onWriteReport ? {
    report: study.report,
    path: study.report?.path ?? `studies/${study.study}/report.md`,
    active: Boolean(writingReport),
    startedAt: reportStartedAt,
    error: reportError,
    ideas: view.ideas.size,
    runs: view.runs.length,
    onOpen: onOpenReport,
    onShowStatus: () => setShowReport(true),
    onWrite: () => {
      setShowReport(true);
      onWriteReport();
    },
  } : undefined;
  const crumbs: FrameCrumb[] = openedView || showReport
    ? [
        { label: t`Science log`, onSelect: () => {
          setActiveViewEntry(undefined);
          setShowReport(false);
        } },
        { label: showReport ? t`Report` : openedView?.title || t`Untitled view` },
      ]
    : [{ label: t`Science log` }];

  const take = scienceLogTake({
    study,
    nameOf: view.nameOf,
    shown: filteredEntries,
    entry,
    ...(mode !== 'explore' && selected ? { onShowInLog: () => showInExplore(selected) } : {}),
    onViewInTranscript,
    onOpenTask,
    onOpenFolder,
    folderAvailable,
  });

  const filtersActive = hasActiveFilters(filters);
  const isNarrow = paneWidth < 640;
  const ideas = view.ideas.size;
  const runs = view.runs.length;
  const traceOpen = Boolean(trace) && mode !== 'explore';
  const traceMax = Math.max(TRACE_MIN, Math.min(TRACE_MAX, paneWidth - 240));

  return (
    <Tabs
      className="flex h-full min-h-0 min-w-0 flex-col gap-0"
      onValueChange={(value) => {
        setActiveViewEntry(undefined);
        const next = MODES.find((candidate) => candidate === value);
        if (next) setMode(next);
      }}
      ref={hostRef}
      value={mode}
    >
      <FrameBar
        actions={
          <FrameTalkTake
            addToMessage={{
              reason: t`Science log entries cannot be added to a message yet`,
              onSelect: () => undefined,
            }}
            comments={
              <FrameCommentsUnavailable reason={t`Comments are not available for the science log`} />
            }
            copy={take.copy}
            open={take.open}
          />
        }
        label={t`Science log`}
        what={
          <span className="tabular-nums">
            {plural(ideas, { one: '# idea', other: '# ideas' })}
            {', '}
            {plural(runs, { one: '# run', other: '# runs' })}
          </span>
        }
        where={<FrameCrumbs parts={crumbs} />}
      />

      {!openedView && !showReport ? (
        <StudyHeader
          collapsed={headerCollapsed}
          facts={view.header}
          mode={mode}
          name={name}
          onModeChange={(next) => {
            setActiveViewEntry(undefined);
            setMode(next);
          }}
          onOpenView={openView}
          onToggleCollapsed={toggleHeaderCollapsed}
          onVerticalSpaceChange={setVerticalSpace}
          progress={progress}
          verticalSpace={verticalSpace}
          views={study.views}
        />
      ) : null}

      {!openedView && !showReport && mode === 'explore' ? (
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

      {showReport && progress ? (
        <ReportPreview progress={progress} />
      ) : openedView ? (
        <div className="clio-scrollbar min-h-0 min-w-0 flex-1 overflow-auto p-4">{views}</div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 min-w-0 flex-1">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <TabsContent className="flex min-h-0 min-w-0 flex-1 flex-col" value="map">
                {study.entries.length ? (
                  <ScienceMap
                    onSelectEntry={selectEntry}
                    onSelectStop={() => setMode('findings')}
                    reveal={mapReveal}
                    selected={selected ?? view.resultById.get(selectedRun ?? '')?.experiment}
                    verticalSpace={verticalSpace}
                    view={view}
                  />
                ) : (
                  <StateView kind="empty" title={t`This study has written no entries yet`} />
                )}
              </TabsContent>

              <TabsContent className="min-h-0 min-w-0 flex-1" value="findings">
                {study.entries.length ? (
                  <ScienceFindings
                    answering={answering}
                    onAnswer={onAnswerQuestion}
                    onOpenStudy={onOpenStudy}
                    onSeeRuns={(checkId) => {
                      setMode('checks');
                      setTrace({ kind: 'check', check: checkId });
                    }}
                    onSelectEntry={selectEntry}
                    onTrace={setTrace}
                    study={study}
                    titles={titles}
                    trace={trace}
                    verticalSpace={verticalSpace}
                    view={view}
                  />
                ) : (
                  <StateView kind="empty" title={t`This study has written no entries yet`} />
                )}
              </TabsContent>

              <TabsContent className="min-h-0 min-w-0 flex-1" value="checks">
                <ScienceChecksGrid
                  onSelectCheck={(checkId) => setTrace({ kind: 'check', check: checkId })}
                  onSelectRun={(runId) => {
                    setSelected(undefined);
                    setSelectedRun(runId);
                  }}
                  selectedRun={selectedRun}
                  stops={study.stops}
                  verticalSpace={verticalSpace}
                  view={view}
                />
              </TabsContent>

              <TabsContent className="clio-scrollbar min-h-0 min-w-0 flex-1 overflow-auto" value="explore">
                <ScienceExploreView
                  backlinksMap={cited}
                  filteredEntries={filteredEntries}
                  groupBy={groupBy}
                  index={index}
                  links={callLinks}
                  onGroupByChange={setGroupBy}
                  onFollowEntry={showInExplore}
                  onSelectEntry={(id) =>
                    setSelected((current) => (current === id ? undefined : id || undefined))
                  }
                  onShowOnMap={showOnMap}
                  onViewInTranscript={onViewInTranscript}
                  selectedEntryId={selected ?? ''}
                  study={study}
                  titles={titles}
                  verticalSpace={verticalSpace}
                />
              </TabsContent>
            </div>
            {traceOpen && trace ? (
              <div
                className={cn(
                  'flex min-h-0 shrink-0',
                  isNarrow && 'absolute inset-0 z-20 bg-background',
                )}
                style={isNarrow ? undefined : { width: Math.min(traceWidth, traceMax) }}
              >
                {isNarrow ? null : (
                  <PaneResizeHandle
                    grows="left"
                    label={t`Resize How we know`}
                    max={traceMax}
                    min={TRACE_MIN}
                    onReset={() => setTraceWidth(TRACE_DEFAULT)}
                    onResize={setTraceWidth}
                    orientation="vertical"
                    size={Math.min(traceWidth, traceMax)}
                    slot="science-trace-resize"
                  />
                )}
                <div className="min-h-0 min-w-0 flex-1">
                  <HowWeKnow
                    links={callLinks}
                    onClose={() => setTrace(undefined)}
                    onSelectEntry={selectEntry}
                    onShowOnMap={showOnMap}
                    start={trace}
                    view={view}
                  />
                </div>
              </div>
            ) : null}
          </div>
          {mode !== 'explore' && run ? (
            <RunDrawer
              onClose={() => setSelectedRun(undefined)}
              onHowWeKnow={(runId) => setTrace({ kind: 'run', run: runId })}
              onSelectEntry={selectEntry}
              onOpenRun={showInExplore}
              onShowInConversation={
                onViewInTranscript ? () => onViewInTranscript(run.entry) : undefined
              }
              onShowOnMap={showOnMap}
              run={run}
              titles={titles}
              view={view}
            />
          ) : mode !== 'explore' && entry ? (
            <ScienceEntryDetailPanel
              backlinks={cited.get(entry.id) ?? []}
              branches={study.branches}
              byId={byId}
              entry={entry}
              links={callLinks}
              onClose={() => setSelected(undefined)}
              onSelectEntry={selectEntry}
              onShowInLog={() => showInExplore(entry.id)}
              onViewInTranscript={onViewInTranscript}
              titles={titles}
            />
          ) : null}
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
