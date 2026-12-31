import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

/** The workbench tab a view is in; absent on a page that has no tabs. */
export const WorkbenchTabId = createContext<string | undefined>(undefined);

/** The files with edits that are not saved, by the opening of the view that has them. */
const unsaved = new Map<string, { tabId: string; name: string }>();
const listeners = new Set<() => void>();
let tabs: ReadonlySet<string> = new Set();

/** The browser asks too, when the window itself is closed or loaded again. */
const askBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();

function changed(): void {
  tabs = new Set([...unsaved.values()].map((row) => row.tabId));
  if (unsaved.size) window.addEventListener('beforeunload', askBeforeUnload);
  else window.removeEventListener('beforeunload', askBeforeUnload);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const read = () => tabs;

/** Say while `edited` that the view `opening` in this tab has edits of the file `name`. */
export function useUnsaved(opening: string, name: string, edited: boolean): void {
  const tabId = useContext(WorkbenchTabId) ?? '';
  useEffect(() => {
    if (!edited) return;
    unsaved.set(opening, { tabId, name });
    changed();
    return () => {
      unsaved.delete(opening);
      changed();
    };
  }, [edited, name, opening, tabId]);
}

/** The tabs that hold edits nobody saved. */
export const useUnsavedTabs = (): ReadonlySet<string> => useSyncExternalStore(subscribe, read);

/** The file with unsaved edits in the view `opening`. */
export const unsavedOf = (opening: string): string | undefined => unsaved.get(opening)?.name;

/** Hear when edits are made, saved or gone, anywhere. */
export const onUnsaved = subscribe;

/** Every file with unsaved edits. */
export const allUnsaved = (): string[] => [
  ...new Set([...unsaved.values()].map((row) => row.name)),
];

/** The files with unsaved edits in these tabs. */
export const unsavedIn = (tabIds: readonly string[]): string[] => [
  ...new Set([...unsaved.values()].filter((row) => tabIds.includes(row.tabId)).map((row) => row.name)),
];
