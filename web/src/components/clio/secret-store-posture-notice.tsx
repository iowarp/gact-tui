import type { SecretStorePosture } from '@clio/core/v3';
import { LockIcon, ShieldAlertIcon, TriangleAlertIcon } from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentType } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@clio/view-kit/react/button';
import { useAuthPosture } from '@/hooks/use-auth-posture';
import { useEffectivePolicy } from '@/hooks/use-policy-telemetry';
import { connectionIsLocal } from '@/lib/connection';
import {
  canUserEnableOsSecretStore,
  defaultBackendExplanation,
  formatSecretStorageMode,
  formatSecretStoreDetail,
  isNonOsSecretStore,
  recommendedOsSecretStoreName,
} from '@/lib/credential-location';
import { healthSummary } from '@/lib/health-messages';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { EncryptedVaultDialog, type EncryptedVaultDialogMode } from './encrypted-vault-dialog';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { NoticeStrip, type NoticeStripTone } from './notice-strip';
import { ph, t } from '@lingui/core/macro';

type PostureNoticeKind = 'owner_file' | 'policy_blocked' | 'locked' | 'encrypted_file' | 'memory';
type PostureBannerState = 'os_keyring' | PostureNoticeKind;

const BANNER_DISMISS_STORAGE_KEY = 'clio.secretStorePostureBanner.v1';
const dismissListeners = new Set<() => void>();

function readDismissedRaw(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(BANNER_DISMISS_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function parseDismissedStates(raw: string): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

function writeDismissedStates(states: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  try {
    if (Object.keys(states).length === 0) {
      window.localStorage.removeItem(BANNER_DISMISS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(BANNER_DISMISS_STORAGE_KEY, JSON.stringify(states));
    }
  } catch {
    // Ignore storage quota / privacy-mode failures.
  }
  for (const listener of dismissListeners) listener();
}

function subscribeDismissedStates(listener: () => void): () => void {
  dismissListeners.add(listener);
  if (typeof window === 'undefined') {
    return () => {
      dismissListeners.delete(listener);
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === BANNER_DISMISS_STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    dismissListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function postureBannerState(posture: SecretStorePosture): PostureBannerState {
  if (!isNonOsSecretStore(posture)) return 'os_keyring';
  if (posture.active_backend === 'policy_blocked') return 'policy_blocked';
  if (posture.locked) return 'locked';
  if (posture.active_backend === 'owner_file') return 'owner_file';
  if (posture.active_backend === 'encrypted_file') return 'encrypted_file';
  return 'memory';
}

interface PostureNoticeCopy {
  kind: PostureNoticeKind;
  tone: NoticeStripTone;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
  title: string;
  detail: string;
  tipLabel: string;
  tipSummary: string;
  reason?: string;
  policySummary?: string;
  canUnlock: boolean;
  canSetUpVault: boolean;
}

/** The notice of this storage, with why a person may be signed out after the rules changed. */
function describePostureNotice(
  ...given: Parameters<typeof describeStorage>
): PostureNoticeCopy | null {
  const copy = describeStorage(...given);
  const why = given[0].earlier_sign_ins;
  const earlier = why
    ? healthSummary({ summary: '', summary_key: `health.managed_policy.${why}` })
    : undefined;
  return copy && earlier ? { ...copy, detail: `${copy.detail} ${earlier}` } : copy;
}

function describeStorage(
  posture: SecretStorePosture,
  options?: {
    contactEmail?: string | null;
    isLocalConnection?: boolean;
    remotePlatform?: 'auto' | 'linux' | 'windows';
    inSecuritySettings?: boolean;
  },
): PostureNoticeCopy | null {
  if (!isNonOsSecretStore(posture)) return null;

  const trimmedContact = (options?.contactEmail ?? '').trim();
  const inSecurity = Boolean(options?.inSecuritySettings);
  const osStoreName = recommendedOsSecretStoreName(posture, {
    isLocalConnection: options?.isLocalConnection,
    remotePlatform: options?.remotePlatform,
  });
  const canEnableOsStore = canUserEnableOsSecretStore(posture);
  const managed = posture.policy_locked;
  const canSetUpVault = Boolean(posture.can_set_up_encrypted_vault) && !managed;
  const reason =
    formatSecretStoreDetail(posture.host_reason, posture.active_backend) ??
    defaultBackendExplanation(posture.active_backend);
  const policyMode = formatSecretStorageMode(posture.policy_mode);
  const policySummary = managed
    ? t`Storage policy: ${ph({ policy: policyMode })} (managed by your organization).`
    : t`Storage policy: ${ph({ policy: policyMode })}.`;

  if (posture.active_backend === 'policy_blocked') {
    return {
      kind: 'policy_blocked',
      tone: 'critical',
      icon: ShieldAlertIcon,
      title: t`An organization setting blocks sign-in storage`,
      detail: trimmedContact
        ? t`Sign-ins cannot be saved because your organization's policy requires a system credential store and none is available here. Contact ${ph({ email: trimmedContact })} for help.`
        : t`Sign-ins cannot be saved because your organization's policy requires a system credential store and none is available here. Ask your administrator for help.`,
      tipLabel: t`About blocked sign-in storage`,
      tipSummary: reason,
      policySummary,
      canUnlock: false,
      canSetUpVault: false,
    };
  }

  if (posture.locked) {
    let detail: string;
    if (managed) {
      detail = trimmedContact
        ? t`Sign-ins are kept in a locked passphrase-protected file. Unlock it to use or save sign-ins for this session, or contact ${ph({ email: trimmedContact })} if you need a system credential store.`
        : t`Sign-ins are kept in a locked passphrase-protected file. Unlock it to use or save sign-ins for this session, or ask your administrator if you need a system credential store.`;
    } else if (canEnableOsStore) {
      if (inSecurity) {
        detail = osStoreName
          ? t`Sign-ins are kept in a locked passphrase-protected file instead of ${ph({ store: osStoreName })}. Unlock it to use or save sign-ins for this session, or switch to ${ph({ store: osStoreName })}.`
          : t`Sign-ins are kept in a locked passphrase-protected file instead of your system credential store. Unlock it to use or save sign-ins for this session, or switch to your system credential store.`;
      } else {
        detail = osStoreName
          ? t`Sign-ins are kept in a locked passphrase-protected file instead of ${ph({ store: osStoreName })}. Unlock it to use or save sign-ins for this session, or switch to ${ph({ store: osStoreName })} in Security settings.`
          : t`Sign-ins are kept in a locked passphrase-protected file instead of your system credential store. Unlock it to use or save sign-ins for this session, or switch to your system credential store in Security settings.`;
      }
    } else {
      detail = osStoreName
        ? t`Sign-ins are kept in a locked passphrase-protected file because ${ph({ store: osStoreName })} is not available here. Unlock it to use or save sign-ins for this session.`
        : t`Sign-ins are kept in a locked passphrase-protected file because no system credential store is available here. Unlock it to use or save sign-ins for this session.`;
    }

    return {
      kind: 'locked',
      tone: 'warning',
      icon: LockIcon,
      title: t`Your sign-in vault is locked`,
      detail,
      tipLabel: t`About the locked sign-in vault`,
      tipSummary: t`A local vault file offers less protection than your operating system's credential store, and saved accounts and API keys cannot be read or saved until you unlock it.`,
      reason,
      policySummary,
      canUnlock: true,
      canSetUpVault: false,
    };
  }

  if (posture.active_backend === 'owner_file') {
    let detail: string;
    if (managed) {
      detail = trimmedContact
        ? t`Sign-ins are saved in a plain file that other programs on your account could read. Your organization manages credential storage on this computer. Contact ${ph({ email: trimmedContact })} to change how sign-ins are stored.`
        : t`Sign-ins are saved in a plain file that other programs on your account could read. Your organization manages credential storage on this computer. Ask your administrator to change how sign-ins are stored.`;
    } else if (canSetUpVault) {
      if (inSecurity) {
        if (canEnableOsStore) {
          detail = osStoreName
            ? t`Sign-ins are saved in a plain file that other programs on your account could read. Use an encrypted vault below, or use ${ph({ store: osStoreName })} instead.`
            : t`Sign-ins are saved in a plain file that other programs on your account could read. Use an encrypted vault below, or use your system credential store instead.`;
        } else {
          detail = osStoreName
            ? t`Sign-ins are saved in a plain file that other programs on your account could read because ${ph({ store: osStoreName })} is not available here. Use an encrypted vault below, or ask your administrator to enable ${ph({ store: osStoreName })}.`
            : t`Sign-ins are saved in a plain file that other programs on your account could read because no system credential store is available here. Use an encrypted vault below, or ask your administrator to enable a system credential store.`;
        }
      } else if (canEnableOsStore) {
        detail = osStoreName
          ? t`Sign-ins are saved in a plain file that other programs on your account could read. Switch to an encrypted vault, or use ${ph({ store: osStoreName })} instead.`
          : t`Sign-ins are saved in a plain file that other programs on your account could read. Switch to an encrypted vault, or use your system credential store instead.`;
      } else {
        detail = osStoreName
          ? t`Sign-ins are saved in a plain file that other programs on your account could read because ${ph({ store: osStoreName })} is not available here. Switch to an encrypted vault, or ask your administrator to enable ${ph({ store: osStoreName })}.`
          : t`Sign-ins are saved in a plain file that other programs on your account could read because no system credential store is available here. Switch to an encrypted vault, or ask your administrator to enable a system credential store.`;
      }
    } else if (canEnableOsStore) {
      detail = osStoreName
        ? t`Sign-ins are saved in a plain file that other programs on your account could read. Use ${ph({ store: osStoreName })} instead, or ask your administrator to change how sign-ins are stored.`
        : t`Sign-ins are saved in a plain file that other programs on your account could read. Use your system credential store instead, or ask your administrator to change how sign-ins are stored.`;
    } else if (osStoreName) {
      detail = trimmedContact
        ? t`Sign-ins are saved in a plain file that other programs on your account could read because ${ph({ store: osStoreName })} is not available here. Contact ${ph({ email: trimmedContact })} to enable ${ph({ store: osStoreName })}.`
        : t`Sign-ins are saved in a plain file that other programs on your account could read because ${ph({ store: osStoreName })} is not available here. Ask your administrator to enable ${ph({ store: osStoreName })}.`;
    } else {
      detail = trimmedContact
        ? t`Sign-ins are saved in a plain file that other programs on your account could read because no system credential store is available here. Contact ${ph({ email: trimmedContact })} to enable a system credential store.`
        : t`Sign-ins are saved in a plain file that other programs on your account could read because no system credential store is available here. Ask your administrator to enable a system credential store.`;
    }

    return {
      kind: 'owner_file',
      tone: 'critical',
      icon: ShieldAlertIcon,
      title: t`Sign-ins are saved in an unencrypted file`,
      detail,
      tipLabel: t`About unencrypted file storage`,
      tipSummary: t`Your operating system's credential store protects sign-ins with system-managed encryption and access checks, while a plain file stays readable on disk.`,
      reason,
      policySummary,
      canUnlock: false,
      canSetUpVault,
    };
  }

  if (posture.active_backend === 'encrypted_file') {
    let detail: string;
    if (managed) {
      detail = trimmedContact
        ? t`Sign-ins are kept in a passphrase-protected file on this computer, which offers less isolation than a system credential store. Your organization manages credential storage here. Contact ${ph({ email: trimmedContact })} for changes.`
        : t`Sign-ins are kept in a passphrase-protected file on this computer, which offers less isolation than a system credential store. Your organization manages credential storage here. Ask your administrator for changes.`;
    } else if (canEnableOsStore) {
      if (inSecurity) {
        detail = osStoreName
          ? t`Sign-ins are kept in a passphrase-protected file on this computer, which offers less isolation than ${ph({ store: osStoreName })}. Switch to ${ph({ store: osStoreName })} and move saved credentials.`
          : t`Sign-ins are kept in a passphrase-protected file on this computer, which offers less isolation than your system credential store. Switch to your system credential store and move saved credentials.`;
      } else {
        detail = osStoreName
          ? t`Sign-ins are kept in a passphrase-protected file on this computer, which offers less isolation than ${ph({ store: osStoreName })}. Switch to ${ph({ store: osStoreName })} and move saved credentials in Security settings.`
          : t`Sign-ins are kept in a passphrase-protected file on this computer, which offers less isolation than your system credential store. Switch to your system credential store and move saved credentials in Security settings.`;
      }
    } else {
      detail = osStoreName
        ? t`Sign-ins are kept in a passphrase-protected file on this computer because ${ph({ store: osStoreName })} is not available here. Ask your administrator if you need ${ph({ store: osStoreName })} enabled.`
        : t`Sign-ins are kept in a passphrase-protected file on this computer because no system credential store is available here. Ask your administrator if you need a system credential store enabled.`;
    }

    return {
      kind: 'encrypted_file',
      tone: 'warning',
      icon: TriangleAlertIcon,
      title: t`Sign-ins are saved in an encrypted file instead of your system credential store`,
      detail,
      tipLabel: t`About encrypted file storage`,
      tipSummary: t`Your operating system's credential store isolates sign-ins better than a local file on disk.`,
      reason,
      policySummary,
      canUnlock: false,
      canSetUpVault: false,
    };
  }

  let detail: string;
  if (managed) {
    detail = trimmedContact
      ? t`Sign-ins are kept only in memory and will be cleared when this session stops. Your organization manages credential storage here. Contact ${ph({ email: trimmedContact })} for changes.`
      : t`Sign-ins are kept only in memory and will be cleared when this session stops. Your organization manages credential storage here. Ask your administrator for changes.`;
  } else if (canSetUpVault) {
    if (inSecurity) {
      if (canEnableOsStore) {
        detail = osStoreName
          ? t`Sign-ins are kept only in memory and will be cleared when this session stops. Use an encrypted vault below, or use ${ph({ store: osStoreName })} to save sign-ins safely.`
          : t`Sign-ins are kept only in memory and will be cleared when this session stops. Use an encrypted vault below, or use your system credential store to save sign-ins safely.`;
      } else {
        detail = osStoreName
          ? t`Sign-ins are kept only in memory and will be cleared when this session stops because ${ph({ store: osStoreName })} is not available here. Use an encrypted vault below, or ask your administrator to enable ${ph({ store: osStoreName })}.`
          : t`Sign-ins are kept only in memory and will be cleared when this session stops because no system credential store is available here. Use an encrypted vault below, or ask your administrator to enable a system credential store.`;
      }
    } else if (canEnableOsStore) {
      detail = osStoreName
        ? t`Sign-ins are kept only in memory and will be cleared when this session stops. Switch to an encrypted vault, or use ${ph({ store: osStoreName })} to save sign-ins safely.`
        : t`Sign-ins are kept only in memory and will be cleared when this session stops. Switch to an encrypted vault, or use your system credential store to save sign-ins safely.`;
    } else {
      detail = osStoreName
        ? t`Sign-ins are kept only in memory and will be cleared when this session stops because ${ph({ store: osStoreName })} is not available here. Switch to an encrypted vault, or ask your administrator to enable ${ph({ store: osStoreName })}.`
        : t`Sign-ins are kept only in memory and will be cleared when this session stops because no system credential store is available here. Switch to an encrypted vault, or ask your administrator to enable a system credential store.`;
    }
  } else if (canEnableOsStore) {
    detail = osStoreName
      ? t`Sign-ins are kept only in memory and will be cleared when this session stops. Use ${ph({ store: osStoreName })} to save sign-ins safely.`
      : t`Sign-ins are kept only in memory and will be cleared when this session stops. Use your system credential store to save sign-ins safely.`;
  } else if (osStoreName) {
    detail = trimmedContact
      ? t`Sign-ins are kept only in memory and will be cleared when this session stops because ${ph({ store: osStoreName })} is not available here. Contact ${ph({ email: trimmedContact })} to enable ${ph({ store: osStoreName })}.`
      : t`Sign-ins are kept only in memory and will be cleared when this session stops because ${ph({ store: osStoreName })} is not available here. Ask your administrator to enable ${ph({ store: osStoreName })}.`;
  } else {
    detail = trimmedContact
      ? t`Sign-ins are kept only in memory and will be cleared when this session stops because no system credential store is available here. Contact ${ph({ email: trimmedContact })} to enable a system credential store.`
      : t`Sign-ins are kept only in memory and will be cleared when this session stops because no system credential store is available here. Ask your administrator to enable a system credential store.`;
  }

  return {
    kind: 'memory',
    tone: 'warning',
    icon: TriangleAlertIcon,
    title: t`Sign-ins are kept only in memory for this session`,
    detail,
    tipLabel: t`About memory-only sign-in storage`,
    tipSummary: reason,
    policySummary,
    canUnlock: false,
    canSetUpVault,
  };
}

function PostureInfoTip({ copy }: { copy: PostureNoticeCopy }) {
  const showReason = Boolean(copy.reason && copy.reason !== copy.tipSummary);
  return (
    <InfoTip label={copy.tipLabel}>
      <div className="grid gap-1">
        <p>{copy.tipSummary}</p>
        {showReason ? <p className="opacity-85">{copy.reason}</p> : null}
        {copy.policySummary ? <p className="opacity-80">{copy.policySummary}</p> : null}
      </div>
    </InfoTip>
  );
}

/**
 * Router-aware button for navigating to Settings > Security, hidden when already
 * on that page or rendered outside a router context.
 */
function SecuritySettingsAction({
  onNavigate,
  size = 'sm',
  variant = 'outline',
}: {
  onNavigate?: () => void;
  size?: 'xs' | 'sm';
  variant?: 'outline' | 'ghost';
}) {
  const inRouter = useInRouterContext();
  if (!inRouter) return null;
  return (
    <SecuritySettingsRouterButton onNavigate={onNavigate} size={size} variant={variant} />
  );
}

function SecuritySettingsRouterButton({
  onNavigate,
  size,
  variant,
}: {
  onNavigate?: () => void;
  size: 'xs' | 'sm';
  variant: 'outline' | 'ghost';
}) {
  const location = useLocation();
  const navigate = useNavigate();
  if (location.pathname === '/settings/security') return null;
  return (
    <Button
      onClick={() => {
        onNavigate?.();
        void navigate('/settings/security');
      }}
      size={size}
      type="button"
      variant={variant}
    >
      {t`Security settings`}
    </Button>
  );
}

function postureHomeKey(
  posture: SecretStorePosture,
  isLocal: boolean,
  endpoint: string,
): string {
  const scope = (posture.home_scope || 'default').trim() || 'default';
  if (isLocal) return `local::${scope}`;
  const normalizedEndpoint = endpoint.trim().replace(/\/+$/, '');
  return `remote:${normalizedEndpoint}::${scope}`;
}

/**
 * Persistent top-of-app notice shown from first launch onward whenever sign-ins
 * are not protected by the operating system's credential store. Can be dismissed
 * per CLIO home and per storage state; returns automatically if the storage
 * state changes (including returning to a file store after the OS store worked).
 */
export function SecretStorePostureBanner() {
  const {
    credentialsReady,
    hasActiveConnection = true,
    isManagedConnection,
    settings,
  } = useConnectionSettings();
  const active = credentialsReady && hasActiveConnection;
  const postureQuery = useAuthPosture(active);
  const [vaultDialogMode, setVaultDialogMode] = useState<EncryptedVaultDialogMode | null>(null);
  const dismissedRaw = useSyncExternalStore(subscribeDismissedStates, readDismissedRaw, () => '');
  const dismissedStates = useMemo(() => parseDismissedStates(dismissedRaw), [dismissedRaw]);

  const posture = active ? postureQuery.data : undefined;
  const isLocal = connectionIsLocal(settings, isManagedConnection);
  const homeKey = posture ? postureHomeKey(posture, isLocal, settings.endpoint) : undefined;
  const currentState = posture ? postureBannerState(posture) : undefined;
  const effectivePolicy = useEffectivePolicy(
    active && Boolean(currentState) && currentState !== 'os_keyring',
  );
  const storedDismissedState = homeKey ? dismissedStates[homeKey] : undefined;

  // Clear any saved dismissal for this home once its storage state changes
  // (for example, after the OS store starts working, or switching from plain
  // file to locked/policy_blocked), so a later return to the old state alerts again.
  useEffect(() => {
    if (!homeKey || !currentState) return;
    if (!storedDismissedState || storedDismissedState === currentState) return;
    const latest = parseDismissedStates(readDismissedRaw());
    if (latest[homeKey] !== storedDismissedState) return;
    delete latest[homeKey];
    writeDismissedStates(latest);
  }, [currentState, homeKey, storedDismissedState]);

  if (!posture || !homeKey || !currentState) return null;
  if (storedDismissedState === currentState) return null;

  const copy = describePostureNotice(posture, {
    contactEmail: effectivePolicy.data?.envelope?.profile?.contact_email,
    isLocalConnection: isLocal,
    remotePlatform: settings.infrastructure?.route?.platform,
  });
  if (!copy) return null;

  const handleDismiss = () => {
    const latest = parseDismissedStates(readDismissedRaw());
    latest[homeKey] = currentState;
    writeDismissedStates(latest);
  };

  const hasPrimaryAction = copy.canUnlock || copy.canSetUpVault;

  return (
    <>
      <NoticeStrip
        actions={
          <>
            {copy.canUnlock ? (
              <Button
                onClick={() => setVaultDialogMode('unlock')}
                size="sm"
                type="button"
                variant="outline"
              >
                {t`Unlock`}
              </Button>
            ) : copy.canSetUpVault ? (
              <Button
                data-slot="posture-setup-vault-action"
                onClick={() => setVaultDialogMode('setup')}
                size="sm"
                type="button"
                variant="outline"
              >
                {t`Use an encrypted vault`}
              </Button>
            ) : null}
            <SecuritySettingsAction
              size="sm"
              variant={hasPrimaryAction ? 'ghost' : 'outline'}
            />
          </>
        }
        detail={copy.detail}
        dismissLabel={t`Dismiss notice`}
        icon={copy.icon}
        info={<PostureInfoTip copy={copy} />}
        label={copy.title}
        onDismiss={handleDismiss}
        slot="secret-store-posture-banner"
        title={copy.title}
        tone={copy.tone}
        wrapTitle
      />
      {vaultDialogMode ? (
        <EncryptedVaultDialog
          mode={vaultDialogMode}
          onOpenChange={(open) => {
            if (!open) setVaultDialogMode(null);
          }}
          open
        />
      ) : null}
    </>
  );
}

export interface SecretStorePostureNoticeProps {
  /** Override posture when the parent already fetched it. */
  posture?: SecretStorePosture;
  /** Override organization contact email for policy-blocked notices. */
  contactEmail?: string | null;
  /** Show the Security settings button (set false on Settings > Security itself). */
  showSettingsLink?: boolean;
  /** True when rendered inside Settings > Security so copy points to the control below. */
  inSecuritySettings?: boolean;
  /** Called right before navigating to Security settings (e.g. to close an enclosing dialog). */
  onOpenSettings?: () => void;
  className?: string;
}

/**
 * Shared inline persistent notice for every sign-in surface (storage accounts,
 * MCP/connector sign-ins, provider API keys, and Security settings). Renders
 * nothing when credentials are stored in an unlocked OS credential store.
 */
export function SecretStorePostureNotice({
  posture: postureProp,
  contactEmail,
  showSettingsLink = true,
  inSecuritySettings = false,
  onOpenSettings,
  className,
}: SecretStorePostureNoticeProps) {
  const { isManagedConnection, settings } = useConnectionSettings();
  const postureQuery = useAuthPosture(!postureProp);
  const effectivePolicy = useEffectivePolicy(contactEmail === undefined);
  const [vaultDialogMode, setVaultDialogMode] = useState<EncryptedVaultDialogMode | null>(null);

  const posture = postureProp ?? postureQuery.data;
  if (!posture) return null;

  const resolvedContact =
    contactEmail !== undefined
      ? contactEmail
      : effectivePolicy.data?.envelope?.profile?.contact_email;
  const copy = describePostureNotice(posture, {
    contactEmail: resolvedContact,
    isLocalConnection: connectionIsLocal(settings, isManagedConnection),
    remotePlatform: settings.infrastructure?.route?.platform,
    inSecuritySettings,
  });
  if (!copy) return null;

  const Icon = copy.icon;
  const isPlainFile = copy.kind === 'owner_file';
  const isCritical = copy.tone === 'critical';
  const showSetupAction = copy.canSetUpVault && !inSecuritySettings;
  const hasPrimaryAction = copy.canUnlock || showSetupAction;

  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-md border border-l-[3px] px-3 py-2.5 text-xs leading-relaxed',
        isPlainFile
          ? 'border-destructive/40 border-l-destructive bg-destructive/10 text-foreground'
          : isCritical
            ? 'border-destructive/35 border-l-destructive bg-destructive/[0.07] text-foreground'
            : 'border-warning/35 border-l-warning bg-warning/10 text-foreground',
        className,
      )}
      data-posture-kind={copy.kind}
      data-slot="secret-store-posture-notice"
      data-tone={copy.tone}
      role="alert"
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'mt-0.5 size-4 shrink-0',
          isCritical ? 'text-destructive' : 'text-warning',
        )}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <p
          className={cn(
            'min-w-0 text-pretty break-words',
            isCritical ? 'font-semibold text-destructive-text' : 'font-medium text-foreground',
          )}
        >
          <span>{copy.title}</span>
          <span className="ml-1.5 inline-flex align-middle">
            <PostureInfoTip copy={copy} />
          </span>
        </p>
        <p
          className={cn(
            'text-pretty break-words',
            isPlainFile ? 'text-foreground/90' : 'text-muted-foreground',
          )}
        >
          {copy.detail}
        </p>
        {hasPrimaryAction || showSettingsLink ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 empty:hidden">
            {copy.canUnlock ? (
              <Button
                onClick={() => setVaultDialogMode('unlock')}
                size="xs"
                type="button"
                variant="outline"
              >
                {t`Unlock`}
              </Button>
            ) : showSetupAction ? (
              <Button
                data-slot="posture-setup-vault-action"
                onClick={() => setVaultDialogMode('setup')}
                size="xs"
                type="button"
                variant="outline"
              >
                {t`Use an encrypted vault`}
              </Button>
            ) : null}
            {showSettingsLink ? (
              <SecuritySettingsAction
                onNavigate={onOpenSettings}
                size="xs"
                variant={hasPrimaryAction ? 'ghost' : 'outline'}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {vaultDialogMode ? (
        <EncryptedVaultDialog
          mode={vaultDialogMode}
          onOpenChange={(open) => {
            if (!open) setVaultDialogMode(null);
          }}
          open
        />
      ) : null}
    </div>
  );
}
