/** Opens the Automations workbench tab, optionally selecting one schedule's detail view. */
export const OPEN_AUTOMATIONS_TAB_EVENT = 'clio:open-automations-tab';

export interface OpenAutomationsTabDetail {
  scheduleId?: string;
}

export function openAutomationsTab(detail: OpenAutomationsTabDetail = {}): void {
  window.dispatchEvent(
    new CustomEvent<OpenAutomationsTabDetail>(OPEN_AUTOMATIONS_TAB_EVENT, { detail }),
  );
}
