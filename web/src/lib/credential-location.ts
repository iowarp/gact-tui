import {
  TransportError,
  type CredentialLocationInfo,
  type CredentialSwarmInfo,
  type RevocationOutcome,
  type SecretBackendKind,
  type SecretStorageMode,
  type SecretStorePosture,
} from '@clio/core/v3';
import type { StatusTone } from '@clio/view-kit/react/status-indicator';
import { vocab } from '@/lib/brand-vocabulary';
import { isLinux, isMacOS, isWindows } from '@clio/view-kit/react/platform';
import { ph, plural, t } from '@lingui/core/macro';

const { agent } = vocab;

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
  if (normalized === 'unencrypted file' || normalized === 'owner-only file') {
    return t`Unencrypted file`;
  }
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
      return t`Unencrypted file`;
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
        return t`Not signed in. Credentials would be saved in an unencrypted file`;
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
      return t`Unencrypted file`;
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

function localizedStoreForPlatformToken(raw: string | undefined): string | undefined {
  const token = raw?.trim().toLowerCase();
  if (!token) return undefined;
  if (token === 'win32' || token === 'windows' || token === 'win') {
    return t`Windows Credential Manager`;
  }
  if (token === 'darwin' || token === 'macos' || token === 'mac' || token === 'osx') {
    return t`macOS Keychain`;
  }
  if (token === 'linux' || token.startsWith('linux')) {
    return t`Linux Secret Service`;
  }
  return undefined;
}

function knownOsStoreFromLabel(raw: string | undefined): string | undefined {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === 'windows credential manager') return t`Windows Credential Manager`;
  if (normalized === 'macos keychain') return t`macOS Keychain`;
  if (normalized === 'linux secret service') return t`Linux Secret Service`;
  if (normalized === 'kde wallet') return t`KDE Wallet`;
  return undefined;
}

function osStoreFromHostReason(hostReason: string): string | undefined {
  const trimmed = hostReason.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();

  if (lower === 'linux_kwallet_headless' || lower.includes('kwallet')) {
    return t`KDE Wallet`;
  }
  if (
    lower.startsWith('linux_') ||
    lower.includes('secretservice') ||
    lower.includes('secret_service') ||
    lower.includes('secretstorage')
  ) {
    return t`Linux Secret Service`;
  }
  if (lower.startsWith('unsupported_platform:')) {
    return localizedStoreForPlatformToken(lower.slice('unsupported_platform:'.length));
  }
  if (lower.includes('winvault') || lower.includes('.windows')) {
    return t`Windows Credential Manager`;
  }
  if (lower.includes('.macos') || lower.includes('keychain') || lower.includes('darwin')) {
    return t`macOS Keychain`;
  }
  return undefined;
}

/**
 * Localized name of the single operating-system credential store for the CLIO
 * service's host, derived from posture data first (and the local client OS only
 * when connected to a local service). Returns `undefined` when the host OS is
 * unknown so callers fall back to generic system-store wording.
 */
export function recommendedOsSecretStoreName(
  posture: SecretStorePosture,
  options?: {
    isLocalConnection?: boolean;
    remotePlatform?: 'auto' | 'linux' | 'windows';
  },
): string | undefined {
  const explicitLabel =
    knownOsStoreFromLabel(posture.os_store_label) ??
    (posture.os_store_label?.trim()
      ? localizeStoreLabel(posture.os_store_label, 'os_keyring')
      : undefined) ??
    knownOsStoreFromLabel(posture.store_label);
  if (explicitLabel) return explicitLabel;

  const fromPlatform = localizedStoreForPlatformToken(posture.host_platform);
  if (fromPlatform) return fromPlatform;

  const fromReason = osStoreFromHostReason(posture.host_reason);
  if (fromReason) return fromReason;

  if (options?.remotePlatform && options.remotePlatform !== 'auto') {
    const fromRoute = localizedStoreForPlatformToken(options.remotePlatform);
    if (fromRoute) return fromRoute;
  }

  if (options?.isLocalConnection) {
    if (isWindows()) return t`Windows Credential Manager`;
    if (isMacOS()) return t`macOS Keychain`;
    if (isLinux()) return t`Linux Secret Service`;
  }

  return undefined;
}

const USER_ACTIONABLE_OS_STORE_REASONS = new Set([
  'configured_owner_file',
  'configured_encrypted_file',
  'configured_memory_backend',
  'existing_encrypted_vault',
  'linux_keyring_locked',
]);

/**
 * True only when the posture indicates the person themselves can switch to or
 * unlock the system credential store without administrator setup (for example,
 * they explicitly chose a file backend or their interactive desktop keyring is
 * simply locked). Returns false on managed/policy-locked hosts or whenever
 * the host reports the OS keyring unavailable.
 */
export function canUserEnableOsSecretStore(posture: SecretStorePosture): boolean {
  if (posture.policy_locked || posture.active_backend === 'policy_blocked') {
    return false;
  }
  const reason = posture.host_reason.trim().toLowerCase();
  return USER_ACTIONABLE_OS_STORE_REASONS.has(reason);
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
    case 'configured_home_encrypted_file':
      return t`Configured to use a passphrase-protected encrypted vault.`;
    case 'configured_owner_file':
      return t`Configured to store credentials in an unencrypted file readable only by your user account.`;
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
      return t`Credentials are saved in an unencrypted file restricted to your user account because no system credential store was available.`;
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

/** True when an error represents a locked encrypted vault refusal (HTTP 423 / `vault_locked`). */
export function isVaultLockedError(error: unknown): boolean {
  if (error instanceof TransportError) {
    return error.status === 423 || error.code === 'vault_locked';
  }
  if (error && typeof error === 'object') {
    const record = error as { status?: unknown; code?: unknown };
    if (record.status === 423 || record.code === 'vault_locked') return true;
  }
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /\bvault_locked\b/i.test(raw) || /\b423\b/.test(raw);
}

function formatShortMonthDay(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleDateString();
  }
}

function formatLocalizedSwarmDuration(seconds: number): string {
  const safe = Math.max(60, Math.round(seconds));
  const totalMinutes = Math.round(safe / 60);
  if (totalMinutes < 60) {
    return plural(totalMinutes, {
      one: 'about a minute',
      other: 'about # minutes',
    });
  }
  const totalHours = Math.round(safe / 3600);
  if (totalHours < 24) {
    return plural(totalHours, {
      one: 'about an hour',
      other: 'about # hours',
    });
  }
  const days = Math.round(totalHours / 24);
  return plural(days, {
    one: 'about a day',
    other: 'about # days',
  });
}

function swarmOffHover(swarm: CredentialSwarmInfo): string {
  switch (swarm.reason_code) {
    case 'claude_terms':
      return t`Anthropic's terms do not allow copying this sign-in to other machines. Turn this on only if your agreement allows it.`;
    case 'host_cloud_signin':
      return t`This uses the cloud sign-in on this computer, which ${agent} cannot copy.`;
    case 'github_app_rotation':
      return t`This sign-in ends everywhere each time it renews and must be renewed from this computer.`;
    case 'local_only':
      return t`This belongs to one server or app and stays on this computer.`;
    case 'policy_disabled':
      return t`Your organization's policy turns off sharing credentials with other machines.`;
    case 'user_disabled':
      return t`Turned off for other machines. Turn this on to let ${agent} copy this sign-in to other machines.`;
    case 'not_signed_in':
      return t`Sign in first to use this on other machines.`;
    default: {
      const trimmed = swarm.reason.trim();
      if (trimmed && /\s/.test(trimmed)) return trimmed;
      return t`This sign-in stays on this computer and is not copied to other machines.`;
    }
  }
}

/**
 * Plain-words one-line status and hover explanation describing how one
 * credential behaves when used across machines in a swarm.
 */
export function swarmPhrase(
  swarm: CredentialSwarmInfo,
  options?: { providerName?: string; nowMs?: number },
): { line: string; hover: string; tone: StatusTone } {
  const nowMs = options?.nowMs ?? Date.now();
  const parsedUntil = swarm.until ? Date.parse(swarm.until) : Number.NaN;
  const hasValidUntil = !Number.isNaN(parsedUntil);

  switch (swarm.state) {
    case 'copied_forever':
      return {
        line: t`Works on any machine`,
        hover: t`${agent} copies this to each machine once. It keeps working there until you take it back.`,
        tone: 'success',
      };
    case 'copied_until': {
      if (!hasValidUntil) {
        return {
          line: t`Works on any machine`,
          hover: t`${agent} copies this to each machine once. It keeps working there until you take it back.`,
          tone: 'success',
        };
      }
      const deltaMs = parsedUntil - nowMs;
      if (deltaMs > 0 && deltaMs < 24 * 60 * 60 * 1000) {
        const duration = formatLocalizedSwarmDuration(Math.round(deltaMs / 1000));
        return {
          line: t`Works on any machine`,
          hover: t`${agent} copies this to each machine once. It stops working in ${ph({ duration })}.`,
          tone: 'success',
        };
      }
      const date = formatShortMonthDay(parsedUntil);
      return {
        line: t`Works on any machine until ${ph({ date })}`,
        hover: t`${agent} copies this to each machine once. It stops working on ${ph({ date })}.`,
        tone: 'success',
      };
    }
    case 'renews_itself':
      return {
        line: t`Stays signed in on its own`,
        hover: t`${agent} copies this sign-in to each machine once. Each machine keeps it going, so this computer can be off.`,
        tone: 'success',
      };
    case 'renews_until': {
      if (!hasValidUntil) {
        return {
          line: t`Stays signed in on its own`,
          hover: t`${agent} copies this sign-in to each machine once. Each machine keeps it going, so this computer can be off.`,
          tone: 'success',
        };
      }
      const provider =
        options?.providerName?.trim() || swarm.provider_title?.trim() || t`This provider`;
      const deltaMs = parsedUntil - nowMs;
      if (deltaMs > 0 && deltaMs < 24 * 60 * 60 * 1000) {
        const duration = formatLocalizedSwarmDuration(Math.round(deltaMs / 1000));
        return {
          line: t`Stays signed in on its own`,
          hover: t`Each machine keeps this going by itself. ${ph({ provider })} asks you to sign in again in ${ph({ duration })}. Sign in here and ${agent} passes it on.`,
          tone: 'success',
        };
      }
      const date = formatShortMonthDay(parsedUntil);
      return {
        line: t`Stays signed in on its own until ${ph({ date })}`,
        hover: t`Each machine keeps this going by itself. ${ph({ provider })} asks you to sign in again by ${ph({ date })}. Sign in here and ${agent} passes it on.`,
        tone: 'success',
      };
    }
    case 'session_per_machine': {
      const provider =
        options?.providerName?.trim() || swarm.provider_title?.trim() || t`this service`;
      return {
        line: t`Each machine gets its own sign-in`,
        hover: t`The first time a machine uses ${ph({ provider })}, your browser opens here for a moment. After that the machine stays signed in, even with this computer off.`,
        tone: 'success',
      };
    }
    case 'needs_home': {
      const deltaSeconds =
        hasValidUntil && parsedUntil > nowMs
          ? Math.round((parsedUntil - nowMs) / 1000)
          : swarm.duration_seconds && swarm.duration_seconds > 0
            ? swarm.duration_seconds
            : null;
      const duration =
        deltaSeconds !== null ? formatLocalizedSwarmDuration(deltaSeconds) : t`about an hour`;
      return {
        line: t`Renews through this computer`,
        hover: t`The shared copy stays working while this computer can reach the machine to renew it (each renewal lasts ${ph({ duration })}).`,
        tone: 'info',
      };
    }
    case 'off':
      return {
        line: t`Not used on other machines`,
        hover: swarmOffHover(swarm),
        tone: 'idle',
      };
  }
}

/**
 * Plain-words sign-in error message, replacing HTTP 423 / `vault_locked`
 * and known provider codes with clear localized guidance.
 */
export function formatSignInError(error: unknown, fallback?: string): string | undefined {
  if (!error) return undefined;
  if (isVaultLockedError(error)) {
    return t`Your sign-in vault is locked. Unlock it first to sign in or save credentials.`;
  }
  const code =
    error instanceof TransportError
      ? error.code
      : error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : undefined;
  const message =
    error instanceof Error
      ? error.message.trim()
      : typeof error === 'string'
        ? error.trim()
        : '';
  const combined = `${code ?? ''} ${message}`;
  if (/\bchatgpt_plan_required\b/iu.test(combined)) {
    return t`Codex requires an active ChatGPT Plus, Pro, Team, Edu, or Enterprise plan.`;
  }
  if (/\bcodex_reauthentication_required\b/iu.test(combined)) {
    return t`Your ChatGPT sign-in expired. Sign in again to use Codex.`;
  }
  return message || fallback;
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
