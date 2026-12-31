import type { CredentialLocationInfo, RevocationOutcome } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLinkIcon, ShieldAlertIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { Switch } from '@/components/ui/switch';
import { useEffectivePolicy } from '@/hooks/use-policy-telemetry';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import {
  credentialLocationPhrase,
  credentialLocationTone,
  defaultBackendExplanation,
  externalCliCredentialsPath,
  formatRevocationOutcome,
  formatSecretStoreDetail,
  swarmPhrase,
} from '@/lib/credential-location';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { EncryptedVaultDialog } from './encrypted-vault-dialog';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { ph, t } from '@lingui/core/macro';

/**
 * Unlock dialog for CLIO's passphrase-protected encrypted credential vault
 * (including the Forgot passphrase reset path). Delegates to the shared
 * `EncryptedVaultDialog`.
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
  return (
    <EncryptedVaultDialog
      mode="unlock"
      onComplete={onUnlocked}
      onOpenChange={onOpenChange}
      open={open}
    />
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
  /** Canonical provider identifier enabling the inline swarm sharing toggle when allowed. */
  providerId?: string;
  /** Plain-words provider display name used in swarm hover copy and toggle label. */
  providerName?: string;
  /** Render the second compact "On other machines" row when swarm metadata is present. Defaults to true. */
  showSwarm?: boolean;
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
  providerId,
  providerName,
  showSwarm = true,
  className,
}: CredentialLocationRowProps) {
  const [unlockOpen, setUnlockOpen] = useState(false);
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);

  const toggleSwarm = useMutation({
    mutationFn: (enabled: boolean) => {
      if (!providerId) {
        return Promise.reject(new Error('Missing provider id'));
      }
      return repository.setProviderSwarm(providerId, { enabled });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('providers', settings.endpoint),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.providerCatalog(settings.endpoint, scope),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.languageModelConfiguration(settings.endpoint, scope),
      });
      void queryClient.invalidateQueries({
        queryKey: ['connected-storage', scope],
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('auth-credentials', settings.endpoint),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('mcp-servers', settings.endpoint),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('mcp-configurations', settings.endpoint),
      });
    },
    onError: (error) => {
      toast.error(
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : t`Could not update sharing for this sign-in.`,
      );
    },
  });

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
  const swarmInfo =
    showSwarm !== false && authenticated !== false ? location.swarm : undefined;
  const swarmCopy = swarmInfo ? swarmPhrase(swarmInfo, { providerName }) : undefined;
  const canToggleSwarm = Boolean(providerId && swarmInfo?.can_toggle);
  const swarmToggleLabel = providerName
    ? t`Use ${ph({ provider: providerName })} on other machines`
    : t`Use this sign-in on other machines`;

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

      {swarmInfo && swarmCopy ? (
        <div
          data-slot="credential-swarm-row"
          data-swarm-state={swarmInfo.state}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-muted-foreground">{t`On other machines`}</span>
            <StatusIndicator
              className="whitespace-normal [&>span:last-child]:overflow-visible [&>span:last-child]:whitespace-normal"
              tone={swarmCopy.tone}
              label={swarmCopy.line}
            />
            <InfoTip label={t`About using this on other machines`}>
              <p>{swarmCopy.hover}</p>
            </InfoTip>
          </div>
          {canToggleSwarm ? (
            <div className="flex shrink-0 items-center">
              <Switch
                aria-label={swarmToggleLabel}
                checked={swarmInfo.enabled}
                disabled={toggleSwarm.isPending}
                onCheckedChange={(checked) => toggleSwarm.mutate(checked)}
                size="sm"
              />
            </div>
          ) : null}
        </div>
      ) : null}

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
