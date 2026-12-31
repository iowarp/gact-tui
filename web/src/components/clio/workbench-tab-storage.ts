import { pluginTab, type WorkbenchTab } from './workbench-shared';
import type { WorkbenchListView, WorkbenchTabListView } from './workbench-strip';
import { workbenchTabIcons } from './workbench-tab-icons';
import { codeSessionIdFromWorktreeWorkspaceId } from './code/code-api';
import { t } from '@lingui/core/macro';

export const workTab: WorkbenchTab = { id: 'work', kind: 'work', label: t`Work` };

/** The Git Changes tab for an isolated Code worktree session. */
export function changesTab(sessionId: string): WorkbenchTab {
  return { id: 'changes', kind: 'changes', label: t`Changes`, sessionId };
}

/** Tabs whose name is fixed by their kind, in the interface language. */
const FIXED_TAB_LABELS: Partial<Record<WorkbenchTab['kind'], string>> = {
  work: workTab.label,
  files: t`Files`,
  artifacts: t`Artifacts`,
  resources: t`Resources`,
  changes: t`Changes`,
  plan: t`Plan`,
};

export const WORKBENCH_LIST_TITLES: Record<WorkbenchListView, string> = {
  files: t`Files`,
  sources: t`Sources`,
  artifacts: t`Artifacts`,
  activity: t`Activity`,
  runs: t`Runs`,
  automations: t`Automations`,
  terminal: t`Terminal`,
  browser: t`Browser pages`,
};

/** The tab a strip list opens as; one per list, so the strip focuses it rather than adding more. */
export function listTab(view: WorkbenchTabListView): WorkbenchTab {
  return { id: `list:${view}` as const, kind: 'list', label: WORKBENCH_LIST_TITLES[view], view };
}

/** What the strip's Browser opens on each press: a page to type an address into. */
export const newBrowserPageTab: WorkbenchTab = {
  id: 'list:browser:new',
  kind: 'list',
  label: t`New page`,
  view: 'browser',
  newPage: true,
};

const WORKBENCH_TABS_STORAGE_PREFIX = 'clio.workbench-tabs.v1';
const TAB_LIST_VIEWS = new Set<string>([
  'files',
  'sources',
  'artifacts',
  'activity',
  'runs',
  'automations',
  'terminal',
  'browser',
] satisfies WorkbenchTabListView[]);

export interface RestoredWorkbench {
  tabs: WorkbenchTab[];
  activeTabId: string;
  pinnedIds: string[];
}

function workbenchTabsStorageKey(workspaceId: string): string {
  return `${WORKBENCH_TABS_STORAGE_PREFIX}:${workspaceId}`;
}

function isWorkbenchTab(value: unknown): value is WorkbenchTab {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    typeof row.kind === 'string' &&
    row.kind in workbenchTabIcons &&
    typeof row.label === 'string' &&
    // A page still opening is not restored: its open ended with the page that saved it.
    row.kind !== 'browser-opening' &&
    (row.kind !== 'list' || (typeof row.view === 'string' && TAB_LIST_VIEWS.has(row.view))) &&
    (row.backTo === undefined || (typeof row.backTo === 'string' && TAB_LIST_VIEWS.has(row.backTo)))
  );
}

/** Tabs older builds saved for lists (now on the strip) are not restored. */
function isLegacyListTab(tab: WorkbenchTab): boolean {
  return (
    tab.kind === 'artifacts' ||
    tab.kind === 'resources' ||
    (tab.kind === 'files' && tab.id === 'files')
  );
}

/**
 * A strip list's or fixed tab's name comes from this build, not the saved state:
 * its saved label is in the language the tab was saved in.
 */
function relabeledTab(tab: WorkbenchTab): WorkbenchTab {
  const fixed = FIXED_TAB_LABELS[tab.kind];
  if (fixed) return { ...tab, label: fixed } as WorkbenchTab;
  if (tab.kind !== 'list') return tab;
  return { ...tab, label: tab.newPage ? newBrowserPageTab.label : WORKBENCH_LIST_TITLES[tab.view] };
}

/** The timeline and context tab older builds saved is now the Activity tab's Timeline and Context. */
function migratedTab(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  return (value as Record<string, unknown>).kind === 'session' ? listTab('activity') : value;
}

export function saveWorkbenchState(workspaceId: string, state: RestoredWorkbench): void {
  window.localStorage.setItem(workbenchTabsStorageKey(workspaceId), JSON.stringify(state));
}

/**
 * The plugins' tabs open in a new conversation are the conversation's once it has begun: they stay
 * open, in their place, and one that waited for it starts.
 */
export function giveDraftTabs(workspaceId: string, sessionId: string): void {
  const { activeTabId, pinnedIds, tabs } = restoredWorkbenchState(workspaceId);
  const given = new Map(
    tabs.flatMap((tab) =>
      tab.kind === 'plugin' && !tab.sessionId
        ? [[tab.id as string, pluginTab({ ...tab, sessionId, draft: undefined })] as const]
        : [],
    ),
  );
  if (!given.size) return;
  const idOf = (id: string) => given.get(id)?.id ?? id;
  saveWorkbenchState(workspaceId, {
    activeTabId: idOf(activeTabId),
    pinnedIds: pinnedIds.map(idOf),
    tabs: tabs.map((tab) => given.get(tab.id) ?? tab),
  });
}

/** A fresh pocket opens on Files. Tabs hold only what the reader opened, so
 * Activity appears when its strip icon is chosen rather than by default. */
export function restoredWorkbenchState(workspaceId: string): RestoredWorkbench {
  const first = listTab('files');
  const codeSessionId = codeSessionIdFromWorktreeWorkspaceId(workspaceId);
  const fresh: RestoredWorkbench = codeSessionId
    ? {
        tabs: [first, changesTab(codeSessionId)],
        activeTabId: 'changes',
        pinnedIds: [],
      }
    : { tabs: [first], activeTabId: first.id, pinnedIds: [] };
  if (typeof window === 'undefined') return fresh;
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(workbenchTabsStorageKey(workspaceId)) ?? 'null',
    ) as unknown;
    if (!parsed || typeof parsed !== 'object') return fresh;
    const record = parsed as Record<string, unknown>;
    const tabs: WorkbenchTab[] = [];
    if (Array.isArray(record.tabs))
      for (const raw of record.tabs) {
        const candidate = migratedTab(raw);
        if (!isWorkbenchTab(candidate) || isLegacyListTab(candidate)) continue;
        // Code worktrees never restore persisted terminal tabs across reloads so a
        // stale or parent-root cwd can never re-attach to a worktree session.
        if (codeSessionId && candidate.kind === 'terminal') continue;
        if (tabs.some((tab) => tab.id === candidate.id)) continue;
        tabs.push(
          candidate.kind === 'knowledge'
            ? // Knowledge tabs saved by older builds carry a " (middle dot) Knowledge" suffix.
              { ...candidate, label: candidate.label.replace(/ \u00b7 Knowledge$/u, '') }
            : relabeledTab(candidate),
        );
      }
    let requestedActive = typeof record.activeTabId === 'string' ? record.activeTabId : '';
    if (requestedActive === 'session') requestedActive = listTab('activity').id;
    if (typeof record.listView === 'string' && TAB_LIST_VIEWS.has(record.listView)) {
      // Older builds showed lists as a column: that list is now a tab. Files was the
      // column beside the tabs, so it stays behind the tab that was shown.
      const migrated = listTab(record.listView as WorkbenchTabListView);
      if (!tabs.some((tab) => tab.id === migrated.id)) tabs.push(migrated);
      if (record.listView !== 'files' || !tabs.some((tab) => tab.id === requestedActive))
        requestedActive = migrated.id;
    }
    if (!tabs.length) return fresh;
    const pinnedIds = Array.isArray(record.pinnedIds)
      ? record.pinnedIds.filter(
          (id): id is string => typeof id === 'string' && tabs.some((tab) => tab.id === id),
        )
      : [];
    return {
      tabs,
      activeTabId: tabs.some((tab) => tab.id === requestedActive)
        ? requestedActive
        : (tabs[0]?.id ?? ''),
      pinnedIds,
    };
  } catch {
    return fresh;
  }
}
