import type {
  CredentialLocationInfo,
  RevocationOutcome,
  SecretBackendKind,
  SecretStorageMode,
  SecretStorePosture,
} from '@clio/core/v3';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { ph, t } from '@lingui/core/macro';

/** Translate well-known backend labels into localized plain words. */
export function localizeStoreLabel(storeLabel: string, backend: SecretBackendKind): string {
  const normalized = storeLabel.trim().toLowerCase();
  if (normalized === 'windows credential manager') return t`Windows Credential Manager`;
  if (normalized === 'macos keychain') return t`macOS Keychain`;
  if (normalized === 'linux secret service') return t`Linux Secret Service`;
  if (normalized === 'kde wallet') return t`KDE Wallet`;
  if (normalized === 'encrypted vault' || normalized === 'encrypted file') {
    return t`Encrypted vault`;
  }
  if (normalized === 'owner-only file') return t`Owner-only file`;
  if (normalized === 'memory only' || normalized === 'memory only (not persisted)') {
    return t`Memory only`;
  }
  if (normalized === 'blocked by organization policy') {
    return t`Blocked by organization policy`;
  }
  if (normalized === 'environment') return t`Environment`;
  if (normalized.startsWith('obsidian headless cli')) {
    return t`Obsidian Headless CLI`;
  }
  if (normalized.startsWith('external cli (')) {
    const inner = storeLabel.trim().slice('external cli ('.length, -1).trim();
    if (!inner || /[\\/]/.test(inner)) return t`External sign-in tool`;
    if (inner.toLowerCase() === 'gh auth token') return t`GitHub CLI`;
    return inner;
  }
  if (backend === 'external_cli' && /[\\/]/.test(storeLabel)) {
    return t`External sign-in tool`;
  }
  if (storeLabel.trim()) return storeLabel.trim();
  switch (backend) {
    case 'os_keyring':
      return t`System credential store`;
    case 'encrypted_file':
      return t`Encrypted vault`;
    case 'owner_file':
      return t`Owner-only file`;
    case 'memory':
      return t`Memory only`;
    case 'environment':
      return t`Environment`;
    case 'external_cli':
      return t`External sign-in tool`;
    case 'policy_blocked':
      return t`Blocked by organization policy`;
  }
}

/** One plain-words sentence describing where a credential lives or why it cannot be stored. */
export function credentialLocationPhrase(location: CredentialLocationInfo): string {
  const storeName = localizeStoreLabel(location.store_label, location.backend);
  switch (location.backend) {
    case 'policy_blocked':
      return t`Blocked by your organization's policy`;
    case 'environment':
      return t`Read from environment`;
    case 'memory':
      return t`Kept in memory for this session`;
    case 'external_cli':
      return t`Managed by ${storeName}`;
    case 'encrypted_file':
      return location.locked
        ? t`Locked in encrypted vault`
        : t`Stored in encrypted vault`;
    case 'owner_file':
      return t`Stored in an owner-only file`;
    case 'os_keyring':
      return t`Stored in ${storeName}`;
  }
}

/** Convert a service-wide `SecretStorePosture` into the shared `CredentialLocationInfo` view. */
export function postureToCredentialLocation(posture: SecretStorePosture): CredentialLocationInfo {
  return {
    backend: posture.active_backend,
    store_label: posture.store_label,
    scope: posture.home_scope,
    locked: posture.locked,
    policy_locked: posture.policy_locked,
    detail: posture.host_reason,
  };
}

/** Semantic tone for the shared `StatusIndicator` (never color alone). */
export function credentialLocationTone(location: CredentialLocationInfo): StatusTone {
  if (location.backend === 'policy_blocked') return 'error';
  if (location.locked) return 'warning';
  switch (location.backend) {
    case 'os_keyring':
    case 'encrypted_file':
      return 'success';
    case 'environment':
    case 'external_cli':
      return 'info';
    case 'owner_file':
    case 'memory':
      return 'warning';
  }
}

/** Plain-words explanation for a host_reason or detail token — never exposes raw snake_case IDs. */
export function formatSecretStoreDetail(
  detail: string,
  backend: SecretBackendKind,
): string | undefined {
  const trimmed = detail.trim();
  if (!trimmed) return undefined;

  const envMatch = /^(?:env:)?([A-Z][A-Z0-9_]{2,})$/.exec(trimmed);
  if (backend === 'environment' && envMatch) {
    const variableName = envMatch[1];
    return t`Provided by the ${variableName} environment variable.`;
  }

  const ignoredEnvMatch = /Environment variable ([A-Z][A-Z0-9_]+) ignored:/i.exec(trimmed);
  if (ignoredEnvMatch) {
    const variable = ignoredEnvMatch[1];
    return t`The ${ph({ variable })} environment variable is ignored by your organization's policy.`;
  }

  if (trimmed.startsWith('secret_store_policy_blocked')) {
    return t`Your organization's policy requires a system credential store, and none is available here.`;
  }

  switch (trimmed) {
    case 'os_keyring_unavailable':
      return t`No system credential store is available on this machine.`;
    case 'linux_dbus_unavailable':
      return t`The desktop secret service is not reachable in this session.`;
    case 'linux_keyring_locked':
      return t`The desktop keyring is locked. Unlock it to store credentials.`;
    case 'configured_encrypted_file':
      return t`Configured to use a passphrase-protected encrypted vault.`;
    case 'configured_owner_file':
      return t`Configured to store credentials in a file readable only by your user account.`;
    case 'configured_memory_backend':
      return t`Configured to keep credentials in memory for the current session only.`;
    case 'vault_locked':
      return t`Unlock the encrypted vault to read or save credentials.`;
    case 'plaintext_fallback_forbidden':
      return t`Your organization's policy forbids falling back to unencrypted credential files.`;
    case 'env_seeding_blocked_by_policy':
      return t`Your organization's policy blocks reading credentials from environment variables.`;
    case 'os_keyring_active':
      return t`Credentials are protected by this device's built-in credential store.`;
    case 'encrypted_vault_active':
      return t`Credentials are encrypted on disk with your vault passphrase.`;
    default:
      // Guard against leaking raw machine reason tokens (snake_case / dotted / colon ids).
      if (!/\s/.test(trimmed)) {
        return defaultBackendExplanation(backend);
      }
      return trimmed;
  }
}

/** Default plain-words explanation when no specific detail is provided. */
export function defaultBackendExplanation(backend: SecretBackendKind): string {
  switch (backend) {
    case 'os_keyring':
      return t`Credentials are saved in your operating system's credential store rather than plain text files.`;
    case 'encrypted_file':
      return t`Credentials are stored in an encrypted vault protected by a passphrase.`;
    case 'owner_file':
      return t`Credentials are saved in a file restricted to your user account because no system credential store was available.`;
    case 'memory':
      return t`Credentials stay in memory for this session and are cleared when it stops.`;
    case 'environment':
      return t`This credential is supplied by your environment rather than stored locally.`;
    case 'external_cli':
      return t`This sign-in is managed externally by its own command-line tool.`;
    case 'policy_blocked':
      return t`Your organization's security policy blocks storing credentials with the available options on this device.`;
  }
}

/** Plain-words label for a `SecretStorageMode` policy value. */
export function formatSecretStorageMode(mode: SecretStorageMode): string {
  switch (mode) {
    case 'os_preferred':
      return t`System credential store preferred`;
    case 'encrypted_or_os':
      return t`System credential store or encrypted vault`;
    case 'os_required':
      return t`System credential store required`;
  }
}

/** Plain-words summary of a sign-out revocation outcome. */
export function formatRevocationOutcome(outcome: RevocationOutcome): string {
  switch (outcome.status) {
    case 'revoked':
      return t`Signed out and revoked saved access.`;
    case 'local_purged_public_client':
      return t`Removed saved access from this device. If you also want to end the grant with the provider, revoke it from your account security page.`;
    case 'network_failed_local_purged':
      return t`Removed saved access from this device, but could not reach the provider to revoke it remotely.`;
  }
}
