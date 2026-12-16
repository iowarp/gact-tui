import { useSyncExternalStore } from 'react';
import { browserSignedOutEndpoint, subscribeBrowserSignIn } from '@/lib/transport/browser-sign-in';

/** Whether the page's agent stopped admitting this browser (its `clio web` sign-in ended). */
export function useBrowserSignedOut(): boolean {
  return useSyncExternalStore(
    subscribeBrowserSignIn,
    () => browserSignedOutEndpoint() !== undefined,
    () => false,
  );
}
