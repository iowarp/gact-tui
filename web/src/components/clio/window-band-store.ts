import { useEffect, useSyncExternalStore } from 'react';

let shellBands = 0;
const bandListeners = new Set<() => void>();

function notify() {
  for (const listener of bandListeners) listener();
}

function subscribeBands(listener: () => void) {
  bandListeners.add(listener);
  return () => bandListeners.delete(listener);
}

/** The app shell draws the window's top band while it is mounted. */
export function useOwnWindowBand(): void {
  useEffect(() => {
    shellBands += 1;
    notify();
    return () => {
      shellBands -= 1;
      notify();
    };
  }, []);
}

/** Whether a mounted app shell is drawing the window's top band. */
export function useShellDrawsBand(): boolean {
  return useSyncExternalStore(
    subscribeBands,
    () => shellBands > 0,
    () => false,
  );
}
