import { useSyncExternalStore } from 'react';

export interface ActiveDeviceSignIn {
  providerLabel: string;
  userCode: string;
  verificationUrl: string;
}

let currentDeviceSignIn: ActiveDeviceSignIn | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function setActiveDeviceSignIn(value: ActiveDeviceSignIn | null) {
  if (
    currentDeviceSignIn?.userCode === value?.userCode &&
    currentDeviceSignIn?.providerLabel === value?.providerLabel &&
    currentDeviceSignIn?.verificationUrl === value?.verificationUrl
  ) {
    return;
  }
  currentDeviceSignIn = value;
  notify();
}

export function clearActiveDeviceSignIn(userCode?: string) {
  if (!currentDeviceSignIn) return;
  if (userCode && currentDeviceSignIn.userCode !== userCode) return;
  currentDeviceSignIn = null;
  notify();
}

export function useActiveDeviceSignIn(): ActiveDeviceSignIn | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => currentDeviceSignIn,
    () => null,
  );
}

/**
 * Append `user_code` to GitHub's device activation URL so GitHub preserves it
 * across sign-in and prefills the code entry step when supported.
 */
export function deviceVerificationUrl(url: string, userCode?: string): string {
  const code = userCode?.trim();
  if (!url || !code) return url;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const isGithubDevice =
      (host === 'github.com' || host.endsWith('.github.com')) &&
      parsed.pathname.replace(/\/+$/u, '') === '/login/device';
    if (isGithubDevice && !parsed.searchParams.has('user_code')) {
      parsed.searchParams.set('user_code', code);
      return parsed.toString();
    }
  } catch {
    return url;
  }
  return url;
}
