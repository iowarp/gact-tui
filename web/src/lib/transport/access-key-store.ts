/**
 * Where a browser tab keeps the access keys of the services it uses: its `sessionStorage`,
 * one entry for each service. See `lib/access-key.ts` for how one gets here.
 */

/**
 * Fired on `window` with the service's address when it refused a request for want of its
 * access key. The app then asks for the key (`access-key-dialog.tsx`).
 */
export const ACCESS_KEY_NEEDED = 'clio:access-key-needed';

const STORAGE_PREFIX = 'clio.access-key:';

function keyOf(endpoint: string): string {
  return STORAGE_PREFIX + endpoint.replace(/\/+$/, '');
}

export function readAccessKey(endpoint: string): string | undefined {
  try {
    return sessionStorage.getItem(keyOf(endpoint)) ?? undefined;
  } catch {
    return undefined; // storage is unavailable: the key lives as long as the page
  }
}

export function storeAccessKey(endpoint: string, key: string): void {
  try {
    sessionStorage.setItem(keyOf(endpoint), key);
  } catch {
    // As above.
  }
}

export function forgetAccessKey(endpoint: string): void {
  try {
    sessionStorage.removeItem(keyOf(endpoint));
  } catch {
    // As above.
  }
}
