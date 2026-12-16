import type { WorkbenchTab } from './workbench-shared';
import type { WorkbenchListView, WorkbenchTabListView } from './workbench-strip';
import { workbenchTabIcons } from './workbench-tab-icons';
import { isCodeWorkbenchId } from './workbench-shared';
import { t } from '@lingui/core/macro';

export const workTab: WorkbenchTab = { id: 'work', kind: 'work', label: t`Work` };
export const changesTab: WorkbenchTab = { id: 'changes', kind: 'changes', label: t`Changes` };
export const agentTab: WorkbenchTab = { id: 'agent', kind: 'agent', label: t`Agent` };

/** Tabs whose name is fixed by their kind, in the interface language. */
const FIXED_TAB_LABELS: Partial<Record<WorkbenchTab['kind'], string>> = {
  work: workTab.label,
  agent: agentTab.label,
  files: t`Files`,
  artifacts: t`Artifacts`,
  resources: t`Resources`,
  'science-log': t`Science log`,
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
  // A linked Code thread's Changes is not the panel's own, so its name stays.
  const fixed = tab.kind === 'changes' && tab.sessionId ? undefined : FIXED_TAB_LABELS[tab.kind];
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

/** A fresh pocket opens on Files. Tabs hold only what the reader opened, so
 * Activity appears when its strip icon is chosen rather than by default. */
export function restoredWorkbenchState(workspaceId: string): RestoredWorkbench {
  // A Code thread's panel opens on its Changes; a conversation's on its Files.
  const first = isCodeWorkbenchId(workspaceId) ? changesTab : listTab('files');
  const fresh: RestoredWorkbench = { tabs: [first], activeTabId: first.id, pinnedIds: [] };
  if (typeof window === 'undefined') return fresh;
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(workbenchTabsStorageKey(workspaceId)) ?? 'null',
    ) as unknown;
    if (!parsed || typeof parsed !== 'object') return fresh;
    const record = parsed as Record<string, unknown>;
    const tabs: WorkbenchTab[] = [];
    const aliases = new Map<string, string>();
    if (Array.isArray(record.tabs))
      for (const raw of record.tabs) {
        const row = migratedTab(raw);
        if (!isWorkbenchTab(row) || isLegacyListTab(row)) continue;
        let candidate = row;
        if (row.kind === 'terminal' && row.sessionId) {
          const id = `terminal:${row.sessionId}` as const;
          aliases.set(row.id, id);
          candidate = { ...row, id, label: t`Terminal` };
        }
        if (tabs.some((tab) => tab.id === candidate.id)) continue;
        tabs.push(
          candidate.kind === 'knowledge'
            ? // Knowledge tabs saved by older builds carry a " (middle dot) Knowledge" suffix.
              { ...candidate, label: candidate.label.replace(/ \u00b7 Knowledge$/u, '') }
            : relabeledTab(candidate),
        );
      }
    let requestedActive = typeof record.activeTabId === 'string' ? record.activeTabId : '';
    requestedActive = aliases.get(requestedActive) ?? requestedActive;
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
      ? [...new Set(record.pinnedIds.map((id) => aliases.get(id) ?? id))].filter(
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
