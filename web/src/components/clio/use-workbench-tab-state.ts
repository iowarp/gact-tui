import type { SubagentRun } from '@clio/core/v3';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useDesktopHost } from '@/providers/desktop-host-context';
import { returnMcpAppToConversation } from './mcp-app-live-set';
import { releasePluginTab } from '@/lib/a2ui/plugin-tab-store';
import { forgetRememberedViews, rememberedViewScope } from './remembered-view';
import { useScienceLogTab } from './science-log-tab-state';
import { fileName, subagentTab, type WorkbenchTab } from './workbench-shared';
import { listTab, restoredWorkbenchState, saveWorkbenchState } from './workbench-tab-storage';
import { useReleaseClosedTabData } from './workbench-tab-release';

const CONVERSATION_SCOPED_TAB_KINDS = new Set<WorkbenchTab['kind']>([
  'plugin',
  'mcp-app',
  'activity',
  'changes',
  'diff',
  'plan',
  'flow',
  'run',
  'variant-try',
  'browser',
  'browser-opening',
]);

function isTabVisibleInSession(tab: WorkbenchTab, sessionId: string): boolean {
  if (!CONVERSATION_SCOPED_TAB_KINDS.has(tab.kind)) return true;
  if (!('sessionId' in tab)) return true;
  return tab.sessionId === sessionId;
}

function initialWorkbenchState(workspaceId: string, inPractice: boolean) {
  if (inPractice) {
    const first = listTab('activity');
    return { tabs: [first], activeTabId: first.id, pinnedIds: [] as string[] };
  }
  return restoredWorkbenchState(workspaceId);
}

/**
 * The workbench's open tabs and pins: restored per workspace,
 * saved on every change, and the operations that open, close and order tabs.
 */
export function useWorkbenchTabState(
  workspaceId: string,
  sessionId: string,
  inStudy: boolean | undefined,
) {
  const inPractice = usePracticeLayer();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const desktopHost = useDesktopHost();
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState(workspaceId);
  // Lazy useState initializer (not useRef().current, which reads a ref
  // during render) computes the restored state for the initial workspace.
  const [initialState] = useState(() => initialWorkbenchState(workspaceId, inPractice));
  const [tabs, setTabs] = useState<WorkbenchTab[]>(initialState.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initialState.activeTabId);
  const [pinnedIds, setPinnedIds] = useState<string[]>(initialState.pinnedIds);

  // If the caller switches workspaces without remounting, reload the target
  // workspace's saved tabs before the persistence effect can run, so the
  // previous workspace's tabs never overwrite the new workspace's storage.
  if (loadedWorkspaceId !== workspaceId) {
    const restored = initialWorkbenchState(workspaceId, inPractice);
    setLoadedWorkspaceId(workspaceId);
    setTabs(restored.tabs);
    setActiveTabId(restored.activeTabId);
    setPinnedIds(restored.pinnedIds);
  }

  useEffect(() => {
    if (inPractice || loadedWorkspaceId !== workspaceId) return;
    saveWorkbenchState(workspaceId, { activeTabId, tabs, pinnedIds });
  }, [activeTabId, inPractice, loadedWorkspaceId, pinnedIds, tabs, workspaceId]);
  useReleaseClosedTabData(tabs);
  // A closed tab's viewers open on their first view next time.
  const openIds = useRef<{ scope: string; workspaceId: string; ids: readonly string[] }>({
    scope,
    workspaceId,
    ids: [],
  });
  useEffect(() => {
    const open = new Set(tabs.map((tab) => tab.id));
    if (openIds.current.scope !== scope || openIds.current.workspaceId !== workspaceId) {
      openIds.current = { scope, workspaceId, ids: [...open] };
      return;
    }
    const closed = openIds.current.ids.filter((id) => !open.has(id));
    openIds.current = { scope, workspaceId, ids: [...open] };
    forgetRememberedViews(closed.map((id) => rememberedViewScope(scope, workspaceId, id)));
  }, [scope, tabs, workspaceId]);

  const shown = useScienceLogTab(inStudy, sessionId, tabs, setTabs, activeTabId);
  const pinned = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  // Conversation-scoped tabs (plugins, MCP apps, activity/diff/plan/run/browser
  // views) belong to their own conversation: another conversation's stay saved
  // for when it is shown again, but are never live here.
  const orderedTabs = useMemo(() => {
    const here = shown.tabs.filter((tab) => isTabVisibleInSession(tab, sessionId));
    return [
      ...here.filter((tab) => pinned.has(tab.id)),
      ...here.filter((tab) => !pinned.has(tab.id)),
    ];
  }, [pinned, sessionId, shown.tabs]);
  const shownActiveTabId = orderedTabs.some((tab) => tab.id === shown.activeTabId)
    ? shown.activeTabId
    : (orderedTabs.at(-1)?.id ?? shown.activeTabId);
  const activeTab = orderedTabs.find((tab) => tab.id === shownActiveTabId);

  const openTab = useCallback((tab: WorkbenchTab) => {
    setTabs((current) =>
      current.some((item) => item.id === tab.id)
        ? current.map((item) => (item.id === tab.id ? tab : item))
        : [...current, tab],
    );
    setActiveTabId(tab.id);
  }, []);
  // The latest tabs, for numbering instances opened faster than a render.
  const tabsRef = useRef(tabs);
  useLayoutEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  /** Opens `tab` as a new instance: the first keeps its id and label, later ones are numbered. */
  const openInstance = useCallback(
    (tab: WorkbenchTab) => {
      const taken = new Set(tabsRef.current.map((item) => item.id));
      let number = 1;
      let id = tab.id;
      while (taken.has(id)) {
        number += 1;
        id = `${tab.id}:${number}`;
      }
      const instance = {
        ...tab,
        id,
        label: number === 1 ? tab.label : `${tab.label} ${number}`,
      } as WorkbenchTab;
      tabsRef.current = [...tabsRef.current, instance];
      openTab(instance);
    },
    [openTab],
  );
  const openSubagentTab = useCallback(
    (subagent: SubagentRun) => openTab(subagentTab(subagent, workspaceId)),
    [openTab, workspaceId],
  );
  const replaceTab = useCallback((tabId: string, replacement: WorkbenchTab) => {
    setTabs((current) =>
      current.some((item) => item.id === replacement.id && item.id !== tabId)
        ? current.filter((item) => item.id !== tabId)
        : current.map((item) => (item.id === tabId ? replacement : item)),
    );
    setActiveTabId(replacement.id);
  }, []);
  const selectFilesPath = useCallback((tabId: string, path: string) => {
    setTabs((current) =>
      current.map((candidate) =>
        candidate.id === tabId && candidate.kind === 'files' ? { ...candidate, path } : candidate,
      ),
    );
  }, []);
  const selectWorkspaceFilePath = useCallback((tabId: string, path: string) => {
    setTabs((current) =>
      current.map((candidate) =>
        candidate.id === tabId && candidate.kind === 'workspace-file'
          ? { ...candidate, label: fileName(path), path, line: undefined, find: undefined }
          : candidate,
      ),
    );
  }, []);
  const closeTabs = (ids: readonly string[]) => {
    if (!ids.length) return;
    const closing = new Set(ids);
    const index = orderedTabs.findIndex((tab) => tab.id === shownActiveTabId);
    const next = tabs.filter((tab) => !closing.has(tab.id));
    setTabs(next);
    setPinnedIds((current) => current.filter((id) => !closing.has(id)));
    for (const tab of tabs) {
      // The pty and its xterm instance live in the module-level registry,
      // keyed by tab id — a closed tab is the one place that registry
      // entry is ever explicitly torn down (a mere unmount, e.g. switching
      // tabs, must not kill a running job).
      if (closing.has(tab.id) && tab.kind === 'terminal')
        void desktopHost.closeEmbeddedTerminalTab(tab.id);
      // Closing an App's tab returns the App to its card, or closes it (MA2, MA7).
      if (closing.has(tab.id) && tab.kind === 'mcp-app')
        returnMcpAppToConversation(tab.appInstanceId, { byPerson: true });
      // Closing a plugin's tab drops its surfaces here and on the service.
      if (closing.has(tab.id) && tab.kind === 'plugin')
        releasePluginTab(tab.sessionId, tab.tabId);
    }
    if (closing.has(shownActiveTabId)) {
      const before = orderedTabs.slice(0, Math.max(0, index)).reverse();
      const after = orderedTabs.slice(index + 1);
      const fallback = [...before, ...after].find((tab) => !closing.has(tab.id));
      setActiveTabId(fallback?.id ?? '');
    }
  };
  const closeTab = (tabId: string) => closeTabs([tabId]);
  const moveTab = (tabId: string, delta: -1 | 1) => {
    const index = orderedTabs.findIndex((tab) => tab.id === tabId);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= orderedTabs.length) return;
    const next = [...orderedTabs];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    const shownIds = new Set(orderedTabs.map((tab) => tab.id));
    setTabs([...next, ...tabs.filter((tab) => !shownIds.has(tab.id))]);
  };
  const stepTab = (delta: -1 | 1) => {
    if (orderedTabs.length < 2) return;
    const index = orderedTabs.findIndex((tab) => tab.id === shownActiveTabId);
    const next = orderedTabs[(index + delta + orderedTabs.length) % orderedTabs.length];
    setActiveTabId(next.id);
  };
  return {
    setTabs,
    orderedTabs,
    activeTabId: shownActiveTabId,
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
    closeTab,
    moveTab,
    stepTab,
  };
}
