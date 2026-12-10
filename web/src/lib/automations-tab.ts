/** Opens the Automations workbench tab, optionally selecting one schedule's detail view. */
export const OPEN_AUTOMATIONS_TAB_EVENT = 'clio:open-automations-tab';

export interface OpenAutomationsTabDetail {
  scheduleId?: string;
}

let pendingAutomationsTab: OpenAutomationsTabDetail | null = null;

/** Queue an Automations-tab open to run once the conversation workbench mounts (e.g. from Settings). */
export function queueAutomationsTab(detail: OpenAutomationsTabDetail = {}): void {
  pendingAutomationsTab = detail;
}

export function consumePendingAutomationsTab(): OpenAutomationsTabDetail | null {
  const next = pendingAutomationsTab;
  pendingAutomationsTab = null;
  return next;
}

export function openAutomationsTab(detail: OpenAutomationsTabDetail = {}): void {
  window.dispatchEvent(
    new CustomEvent<OpenAutomationsTabDetail>(OPEN_AUTOMATIONS_TAB_EVENT, { detail }),
  );
}
