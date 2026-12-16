import type { SecretStorePosture } from '@clio/core/v3';
import { LockIcon, ShieldAlertIcon, TriangleAlertIcon } from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuthPosture } from '@/hooks/use-auth-posture';
import { useEffectivePolicy } from '@/hooks/use-policy-telemetry';
import {
  defaultBackendExplanation,
  formatSecretStorageMode,
  formatSecretStoreDetail,
  isNonOsSecretStore,
} from '@/lib/credential-location';
import { cn } from '@/lib/utils';
import { useConnectionSettings } from '@/providers/connection-provider';
import { VaultUnlockSheet } from './credential-location-row';
import { InfoTip } from './info-tip';
import { NoticeStrip, type NoticeStripTone } from './notice-strip';
import { ph, t } from '@lingui/core/macro';

type PostureNoticeKind = 'owner_file' | 'policy_blocked' | 'locked' | 'encrypted_file' | 'memory';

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
}

function describePostureNotice(
  posture: SecretStorePosture,
  contactEmail?: string | null,
): PostureNoticeCopy | null {
  if (!isNonOsSecretStore(posture)) return null;

  const trimmedContact = (contactEmail ?? '').trim();
  const reason =
    formatSecretStoreDetail(posture.host_reason, posture.active_backend) ??
    defaultBackendExplanation(posture.active_backend);
  const policyMode = formatSecretStorageMode(posture.policy_mode);
  const policySummary = posture.policy_locked
    ? t`Storage policy: ${ph({ policy: policyMode })} (managed by your organization).`
    : t`Storage policy: ${ph({ policy: policyMode })}.`;

  if (posture.active_backend === 'policy_blocked') {
    return {
      kind: 'policy_blocked',
      tone: 'critical',
      icon: ShieldAlertIcon,
      title: t`An organization setting blocks sign-in storage`,
      detail: trimmedContact
        ? t`Your organization's policy requires a system credential store, and none is available on this computer. Contact ${ph({ email: trimmedContact })} to enable a system credential store or update this policy.`
        : t`Your organization's policy requires a system credential store, and none is available on this computer. Ask your IT team to enable a system credential store or update this policy.`,
      tipLabel: t`About blocked sign-in storage`,
      tipSummary: reason,
      policySummary,
      canUnlock: false,
    };
  }

  if (posture.locked) {
    return {
      kind: 'locked',
      tone: 'warning',
      icon: LockIcon,
      title: t`Your sign-in vault is locked`,
      detail: t`Sign-ins are kept in a passphrase-protected file instead of your system credential store, and the vault is locked. Unlock it to use or save sign-ins for this session, or enable your system credential store in Security settings.`,
      tipLabel: t`About the locked sign-in vault`,
      tipSummary: t`A local vault file offers less protection than your operating system's credential store, and saved accounts and API keys cannot be read or saved until you unlock it.`,
      reason,
      policySummary,
      canUnlock: true,
    };
  }

  if (posture.active_backend === 'owner_file') {
    return {
      kind: 'owner_file',
      tone: 'critical',
      icon: ShieldAlertIcon,
      title: t`Sign-ins are saved in an unencrypted file`,
      detail: t`No system credential store is available, so saved accounts and API keys are kept in a plain file that other programs on your account could read. Enable Windows Credential Manager, macOS Keychain, or Linux Secret Service, or switch to an encrypted vault in Security settings.`,
      tipLabel: t`About unencrypted file storage`,
      tipSummary: t`Your operating system's credential store protects sign-ins with system-managed encryption and access checks, while a plain file stays readable on disk.`,
      reason,
      policySummary,
      canUnlock: false,
    };
  }

  if (posture.active_backend === 'encrypted_file') {
    return {
      kind: 'encrypted_file',
      tone: 'warning',
      icon: TriangleAlertIcon,
      title: t`Sign-ins are saved in an encrypted file instead of your system credential store`,
      detail: t`No system credential store is active, so saved accounts and API keys are kept in a passphrase-protected file on this computer, which is less protected from other software on your account. Enable Windows Credential Manager, macOS Keychain, or Linux Secret Service, then move saved credentials in Security settings.`,
      tipLabel: t`About encrypted file storage`,
      tipSummary: t`Your operating system's credential store isolates sign-ins better than a local file on disk.`,
      reason,
      policySummary,
      canUnlock: false,
    };
  }

  return {
    kind: 'memory',
    tone: 'warning',
    icon: TriangleAlertIcon,
    title: t`Sign-ins are kept only in memory for this session`,
    detail: t`No system credential store is active, so saved accounts and API keys will be cleared when this session stops. Enable your system credential store in Security settings to save sign-ins safely.`,
    tipLabel: t`About memory-only sign-in storage`,
    tipSummary: reason,
    policySummary,
    canUnlock: false,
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

/**
 * Persistent top-of-app notice shown from first launch onward whenever sign-ins
 * are not protected by the operating system's credential store. Never dismissible:
 * it clears only when the service switches to an unlocked OS credential store.
 */
export function SecretStorePostureBanner() {
  const { credentialsReady } = useConnectionSettings();
  const postureQuery = useAuthPosture(credentialsReady);
  const effectivePolicy = useEffectivePolicy(credentialsReady);
  const [unlockOpen, setUnlockOpen] = useState(false);

  if (!credentialsReady || !postureQuery.data) return null;
  const copy = describePostureNotice(
    postureQuery.data,
    effectivePolicy.data?.envelope?.profile?.contact_email,
  );
  if (!copy) return null;

  return (
    <>
      <NoticeStrip
        actions={
          <>
            {copy.canUnlock ? (
              <Button
                onClick={() => setUnlockOpen(true)}
                size="sm"
                type="button"
                variant="outline"
              >
                {t`Unlock`}
              </Button>
            ) : null}
            <SecuritySettingsAction
              size="sm"
              variant={copy.canUnlock ? 'ghost' : 'outline'}
            />
          </>
        }
        detail={copy.detail}
        icon={copy.icon}
        info={<PostureInfoTip copy={copy} />}
        label={copy.title}
        slot="secret-store-posture-banner"
        title={copy.title}
        tone={copy.tone}
        wrapTitle
      />
      {unlockOpen ? <VaultUnlockSheet open={unlockOpen} onOpenChange={setUnlockOpen} /> : null}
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
  onOpenSettings,
  className,
}: SecretStorePostureNoticeProps) {
  const postureQuery = useAuthPosture(!postureProp);
  const effectivePolicy = useEffectivePolicy(contactEmail === undefined);
  const [unlockOpen, setUnlockOpen] = useState(false);

  const posture = postureProp ?? postureQuery.data;
  if (!posture) return null;

  const resolvedContact =
    contactEmail !== undefined
      ? contactEmail
      : effectivePolicy.data?.envelope?.profile?.contact_email;
  const copy = describePostureNotice(posture, resolvedContact);
  if (!copy) return null;

  const Icon = copy.icon;
  const isPlainFile = copy.kind === 'owner_file';
  const isCritical = copy.tone === 'critical';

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
        {copy.canUnlock || showSettingsLink ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 empty:hidden">
            {copy.canUnlock ? (
              <Button
                onClick={() => setUnlockOpen(true)}
                size="xs"
                type="button"
                variant="outline"
              >
                {t`Unlock`}
              </Button>
            ) : null}
            {showSettingsLink ? (
              <SecuritySettingsAction
                onNavigate={onOpenSettings}
                size="xs"
                variant={copy.canUnlock ? 'ghost' : 'outline'}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {unlockOpen ? <VaultUnlockSheet open={unlockOpen} onOpenChange={setUnlockOpen} /> : null}
    </div>
  );
}
