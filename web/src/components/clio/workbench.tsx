import type {
  Artifact as ArtifactEntity,
  BrowserPage,
  SessionDiff,
  SubagentRun,
  WorkspaceFileEntry,
  WorkspaceResource,
} from '@clio/core/v3';
import { Maximize2Icon, Minimize2Icon, PanelRightIcon } from 'lucide-react';
import {
  forwardRef,
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Root as DismissableLayer } from '@radix-ui/react-dismissable-layer';
import { Tabs, TabsContent } from '@clio/view-kit/react/tabs';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { useIsMobile } from '@clio/view-kit/react/use-mobile';
import { cn } from '@clio/view-kit/react/cn';
import { IconButton } from '@clio/view-kit/react/icon-button';
import type { FrameBack } from '@clio/view-kit/react/frame-back';
import type { SubagentOpenTarget } from './subagent-card';
import {
  useWorkspaceCanvasControl,
  useWorkspaceCanvasVisibility,
} from './workspace-canvas-visibility-context';
import { WorkbenchTabContent } from './workbench-tab-content';
import { WorkbenchTabFrame } from './workbench-tab-frame';
import { PendingStripDispatcher, WorkbenchRequestDispatcher } from './workbench-dispatchers';
import { useMaximizedSectionBounds, useWorkbenchMaximize } from './use-workbench-maximize';
import { setCoveringCanvasPlace } from './covering-canvas-place';
import { useWorkbenchStrip } from './use-workbench-strip';
import {
  browserOpeningTabId,
  tabForOpenRequest,
  variantTryTab,
  type CanvasResourceKind,
  type ClioWorkbenchOpenRequest,
  type TabOpenRequest,
} from './workbench-open-request';
import {
  changeCountMap,
  changedPathSet,
  fileName,
  holdsItsView,
  loadResourceViewers,
  subagentTab,
  type DraftTabsAgent,
  type WorkbenchTab,
} from './workbench-shared';
import {
  htmlBrowserTarget,
  OPEN_FILE_IN_BROWSER_EVENT,
  type OpenFileInBrowserDetail,
} from '@/lib/html-in-browser';
import { WorkbenchEnlarge } from './plugin-view/requests/enlarge';
import { unsavedIn, useUnsavedTabs } from './plugin-view/unsaved';
import { useUnsavedQuestion } from './plugin-view/unsaved-question';
import { useWorkbenchListOverlay } from './use-workbench-list-overlay';
import { useWithdrawFailedPageTab } from './use-withdraw-failed-page-tab';
import { useWorkbenchRequest, type WorkbenchRequestSource } from '@/lib/workbench-request-store';
import { useWorkbenchTabVisibility } from './use-workbench-tab-visibility';
import { workbenchTabPath } from './workbench-tab-icons';
import { listTab, newBrowserPageTab, WORKBENCH_LIST_TITLES } from './workbench-tab-storage';
import { browserPageLabel } from './use-browser-pages';
import { useBrowserPageTabs } from './use-browser-page-tabs';
import { useOpenForPerson } from './use-open-for-person';
import { useWorkbenchTabState } from './use-workbench-tab-state';
import { focusListRow, focusOpenedFrame, refocusActiveCanvasTab } from './workbench-focus';
import { WorkbenchTabRow } from './workbench-tab-row';
import {
  WorkbenchStrip,
  type WorkbenchListView,
  type WorkbenchTabListView,
} from './workbench-strip';
import {
  WorkbenchListColumn,
  type WorkbenchActivityView,
  type WorkbenchListColumnProps,
} from './workbench-list-column';
import type { RunsSelection } from './runs-explorer';
import { useWorkbenchTabListSlot } from './use-workbench-tab-list-slot';
import { WorkbenchTabListProvider } from './workbench-tab-list';
import { useMcpAppTabSync } from './mcp-app-tab-sync';
import { usePublishWorkbenchAppTabs } from './phone-app-dock';
import { terminalForCommand, typeInTerminal } from '@/tauri/terminal-commands';
import { t } from '@lingui/core/macro';

const AgentWindow = lazy(() =>
  import('./agent-window').then((module) => ({ default: module.AgentWindow })),
);

export interface ClioWorkbenchProps {
  workspaceId: string;
  sessionId: string;
  files: readonly WorkspaceFileEntry[];
  filesPending?: boolean;
  filesFetching?: boolean;
  filesError?: string;
  filesTruncated?: boolean;
  filesNextOffset?: number | null;
  onRefreshFiles?: () => void;
  onFilesViewActiveChange?: (active: boolean) => void;
  artifacts: readonly ArtifactEntity[];
  artifactsPending?: boolean;
  artifactsError?: string;
  artifactsTruncated?: 'page_cap_reached' | 'cursor_cycle_detected';
  resources?: readonly WorkspaceResource[];
  resourcesPending?: boolean;
  resourcesError?: string;
  diffs: readonly SessionDiff[];
  diffActionError?: string;
  diffActionPending?: boolean;
  sessionView: ReactNode;
  /** The Agent window before the conversation exists (a new conversation's draft agent). */
  agentView?: ReactNode;
  /** The agent chosen for a new conversation, whose plugins' tabs the strip shows. */
  draftAgent?: DraftTabsAgent;
  onOpenTerminal?: () => void;
  /** Optional Desktop-only explanation shown in the Terminal list when launching is blocked. */
  terminalUnavailableDetail?: string;
  /** A new conversation's Browser address: starts the conversation with the page open in it. */
  onOpenDraftBrowserPage?: (url: string) => Promise<void>;
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
  onUndoDiff: (sessionId: string, workspaceId: string, changeId: string) => Promise<unknown>;
  subagents?: readonly SubagentRun[];
  /** Finished child agents are not loaded yet (they sit behind Show completed work). */
  finishedWorkHidden?: boolean;
  requestedOpen?: { key: string; request: ClioWorkbenchOpenRequest; byAgent?: boolean };
  /** Open requests from the page, read here so the page need not re-render. */
  requests?: WorkbenchRequestSource;
  /** Enable the Code worktree Changes tab and strip item. */
  codeChangesEnabled?: boolean;
  /** Badge count of changed files shown on the Changes strip icon. */
  codeChangesCount?: number;
}

export type { ClioWorkbenchOpenRequest } from './workbench-open-request';

export interface ClioWorkbenchHandle {
  open: (request: ClioWorkbenchOpenRequest) => void;
}

// A pick in a list tab shows the item in that tab; these kinds draw a frame bar,
// whose Back returns to the list. Anything else opens a tab of its own.
const REPLACING_KINDS = new Set<WorkbenchTab['kind']>([
  'activity',
  'artifact',
  'diff',
  'resource',
  'subagent',
  'workspace-file',
]);

function parentDirectory(path: string): string {
  const index = path.lastIndexOf('/');
  return index > 0 ? path.slice(0, index) : '';
}

export const ClioWorkbench = forwardRef<ClioWorkbenchHandle, ClioWorkbenchProps>(
  function ClioWorkbench(
    {
      workspaceId,
      sessionId,
      files,
      filesPending,
      filesFetching,
      filesError,
      filesTruncated,
      filesNextOffset,
      onRefreshFiles,
      onFilesViewActiveChange,
      artifacts,
      artifactsPending,
      artifactsError,
      artifactsTruncated,
      resources = [],
      resourcesPending,
      resourcesError,
      diffs,
      diffActionError,
      diffActionPending,
      sessionView,
      agentView,
      draftAgent,
      onOpenTerminal,
      terminalUnavailableDetail,
      onOpenDraftBrowserPage,
      onOpenSubagent,
      onUndoDiff,
      subagents = [],
      finishedWorkHidden = false,
      requestedOpen,
      requests,
      codeChangesEnabled,
      codeChangesCount,
    },
    ref,
  ) {
    const {
      setTabs,
      orderedTabs,
      activeTabId,
      activeTab,
      setActiveTabId,
      pinned,
      setPinnedIds,
      openTab,
      openInstance,
      openSubagentTab,
      replaceTab,
      selectFilesPath,
      selectWorkspaceFilePath,
      closeTabs,
      moveTab,
      stepTab,
    } = useWorkbenchTabState(workspaceId, sessionId);
    useBrowserPageTabs({ sessionId, workspaceId, activeTabId, setTabs, setActiveTabId });
    // Read by open requests, so their callback keeps its identity as tabs change.
    const latestTabs = useRef({ active: activeTab, tabs: orderedTabs });
    useLayoutEffect(() => {
      latestTabs.current = { active: activeTab, tabs: orderedTabs };
    }, [activeTab, orderedTabs]);
    const [listDirectory, setListDirectory] = useState<string>();
    const [replyArtifactFilter, setReplyArtifactFilter] = useState<{
      sessionId: string;
      ids: readonly string[];
    } | null>(null);
    const replyArtifactIds =
      replyArtifactFilter && replyArtifactFilter.sessionId === sessionId
        ? replyArtifactFilter.ids
        : null;
    const {
      maximized,
      setMaximized,
      toggleMaximized,
      restore,
      maximizeButtonRef,
      scope: maximizeScope,
    } = useWorkbenchMaximize(sessionId);
    // Tab bodies wait until the latest open request is delivered: revealing
    // the canvas must not mount the previous tab only to replace it.
    const subscribedRequest = useWorkbenchRequest(requests);
    const pendingRequest = requestedOpen ?? subscribedRequest;
    const [deliveredKey, setDeliveredKey] = useState<string>();
    const asideRef = useRef<HTMLElement>(null);
    const sectionBounds = useMaximizedSectionBounds(
      asideRef,
      maximized && maximizeScope === 'section',
    );
    const narrow = useWorkbenchListOverlay(asideRef, maximized);
    const activeTabRef = useRef<HTMLDivElement>(null);
    const tabStripRef = useRef<HTMLDivElement>(null);

    const canvasVisible = useWorkspaceCanvasVisibility();
    const canvasControl = useWorkspaceCanvasControl();
    const { inUse, openForPerson, panelInput, wasOpen } = useOpenForPerson({
      request: pendingRequest?.key,
      aside: asideRef,
      visible: canvasVisible,
      latest: latestTabs,
      setTabs,
      setActiveTabId,
    });
    // What the agent opens while the panel is open leaves the tab in it mounted, with what the
    // person typed in it.
    const requestsSettled =
      deliveredKey !== undefined &&
      (!pendingRequest ||
        pendingRequest.key === deliveredKey ||
        Boolean(pendingRequest.byAgent && wasOpen));
    // Below the phone breakpoint the canvas is always the full-width sheet.
    const phoneSheet = useIsMobile();
    const [agentOpen, setAgentOpen] = useState(false);
    // Its code loads on the first open; it then stays, so closing can animate.
    const [agentMounted, setAgentMounted] = useState(false);
    if (agentOpen && !agentMounted) setAgentMounted(true);
    const [activityView, setActivityView] = useState<WorkbenchActivityView>('timeline');
    const [runsSelected, setRunsSelected] = useState<RunsSelection>();
    const [automationSelectedId, setAutomationSelectedId] = useState<string>();
    const [runsSessionId, setRunsSessionId] = useState(sessionId);
    if (runsSessionId !== sessionId) {
      setRunsSessionId(sessionId);
      setRunsSelected(undefined);
    }

    // A shown canvas never has an empty pane: with nothing open it shows Files.
    const canvasEmpty = orderedTabs.length === 0;
    useLayoutEffect(() => {
      if (canvasEmpty && canvasVisible) openTab(listTab('files'));
    }, [canvasEmpty, canvasVisible, openTab]);
    const tabList = useWorkbenchTabListSlot({ narrow, activeTabId });
    const changedPaths = useMemo(() => changedPathSet(diffs), [diffs]);
    const changeCounts = useMemo(() => changeCountMap(diffs), [diffs]);

    // `TabsContent` unmounts inactive panels (Radix Presence, no forceMount),
    // so "the Files tab or a foreign workspace's Files tab is active" is
    // exactly "a file tree is mounted" -- the signal use-workspace-data.ts
    // gates its poll on (refetchInterval).
    const filesViewActive =
      canvasVisible &&
      (activeTab?.kind === 'files' || (activeTab?.kind === 'list' && activeTab.view === 'files'));
    useEffect(() => {
      // The owner re-renders the page (and its transcript) on this change; a
      // pick that replaces the Files tab must not pay for that in the click.
      startTransition(() => onFilesViewActiveChange?.(filesViewActive));
      return () => startTransition(() => onFilesViewActiveChange?.(false));
    }, [filesViewActive, onFilesViewActiveChange]);

    useWorkbenchTabVisibility(tabStripRef, activeTabRef, activeTabId, orderedTabs, maximized);

    // The tab shown before the current one: a strip icon clicked again returns there.
    const [tabHistory, setTabHistory] = useState({ active: activeTabId, previous: '' });
    if (tabHistory.active !== activeTabId)
      setTabHistory({ active: activeTabId, previous: tabHistory.active });
    const previousTab = orderedTabs.find(
      (tab) => tab.id === tabHistory.previous && tab.id !== activeTabId,
    );

    /** Every strip list opens (or focuses) its tab. */
    const showList = useCallback(
      (view: WorkbenchListView) => {
        if (view === 'artifacts') void loadResourceViewers();
        openTab(listTab(view));
      },
      [openTab],
    );

    /** Closing the last tab closes the canvas rather than leaving it empty. */
    const closeTabsOrCanvas = (ids: readonly string[]) => {
      if (!ids.length) return;
      const closing = new Set(ids);
      closeTabs(ids);
      if (!orderedTabs.every((tab) => closing.has(tab.id))) return;
      setMaximized(false);
      canvasControl?.hide?.();
    };
    const closeTabOrCanvas = (tabId: string) => closeTabsOrCanvas([tabId]);
    // What the person closes is asked about when it holds edits they did not save.
    const { leave, question: unsavedQuestion } = useUnsavedQuestion();
    const leaveTabs = (ids: readonly string[]) =>
      leave(unsavedIn(ids), () => closeTabsOrCanvas(ids), 'closing');
    const leaveTab = (tabId: string) => leaveTabs([tabId]);
    const unsavedTabs = useUnsavedTabs();
    /** It stays mounted behind another tab. */
    const staysMounted = (tab: WorkbenchTab) => holdsItsView(tab) || unsavedTabs.has(tab.id);
    useWithdrawFailedPageTab({
      tabs: latestTabs,
      closeTab: closeTabOrCanvas,
      canvasVisible,
      hideCanvas: canvasControl?.hide,
    });
    useMcpAppTabSync(orderedTabs, closeTabsOrCanvas, canvasControl?.hide);
    usePublishWorkbenchAppTabs(orderedTabs, activeTab);

    const openCanvasResource = useCallback(
      (kind: CanvasResourceKind) => {
        switch (kind) {
          case 'files':
            showList('files');
            return;
          case 'resources':
            showList('sources');
            return;
          case 'artifacts':
            showList('artifacts');
            return;
          case 'session':
            setActivityView('timeline');
            showList('activity');
            return;
          // Todos, plans, goals and schedules are rows of the Events list, not the timeline.
          case 'work':
            setActivityView('events');
            showList('activity');
            return;
          case 'agent':
            setAgentOpen(true);
            return;
        }
      },
      [showList],
    );
    const showFolder = useCallback(
      (directory: string) => {
        setListDirectory(directory === '.' ? '' : directory);
        showList('files');
      },
      [showList],
    );

    /** HTML files open in the shared browser. */
    const openInBrowser = useCallback(
      (request: ClioWorkbenchOpenRequest, targetWorkspaceId: string, byAgent?: boolean) => {
        const html = htmlBrowserTarget(request);
        if (!html || targetWorkspaceId !== workspaceId) return false;
        window.dispatchEvent(
          new CustomEvent<OpenFileInBrowserDetail>(OPEN_FILE_IN_BROWSER_EVENT, {
            detail: {
              target: html,
              sessionId,
              label: 'path' in html ? fileName(html.path) : t`HTML file`,
              byAgent,
            },
          }),
        );
        return true;
      },
      [sessionId, workspaceId],
    );

    const openRequest = useCallback(
      (
        request: ClioWorkbenchOpenRequest,
        byAgent?: boolean,
        targetWorkspaceId: string = workspaceId,
      ) => {
        const show = byAgent ? openForPerson : openTab;
        switch (request.kind) {
          case 'subagent':
            openSubagentTab(request.subagent);
            return;
          case 'resources':
            if (request.section === 'artifacts') {
              setReplyArtifactFilter(
                request.artifactIds?.length ? { sessionId, ids: request.artifactIds } : null,
              );
            }
            openCanvasResource(request.section ?? 'files');
            return;
          case 'session':
            // A named view picks Activity's Timeline or Context; without one, it stays as it was.
            if (request.view)
              setActivityView(
                request.view === 'context' || request.view === 'relationships'
                  ? request.view
                  : 'timeline',
              );
            showList('activity');
            return;
          case 'runs':
            // Without a run, Runs shows what it showed last (its list or a record).
            if (request.run) setRunsSelected({ handle: request.run, sessionId: request.sessionId });
            showList('runs');
            return;
          case 'automations':
            if (request.scheduleId) setAutomationSelectedId(request.scheduleId);
            showList('automations');
            return;
          case 'workspace-folder':
            // The one Files list shows it, unless the person is using the panel.
            if (
              (request.workspaceId ?? targetWorkspaceId) === workspaceId &&
              !(byAgent && inUse())
            ) {
              showFolder(request.path);
              return;
            }
            show(tabForOpenRequest(request, sessionId, workspaceId, targetWorkspaceId));
            return;
          case 'variant-try':
            // Every try gets its tab, in try order; the asked-for one is then shown.
            for (const item of request.tries)
              openTab(variantTryTab(request, item.tryIndex, sessionId, workspaceId));
            openTab(variantTryTab(request, request.tryIndex, sessionId, workspaceId));
            return;
          // A terminal request is a person opening one more terminal, or running a command
          // from the conversation, which goes to the terminal they used last.
          case 'terminal': {
            const open = latestTabs.current.tabs.filter(
              (tab) => tab.kind === 'terminal' && tab.sessionId === sessionId,
            );
            const inUseId = request.command && terminalForCommand(sessionId, request.command, open);
            if (inUseId) setActiveTabId(inUseId);
            const tabId =
              inUseId ||
              openInstance(tabForOpenRequest(request, sessionId, workspaceId, targetWorkspaceId));
            if (request.command) typeInTerminal(tabId, request.command);
            return;
          }
          // A new conversation's first page arrives after it starts: the New page
          // tab its address was typed in becomes the page, as pickTab does in a conversation.
          // A page that was opening takes the place of the tab that said so.
          case 'browser': {
            const tab = tabForOpenRequest(request, sessionId, workspaceId, targetWorkspaceId);
            const current = latestTabs.current;
            const blank = request.fromNewPage
              ? current.active?.kind === 'list' && current.active.newPage
                ? current.active
                : current.tabs.findLast((open) => open.kind === 'list' && open.newPage)
              : current.tabs.find(
                  (open) => open.id === browserOpeningTabId(request.sessionId ?? sessionId),
                );
            if (byAgent) openForPerson(tab, blank?.id);
            else if (blank) replaceTab(blank.id, tab);
            else openTab(tab);
            return;
          }
          default: {
            if (openInBrowser(request, targetWorkspaceId, byAgent)) return;
            show(tabForOpenRequest(request, sessionId, workspaceId, targetWorkspaceId));
          }
        }
      },
      [
        inUse,
        openCanvasResource,
        openForPerson,
        openInBrowser,
        openInstance,
        openSubagentTab,
        openTab,
        replaceTab,
        sessionId,
        setActiveTabId,
        showFolder,
        showList,
        workspaceId,
      ],
    );

    const openByPerson = useCallback(
      (request: ClioWorkbenchOpenRequest) => openRequest(request),
      [openRequest],
    );
    useImperativeHandle(ref, () => ({ open: openByPerson }), [openByPerson]);

    // The enlarge control, for a plugin's page that asks for it.
    const enlarge = useMemo(
      () => ({
        enlarged: maximized,
        set: (enlarged: boolean) => {
          if (enlarged === maximized) return;
          if (enlarged) toggleMaximized(maximizeButtonRef.current);
          else restore();
        },
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the hook's functions act on state alone
      [maximized],
    );
    const { stripItems, selectStripItem, takePendingStripPosition, pendingStripPosition } =
      useWorkbenchStrip({
        activeTabId,
        agentOpen,
        closeTabOrCanvas: leaveTab,
        codeChangesCount,
        codeChangesEnabled,
        draftAgent,
        onOpenAgent: () => setAgentOpen(true),
        onOpenTerminal,
        openInstance,
        openTab,
        previousTab,
        sessionId,
        setActiveTabId,
        setTabs,
        subagents,
        workspaceId,
      });
    const stepTabByKey = (delta: -1 | 1) => {
      stepTab(delta);
      refocusActiveCanvasTab(asideRef.current);
    };
    useShortcut('previous-tab', () => stepTabByKey(-1), { region: asideRef });
    useShortcut('next-tab', () => stepTabByKey(1), { region: asideRef });
    useShortcut('maximize', () => toggleMaximized(maximizeButtonRef.current), {
      region: asideRef,
    });

    // A pick in a list tab shows the item in the tab (Back returns to the list);
    // with Shift, or from a pinned list, it opens a tab of its own.
    const pickShiftRef = useRef(false);
    const pickTab = (tab: WorkbenchTab) => {
      const shift = pickShiftRef.current;
      pickShiftRef.current = false;
      const host = activeTab?.kind === 'list' ? activeTab : undefined;
      focusOpenedFrame(asideRef.current);
      // A new page becomes the page it opens (or the open page picked from its list).
      if (host?.newPage && tab.kind === 'browser' && !shift) {
        replaceTab(host.id, tab);
        return;
      }
      if (!host || shift || pinned.has(host.id) || !REPLACING_KINDS.has(tab.kind)) {
        openTab(tab);
        return;
      }
      if (orderedTabs.some((open) => open.id === tab.id)) {
        setActiveTabId(tab.id);
        return;
      }
      replaceTab(host.id, { ...tab, backTo: host.view });
    };
    const pickRequest = (request: TabOpenRequest) => {
      if (openInBrowser(request, workspaceId)) return;
      pickTab(tabForOpenRequest(request, sessionId, workspaceId, workspaceId));
    };
    const backFor = (tab: WorkbenchTab): FrameBack | undefined => {
      const backTo = tab.backTo;
      if (!backTo) return undefined;
      return {
        label: WORKBENCH_LIST_TITLES[backTo],
        onBack: () => {
          replaceTab(tab.id, listTab(backTo));
          focusListRow(
            asideRef.current,
            'path' in tab && tab.path ? tab.path.split(/[\\/]/u).at(-1) : tab.label,
          );
        },
      };
    };

    const listProps: Omit<WorkbenchListColumnProps, 'view'> = {
      activeTabId,
      activityView,
      artifacts,
      artifactsError,
      artifactsPending,
      artifactsTruncated,
      replyArtifactIds,
      onClearReplyArtifactFilter: () => setReplyArtifactFilter(null),
      changeCounts,
      changedPaths,
      directory: listDirectory,
      files,
      filesError,
      filesFetching,
      filesNextOffset,
      filesPending,
      filesTruncated,
      finishedWorkHidden,
      onActivityViewChange: setActivityView,
      onClearDirectory: () => setListDirectory(''),
      onOpenTab: pickTab,
      onOpenArtifact: (artifact) => pickRequest({ kind: 'artifact', artifact }),
      onOpenBrowserPage: (page: BrowserPage) =>
        pickRequest({
          kind: 'browser',
          pageId: page.id,
          sessionId: page.session_id,
          label: browserPageLabel(page),
        }),
      // A picked file always gets its tab, even HTML: its viewer opens the
      // shared browser on show and keeps the source if that fails.
      onOpenFile: (path) =>
        pickTab(
          tabForOpenRequest({ kind: 'workspace-file', path }, sessionId, workspaceId, workspaceId),
        ),
      onOpenResource: (resource) =>
        pickRequest({ kind: 'resource', resource, relatedResources: resources }),
      onOpenSubagent: (subagent) => pickTab(subagentTab(subagent, workspaceId)),
      onOpenDraftBrowserPage,
      onNewBrowserPage: () => openInstance(newBrowserPageTab),
      onOpenTerminal,
      terminalUnavailableDetail,
      onRefreshFiles,
      onSelectTab: setActiveTabId,
      onRunsSelectedChange: setRunsSelected,
      runsSelected,
      onAutomationSelectedIdChange: setAutomationSelectedId,
      automationSelectedId,
      resources,
      resourcesError,
      resourcesPending,
      sessionId,
      sessionView,
      subagents,
      tabs: orderedTabs,
      workspaceId,
    };
    // A list in a tab marks the tab it was reached from, the one a row last opened.
    const renderList = (view: WorkbenchTabListView, newPage?: boolean) => {
      const sessionScopedList =
        view === 'artifacts' || view === 'activity' || view === 'runs' || view === 'browser';
      return (
        // Shift on the pick (click, Enter or Space) opens the item in a tab of its own.
        <div
          className="contents"
          onClickCapture={(event) => {
            pickShiftRef.current = event.shiftKey;
          }}
          onKeyDownCapture={(event) => {
            if (event.key === 'Enter' || event.key === ' ') pickShiftRef.current = event.shiftKey;
          }}
          role="presentation"
        >
          <WorkbenchListColumn
            {...listProps}
            activeTabId={previousTab?.id ?? ''}
            key={sessionScopedList ? `${view}:${sessionId}` : view}
            newPage={newPage}
            view={view}
          />
        </div>
      );
    };

    const canvas = (
      <aside
        aria-label={t`Workspace canvas`}
        data-keyboard-region=""
        data-workbench-pocket=""
        data-maximized={maximized || undefined}
        ref={asideRef}
        {...panelInput}
        className={cn(
          'relative z-10 flex h-full min-w-0 flex-row bg-background',
          maximized &&
            (maximizeScope === 'section'
              ? 'fixed z-40 bg-background'
              : 'fixed inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0 z-40 bg-background shadow-2xl'),
        )}
        style={sectionBounds}
      >
        {unsavedQuestion}
        <WorkbenchTabListProvider slot={tabList.slot}>
          <TooltipProvider>
            <Tabs
              className="min-h-0 min-w-0 flex-1 gap-0"
              onValueChange={setActiveTabId}
              value={activeTabId}
            >
              <WorkbenchTabRow
                workspaceId={workspaceId}
                activeTabId={activeTabId}
                activeTabRef={activeTabRef}
                changedPaths={changedPaths}
                onClose={leaveTab}
                onCloseOthers={(tabId) =>
                  leaveTabs(
                    orderedTabs
                      .filter((tab) => tab.id !== tabId && !pinned.has(tab.id))
                      .map((tab) => tab.id),
                  )
                }
                onCloseToRight={(tabId) =>
                  leaveTabs(
                    orderedTabs
                      .slice(orderedTabs.findIndex((tab) => tab.id === tabId) + 1)
                      .filter((tab) => !pinned.has(tab.id))
                      .map((tab) => tab.id),
                  )
                }
                onMove={moveTab}
                onReorder={setTabs}
                onSelect={setActiveTabId}
                onShowInFiles={(tab) => {
                  const path = workbenchTabPath(tab);
                  if (path === undefined) return;
                  openRequest({
                    kind: 'workspace-folder',
                    path: parentDirectory(path),
                    workspaceId: 'workspaceId' in tab ? tab.workspaceId : workspaceId,
                  });
                }}
                onTogglePin={(tabId) =>
                  setPinnedIds((current) =>
                    current.includes(tabId)
                      ? current.filter((id) => id !== tabId)
                      : [...current, tabId],
                  )
                }
                pinnedIds={pinned}
                stripRef={tabStripRef}
                tabs={orderedTabs}
                trailing={
                  phoneSheet ? (
                    // A phone sheet already covers the conversation and its canvas toggle:
                    // there is nothing to maximize into, so the row closes it instead.
                    <IconButton
                      className="shrink-0"
                      icon={<PanelRightIcon className="size-3.5" />}
                      label={t`Close workspace canvas`}
                      onClick={() => {
                        setMaximized(false);
                        canvasControl?.hide?.();
                      }}
                      shortcut="right-pocket"
                      shortcutSide="under-icon"
                      tooltipSide="bottom"
                    />
                  ) : (
                    <IconButton
                      className="shrink-0"
                      extraKeys={maximized ? ['Escape'] : undefined}
                      icon={
                        maximized ? (
                          <Minimize2Icon className="size-3.5" />
                        ) : (
                          <Maximize2Icon className="size-3.5" />
                        )
                      }
                      label={maximized ? t`Restore canvas beside conversation` : t`Maximize canvas`}
                      onClick={(event) => toggleMaximized(event.currentTarget)}
                      ref={maximizeButtonRef}
                      shortcut="maximize"
                      // Hugging its icon, clear of the file toolbar's More button under it.
                      shortcutSide="under-icon"
                      tooltipSide="bottom"
                    />
                  )
                }
              />
              {maximized && maximizeScope !== 'sheet' ? (
                // What the conversation under the canvas asks is drawn here (covering-canvas.tsx).
                <div
                  className="max-h-1/2 shrink-0 overflow-auto px-3 empty:hidden [&:not(:empty)]:border-b [&:not(:empty)]:border-border [&:not(:empty)]:py-3"
                  data-slot="canvas-questions"
                  ref={setCoveringCanvasPlace}
                />
              ) : null}
              {orderedTabs.map((tab) => (
                // `isolate`: a tab's own stacking (charts, sticky headers) stays under the list sheet.
                // Every tab holds its own controls, so the panel itself is not a stop.
                <TabsContent
                  className="isolate m-0 min-h-0 overflow-hidden data-[state=inactive]:hidden"
                  // An App's or a plugin page's tab stays mounted while hidden, and so does one
                  // with edits that are not saved: its view must not reload.
                  forceMount={staysMounted(tab) || undefined}
                  key={tab.id}
                  tabIndex={-1}
                  value={tab.id}
                >
                  {/* Only the active tab: Radix Presence renders an outgoing panel once more
                    before unmounting it, which would mount a tab that is being left. */}
                  {(canvasVisible && requestsSettled && tab.id === activeTab?.id) ||
                  staysMounted(tab) ? (
                    <WorkbenchTabFrame
                      artifacts={artifacts}
                      back={backFor(tab)}
                      onClose={() => closeTabOrCanvas(tab.id)}
                      onOpen={openByPerson}
                      onOpenSubagent={onOpenSubagent}
                      resources={resources}
                      sessionId={sessionId}
                      subagents={subagents}
                      tab={tab}
                      workspaceId={workspaceId}
                    >
                      <WorkbenchEnlarge.Provider value={enlarge}>
                        <WorkbenchTabContent
                          artifacts={artifacts}
                          artifactsError={artifactsError}
                          artifactsPending={artifactsPending}
                          artifactsTruncated={artifactsTruncated}
                          diffActionError={diffActionError}
                          diffActionPending={diffActionPending}
                          diffs={diffs}
                          files={files}
                          filesError={filesError}
                          filesFetching={filesFetching}
                          filesPending={filesPending}
                          filesTruncated={filesTruncated}
                          filesNextOffset={filesNextOffset}
                          maximized={maximized}
                          onOpenSubagent={onOpenSubagent}
                          onOpenTab={openTab}
                          onRefreshFiles={onRefreshFiles}
                          onUndoDiff={onUndoDiff}
                          onReplaceTab={replaceTab}
                          onSelectFilesPath={selectFilesPath}
                          onSelectWorkspaceFilePath={(tabId, path) =>
                            leave(unsavedIn([tabId]), () => selectWorkspaceFilePath(tabId, path))
                          }
                          renderList={renderList}
                          resources={resources}
                          resourcesError={resourcesError}
                          resourcesPending={resourcesPending}
                          sessionId={sessionId}
                          sessionView={sessionView}
                          tab={tab}
                          workspaceId={workspaceId}
                        />
                      </WorkbenchEnlarge.Provider>
                    </WorkbenchTabFrame>
                  ) : null}
                </TabsContent>
              ))}
            </Tabs>
            {tabList.column}
            <WorkbenchStrip items={stripItems} onSelect={selectStripItem} onShowList={showList} />
          </TooltipProvider>
        </WorkbenchTabListProvider>
      </aside>
    );

    return (
      <>
        {/* Request delivery sits beside the canvas, never inside a tab's content. */}
        <WorkbenchRequestDispatcher
          active={pendingRequest}
          onDelivered={setDeliveredKey}
          onOpen={openRequest}
        />
        <PendingStripDispatcher onTake={takePendingStripPosition} position={pendingStripPosition} />
        {/* Maximizing restyles the canvas in place (useWorkbenchMaximize): a move
            into another host would reload every App view in it. Escape restores
            through a layer of its own, so a menu opened above it closes first. */}
        {maximized ? (
          <DismissableLayer
            asChild
            onEscapeKeyDown={(event) => {
              // Closing a child can expose this layer during the same key
              // event. A handled Escape must never dismiss its parent too.
              if (event.defaultPrevented) return;
              event.preventDefault();
              restore();
            }}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <span data-slot="canvas-maximized-layer" hidden />
          </DismissableLayer>
        ) : null}
        {canvas}
        {agentMounted ? (
          <Suspense fallback={null}>
            <AgentWindow
              draft={agentView}
              onOpenChange={setAgentOpen}
              open={agentOpen}
              sessionId={sessionId}
              workspaceId={workspaceId}
            />
          </Suspense>
        ) : null}
      </>
    );
  },
);
