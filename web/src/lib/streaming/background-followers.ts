import { useSyncExternalStore } from 'react';

/**
 * Who reads the conversation while its window is behind another: a view that reads the answer
 * aloud. While there is one, the live stream stays open where it would otherwise close.
 */

let followers = 0;
const listeners = new Set<() => void>();

const told = (): void => {
  for (const listener of listeners) listener();
};

/** Keep the live stream open until the returned function is called. */
export function followInBackground(): () => void {
  followers += 1;
  told();
  let over = false;
  return () => {
    if (over) return;
    over = true;
    followers -= 1;
    told();
  };
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useFollowedInBackground(): boolean {
  return useSyncExternalStore(subscribe, () => followers > 0);
}
