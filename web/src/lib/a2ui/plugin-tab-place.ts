import { create } from 'zustand';

/** Where a plugin's tab was asked to open, by its id. Each request has its own number. */
export const usePluginTabPlace = create<{
  places: Readonly<Record<string, { locator: string; at: number }>>;
  show: (tabId: string, locator: string) => void;
}>((set) => ({
  places: {},
  show: (tabId, locator) =>
    set(({ places }) => ({
      places: { ...places, [tabId]: { locator, at: (places[tabId]?.at ?? 0) + 1 } },
    })),
}));
