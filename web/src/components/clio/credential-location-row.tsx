import type { CredentialLocationInfo, RevocationOutcome } from '@clio/core/v3';
import { ExternalLinkIcon, LockIcon, ShieldAlertIcon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUnlockAuthVault } from '@/hooks/use-auth-posture';
import { useEffectivePolicy } from '@/hooks/use-policy-telemetry';
import {
  credentialLocationPhrase,
  credentialLocationTone,
  defaultBackendExplanation,
  externalCliCredentialsPath,
  formatRevocationOutcome,
  formatSecretStoreDetail,
} from '@/lib/credential-location';
import { cn } from '@/lib/utils';
import { InfoTip } from './info-tip';
import { DialogFrame } from './primitives/dialog-frame';
import { StatusIndicator } from './primitives/status-indicator';
import { ph, t } from '@lingui/core/macro';

function unlockErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  if (lower.includes('401') || lower.includes('invalid') || lower.includes('passphrase')) {
    return t`That passphrase did not unlock the vault. Check it and try again.`;
  }
  if (lower.includes('409') || lower.includes('policy')) {
    return t`Your organization's policy blocks unlocking the encrypted vault on this device.`;
  }
  return raw || t`Could not unlock the credential vault.`;
}

/**
 * Unlock sheet (centered dialog on desktop, bottom sheet below 600 px) for
 * CLIO's passphrase-protected encrypted credential vault. Mounted only while
 * open so closed rows carry zero dialog overhead.
 */
export function VaultUnlockSheet({
  open,
  onOpenChange,
  onUnlocked,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnlocked?: () => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const unlock = useUnlockAuthVault();

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setPassphrase('');
      setErrorText(null);
      unlock.reset();
    }
    onOpenChange(nextOpen);
  };

  const submit = () => {
    const trimmed = passphrase;
    if (!trimmed) {
      setErrorText(t`Enter your vault passphrase.`);
      return;
    }
    setErrorText(null);
    unlock.mutate(trimmed, {
      onSuccess: () => {
        setPassphrase('');
        setErrorText(null);
        onOpenChange(false);
        onUnlocked?.();
      },
      onError: (error) => {
        setErrorText(unlockErrorMessage(error));
      },
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  return (
    <DialogFrame
      open={open}
      onOpenChange={handleClose}
      icon={<LockIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
      title={t`Unlock credential vault`}
      description={t`Enter your vault passphrase to read and save credentials for this session.`}
      bodyInset="title"
      confirm={{
        label: t`Unlock vault`,
        pendingLabel: t`Unlocking…`,
        pending: unlock.isPending,
        disabled: !passphrase,
        onConfirm: submit,
      }}
      cancelLabel={t`Cancel`}
    >
      <form className="grid gap-3" onSubmit={handleSubmit}>
        <div className="grid gap-1.5">
          <Label htmlFor="clio-vault-passphrase">{t`Vault passphrase`}</Label>
          <Input
            id="clio-vault-passphrase"
            type="password"
            autoComplete="current-password"
            data-initial-focus=""
            value={passphrase}
            disabled={unlock.isPending}
            placeholder={t`Enter passphrase`}
            onChange={(event) => {
              setPassphrase(event.target.value);
              if (errorText) setErrorText(null);
            }}
          />
        </div>
        {errorText ? (
          <p role="alert" className="text-xs leading-relaxed text-destructive">
            {errorText}
          </p>
        ) : null}
      </form>
    </DialogFrame>
  );
}

/**
 * Plain-words notice shown whenever organization policy blocks credential
 * storage on this machine. Flat border-accent surface; no pills or badges.
 */
export function PolicyBlockedCredentialNotice({
  detail,
  contactEmail,
  className,
}: {
  detail?: string;
  contactEmail?: string | null;
  className?: string;
}) {
  const effectivePolicy = useEffectivePolicy();
  const resolvedContact = (
    contactEmail ??
    effectivePolicy.data?.envelope?.profile?.contact_email ??
    ''
  ).trim();
  const reason =
    (detail && formatSecretStoreDetail(detail, 'policy_blocked')) ||
    defaultBackendExplanation('policy_blocked');
  const nextStep = resolvedContact
    ? t`Contact ${ph({ email: resolvedContact })} to install a system credential store, or to change this policy.`
    : t`Ask your IT team to install a system credential store, or to change this policy.`;
  return (
    <div
      role="status"
      data-slot="credential-policy-blocked-notice"
      className={cn(
        'flex items-start gap-2.5 border-l-2 border-destructive/70 bg-destructive/[0.04] px-3 py-2 text-xs leading-relaxed text-foreground',
        className,
      )}
    >
      <ShieldAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-foreground">{t`Credential storage is blocked by your organization's policy`}</p>
        <p className="text-muted-foreground">{reason}</p>
        <p className="text-muted-foreground">{nextStep}</p>
      </div>
    </div>
  );
}

export interface CredentialLocationRowProps {
  location: CredentialLocationInfo | undefined;
  /**
   * Whether a credential is currently active/stored for this subject.
   * When `false`, renders unauthenticated phrasing with no check mark.
   * Omit for service-wide posture rows (e.g. Settings -> Security).
   */
  authenticated?: boolean;
  /** Optional leading label (e.g. "Credential storage"). Omit in compact rows where context already names it. */
  label?: string;
  /** Render the expanded policy-blocked notice inline beneath the row when policy blocks storage. */
  showPolicyNotice?: boolean;
  /** Extra trailing action (e.g. Lock button in Settings > Security). */
  trailingAction?: React.ReactNode;
  className?: string;
}

/**
 * Self-contained credential provenance row shared across connected sources,
 * Providers, MCP connection details, Relay settings, and Settings -> Security.
 *
 * Uses one plain-words status line (`StatusIndicator`), an accessible hover/keyboard
 * explanation (`InfoTip`, never a native `title=`), an inline Unlock control that
 * opens `VaultUnlockSheet` when an encrypted vault is locked, and a plain-words
 * notice when organization policy blocks storage.
 */
export function CredentialLocationRow({
  location,
  authenticated,
  label,
  showPolicyNotice = true,
  trailingAction,
  className,
}: CredentialLocationRowProps) {
  const [unlockOpen, setUnlockOpen] = useState(false);

  if (!location) return null;

  const phrase = credentialLocationPhrase(location, { authenticated });
  const tone = credentialLocationTone(location, { authenticated });
  const formattedDetail = formatSecretStoreDetail(location.detail, location.backend);
  const externalCliPath = externalCliCredentialsPath(location);
  const detailText =
    formattedDetail ??
    (location.backend === 'environment' && location.scope
      ? formatSecretStoreDetail(location.scope, 'environment')
      : undefined) ??
    defaultBackendExplanation(location.backend);
  const isPolicyBlocked = location.backend === 'policy_blocked';
  const showInlinePolicyDetail = !isPolicyBlocked && location.policy_locked && Boolean(formattedDetail);
  const showUnlock = location.locked && location.backend === 'encrypted_file';

  return (
    <div
      data-slot="credential-location-row"
      data-credential-backend={location.backend}
      data-credential-authenticated={
        authenticated === undefined ? undefined : String(authenticated)
      }
      data-credential-locked={location.locked ? 'true' : undefined}
      className={cn('grid gap-2', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {label ? <span className="text-muted-foreground">{label}</span> : null}
          <StatusIndicator
            className="whitespace-normal [&>span:last-child]:overflow-visible [&>span:last-child]:whitespace-normal"
            tone={tone}
            label={phrase}
          />
          <InfoTip label={t`About credential storage`}>
            <div className="grid gap-1">
              <p>{detailText}</p>
              {externalCliPath ? (
                <p className="[overflow-wrap:anywhere] opacity-80">
                  {t`Credentials file: ${ph({ path: externalCliPath })}`}
                </p>
              ) : null}
              {location.policy_locked ? (
                <p className="opacity-80">
                  {t`Managed by your organization's policy.`}
                </p>
              ) : null}
            </div>
          </InfoTip>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {showUnlock ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setUnlockOpen(true)}
            >
              {t`Unlock`}
            </Button>
          ) : null}
          {trailingAction}
        </div>
      </div>

      {isPolicyBlocked && showPolicyNotice ? (
        <PolicyBlockedCredentialNotice detail={location.detail} />
      ) : null}

      {showInlinePolicyDetail ? (
        <p data-slot="credential-policy-detail" className="text-xs text-muted-foreground">
          {formattedDetail}
        </p>
      ) : null}

      {unlockOpen ? (
        <VaultUnlockSheet open={unlockOpen} onOpenChange={setUnlockOpen} />
      ) : null}
    </div>
  );
}

/** Plain-words sign-out revocation outcome notice for connected accounts. */
export function RevocationOutcomeNotice({
  outcomes,
  className,
}: {
  outcomes: RevocationOutcome[];
  className?: string;
}) {
  if (outcomes.length === 0) return null;
  const primary = outcomes[0];
  const needsRemoteFollowUp = primary.status !== 'revoked';
  return (
    <div
      role="status"
      data-slot="revocation-outcome-notice"
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 border-l-2 px-3 py-2 text-xs leading-relaxed',
        needsRemoteFollowUp
          ? 'border-warning/70 bg-warning/[0.04] text-foreground'
          : 'border-border bg-muted/30 text-muted-foreground',
        className,
      )}
    >
      <span className="min-w-0 flex-1">{formatRevocationOutcome(primary)}</span>
      {primary.manage_url ? (
        <a
          href={primary.manage_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
        >
          {t`Manage account access`}
          <ExternalLinkIcon aria-hidden="true" className="size-3" />
        </a>
      ) : null}
    </div>
  );
}
