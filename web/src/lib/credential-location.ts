import type {
  CredentialLocationInfo,
  RevocationOutcome,
  SecretBackendKind,
  SecretStorageMode,
  SecretStorePosture,
} from '@clio/core/v3';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { ph, t } from '@lingui/core/macro';

const ENV_VAR_PATTERN = /^(?:env:)?([A-Z][A-Z0-9_]{2,})$/;
const ENV_STORE_LABEL_PATTERN = /^Environment\s*\(([A-Z][A-Z0-9_]{2,})\)$/i;
const FILE_PATH_PATTERN = /^(?:\/|~\/|~\\|\\\\|[A-Za-z]:[\\/])/;

/** Extract the environment variable name supplying a credential, when reported by the backend. */
export function environmentVariableName(
  location: Pick<CredentialLocationInfo, 'backend' | 'store_label' | 'scope' | 'detail'>,
): string | undefined {
  if (location.backend !== 'environment') return undefined;
  const fromScope = ENV_VAR_PATTERN.exec(location.scope.trim());
  if (fromScope) return fromScope[1];
  const fromLabel = ENV_STORE_LABEL_PATTERN.exec(location.store_label.trim());
  if (fromLabel) return fromLabel[1];
  const fromDetail = ENV_VAR_PATTERN.exec(location.detail.trim());
  if (fromDetail) return fromDetail[1];
  return undefined;
}

/** Return the credentials file path from `scope` when an external CLI reports one. */
export function externalCliCredentialsPath(
  location: Pick<CredentialLocationInfo, 'backend' | 'scope'>,
): string | undefined {
  if (location.backend !== 'external_cli') return undefined;
  const scope = location.scope.trim();
  return FILE_PATH_PATTERN.test(scope) ? scope : undefined;
}

/** Translate well-known backend labels into localized plain words. */
export function localizeStoreLabel(
  storeLabel: string,
  backend: SecretBackendKind,
): string {
  const trimmed = storeLabel.trim();
  if (backend === 'external_cli') {
    return trimmed || t`External sign-in tool`;
  }
  const normalized = trimmed.toLowerCase();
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
  if (trimmed) return trimmed;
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
    case 'policy_blocked':
      return t`Blocked by organization policy`;
  }
}

/** One plain-words sentence describing where a credential lives or why it cannot be stored. */
export function credentialLocationPhrase(
  location: CredentialLocationInfo,
  options?: { authenticated?: boolean },
): string {
  const storeName = localizeStoreLabel(location.store_label, location.backend);
  if (location.backend === 'policy_blocked') {
    return t`Blocked by your organization's policy`;
  }
  if (location.backend === 'environment') {
    const variable = environmentVariableName(location);
    return variable
      ? t`Read from environment (${ph({ variable })})`
      : t`Read from environment`;
  }
  if (location.backend === 'encrypted_file' && location.locked) {
    return t`Locked in encrypted vault`;
  }
  if (options?.authenticated === false) {
    switch (location.backend) {
      case 'os_keyring':
        return t`Not signed in. Credentials would be saved in ${storeName}`;
      case 'encrypted_file':
        return t`Not signed in. Credentials would be saved in encrypted vault`;
      case 'owner_file':
        return t`Not signed in. Credentials would be saved in an owner-only file`;
      case 'memory':
        return t`Not signed in. Credentials would be kept in memory for this session`;
      case 'external_cli':
        return t`Not signed in. Managed by ${storeName}`;
    }
  }
  switch (location.backend) {
    case 'memory':
      return t`Kept in memory for this session`;
    case 'external_cli':
      return t`Managed by ${storeName}`;
    case 'encrypted_file':
      return t`Stored in encrypted vault`;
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

/** True whenever the active credential store is not an unlocked operating-system store. */
export function isNonOsSecretStore(posture: SecretStorePosture | undefined): boolean {
  if (!posture) return false;
  return posture.locked || posture.active_backend !== 'os_keyring';
}

/** Semantic tone for the shared `StatusIndicator` (never color alone). */
export function credentialLocationTone(
  location: CredentialLocationInfo,
  options?: { authenticated?: boolean },
): StatusTone {
  if (location.backend === 'policy_blocked' || location.backend === 'owner_file') return 'error';
  if (location.locked) return 'warning';
  if (options?.authenticated === false) return 'idle';
  switch (location.backend) {
    case 'os_keyring':
      return 'success';
    case 'environment':
    case 'external_cli':
      return 'info';
    case 'encrypted_file':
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

  if (
    trimmed.startsWith('rejected_keyring_backend:') ||
    trimmed.startsWith('keyring_import_failed:') ||
    trimmed.startsWith('unsupported_platform:') ||
    trimmed.startsWith('os_keyring_requested_unavailable:')
  ) {
    return t`No system credential store is available on this machine.`;
  }

  if (
    trimmed.startsWith('linux_secret_service_unavailable:') ||
    trimmed.startsWith('linux_secretstorage_missing:')
  ) {
    return t`The desktop secret service is not reachable in this session.`;
  }

  switch (trimmed) {
    case 'os_keyring_unavailable':
      return t`No system credential store is available on this machine.`;
    case 'linux_dbus_unavailable':
    case 'linux_kwallet_headless':
      return t`The desktop secret service is not reachable in this session.`;
    case 'linux_keyring_locked':
    case 'linux_keyring_locked_headless':
      return t`The desktop keyring is locked. Unlock it to store credentials.`;
    case 'existing_encrypted_vault':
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
