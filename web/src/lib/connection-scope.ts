import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export interface ConnectionIdentityInput {
  endpoint: string;
  token?: string;
  infrastructure?: { targetId: string; serviceId: string };
}

// Read during render by most data hooks (once per transcript message for
// some), so the digest is remembered for the few connections a window uses.
const scopes = new Map<string, string>();

/** Separate endpoint users in UI caches without storing their credential in a query key. */
export function connectionScope(settings: { endpoint: string; token?: string }): string {
  const token = settings.token ?? '';
  const key = `${settings.endpoint}\n${token}`;
  let scope = scopes.get(key);
  if (scope === undefined) {
    scope = JSON.stringify([settings.endpoint, bytesToHex(sha256(utf8ToBytes(token)))]);
    if (scopes.size >= 8) scopes.clear();
    scopes.set(key, scope);
  }
  return scope;
}

/**
 * Identity key for caches and snapshots that must distinguish both credential
 * scope and infrastructure route on the same endpoint, without raw credentials.
 */
export function connectionIdentityKey(settings: ConnectionIdentityInput): string {
  const scope = connectionScope(settings);
  const infra = settings.infrastructure;
  return infra ? JSON.stringify([scope, infra.targetId, infra.serviceId]) : scope;
}

export function isSameConnectionIdentity(
  a: ConnectionIdentityInput | undefined,
  b: ConnectionIdentityInput | undefined,
): boolean {
  if (!a || !b) return false;
  if (
    a.infrastructure?.targetId !== b.infrastructure?.targetId ||
    a.infrastructure?.serviceId !== b.infrastructure?.serviceId
  ) {
    return false;
  }
  return connectionScope(a) === connectionScope(b);
}

/**
 * True only when `settings` is the resolved desktop-managed local service for
 * this launch: ready, non-infrastructure, and matching normalized endpoint and
 * bearer-token scope.
 */
export function isManagedLocalConnection(
  settings: ConnectionIdentityInput | undefined,
  managedConnection: ConnectionIdentityInput | undefined,
  managedConnectionReady: boolean,
): boolean {
  if (!managedConnectionReady || !managedConnection || !settings) return false;
  if (settings.infrastructure !== undefined) return false;
  return connectionScope(settings) === connectionScope(managedConnection);
}
