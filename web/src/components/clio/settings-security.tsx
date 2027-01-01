import { useState } from 'react';
import { LockIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import {
  useAuthPosture,
  useLockAuthVault,
  useMigrateAuthSecrets,
} from '@/hooks/use-auth-posture';
import { useEffectivePolicy } from '@/hooks/use-policy-telemetry';
import {
  formatSecretStorageMode,
  postureToCredentialLocation,
} from '@/lib/credential-location';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { CredentialLocationRow } from './credential-location-row';
import { EncryptedVaultDialog } from './encrypted-vault-dialog';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { AuthDelegationsSection } from './auth-delegations-panel';
import { organizationDisplayName } from './policy-display-labels';
import { PolicyLockBadge } from './policy-lock-badge';
import { StateView } from '@clio/view-kit/react/state-view';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { plural, t } from '@lingui/core/macro';

/**
 * Settings > Security: service-wide credential storage posture, encrypted
 * vault lock/unlock controls, organization secret-storage policies, and
 * legacy credential file migration.
 */
export function SecuritySettings() {
  const postureQuery = useAuthPosture();
  const effectivePolicy = useEffectivePolicy();
  const lockVault = useLockAuthVault();
  const migrate = useMigrateAuthSecrets();
  const [migrationNote, setMigrationNote] = useState<string | null>(null);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [vaultDialog, setVaultDialog] = useState<'setup' | 'turn-off' | null>(null);

  const posture = postureQuery.data;
  const effective = effectivePolicy.data?.effective ?? {};
  const policyProfile = effectivePolicy.data?.envelope?.profile;
  const orgName = organizationDisplayName(policyProfile);
  const contactEmail = policyProfile?.contact_email;

  const modeEntry = effective['secrets.mode'];
  const forbidPlaintextEntry = effective['secrets.forbid_plaintext_file_fallback'];
  const allowEnvEntry = effective['secrets.allow_env_credential_seeding'];
  const requireRevokeEntry = effective['secrets.require_revoke_on_signout'];

  const postureLocation = posture ? postureToCredentialLocation(posture) : undefined;
  const canLockVault =
    posture?.active_backend === 'encrypted_file' && !posture.locked;
  const canSetUpVault = Boolean(
    posture?.can_set_up_encrypted_vault && !posture.policy_locked && !posture.locked,
  );
  const migrationDisabledReason = !posture
    ? null
    : posture.active_backend === 'policy_blocked'
      ? t`Credential storage is blocked by your organization's policy.`
      : posture.locked
        ? t`Unlock the credential vault before migrating saved credentials.`
        : null;
  const migrationDisabled = migrate.isPending || !posture || migrationDisabledReason !== null;

  const runMigration = () => {
    setMigrationNote(null);
    setMigrationError(null);
    migrate.mutate(undefined, {
      onSuccess: (result) => {
        if (result.total_migrated > 0) {
          setMigrationNote(
            plural(result.total_migrated, {
              one: 'Moved # saved credential into the active store.',
              other: 'Moved # saved credentials into the active store.',
            }),
          );
        } else {
          setMigrationNote(t`No legacy credential files needed to be moved.`);
        }
      },
      onError: (error) => {
        setMigrationError(
          error instanceof Error ? error.message : t`Could not migrate saved credentials.`,
        );
      },
    });
  };

  return (
    <div className="flex min-w-0 flex-col pb-6" data-slot="security-settings">
      <SettingsSectionHeading
        info={t`Where credentials are stored on this device, whether an encrypted vault is locked, and which storage rules your organization enforces.`}
        title={t`Security`}
      />

      {postureQuery.isPending && !posture ? (
        <div className={SETTINGS_COLUMN}>
          <StateView kind="loading" size="row" title={t`Checking credential storage…`} />
        </div>
      ) : postureQuery.error && !posture ? (
        <div className={SETTINGS_COLUMN}>
          <StateView
            action={{ label: t`Retry`, onClick: () => void postureQuery.refetch() }}
            kind="error"
            size="row"
            title={t`Credential storage status could not be loaded.`}
          />
        </div>
      ) : posture && postureLocation ? (
        <div className="grid min-w-0 gap-1">
          <SettingsGroupLabel className="mt-2">{t`Credential storage`}</SettingsGroupLabel>

          <SettingsRow
            description={t`Sign-in tokens, provider API keys, and connected service credentials use this store.`}
            title={t`Active store`}
          >
            <CredentialLocationRow
              location={postureLocation}
              showPolicyNotice={false}
              trailingAction={
                canLockVault ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={lockVault.isPending}
                    onClick={() => lockVault.mutate()}
                  >
                    <LockIcon aria-hidden="true" className="size-3" />
                    {lockVault.isPending ? t`Locking…` : t`Lock vault`}
                  </Button>
                ) : null
              }
            />
          </SettingsRow>

          <div className={SETTINGS_COLUMN}>
            <SecretStorePostureNotice
              className="my-2"
              contactEmail={contactEmail}
              inSecuritySettings
              posture={posture}
              showSettingsLink={false}
            />
          </div>

          {canSetUpVault ? (
            <SettingsRow
              description={t`Protect saved sign-ins on this computer with a passphrase instead of storing them in a plain file.`}
              title={t`Encrypted vault`}
            >
              <Button
                data-slot="setup-encrypted-vault-button"
                onClick={() => setVaultDialog('setup')}
                size="sm"
                type="button"
                variant="outline"
              >
                <LockIcon aria-hidden="true" className="size-3.5" />
                {t`Use an encrypted vault`}
              </Button>
            </SettingsRow>
          ) : posture.can_turn_off_encrypted_vault ? (
            <SettingsRow
              description={
                posture.locked
                  ? t`Unlock the vault to turn it off.`
                  : t`Saved sign-ins on this computer are protected with a passphrase.`
              }
              title={t`Encrypted vault`}
            >
              <Button
                data-slot="turn-off-encrypted-vault-button"
                disabled={posture.locked}
                onClick={() => setVaultDialog('turn-off')}
                size="sm"
                type="button"
                variant="outline"
              >
                {t`Turn off…`}
              </Button>
            </SettingsRow>
          ) : null}

          <SettingsRow
            description={t`Controls which credential stores are allowed on this device.`}
            note={
              posture.policy_locked || modeEntry?.locked ? (
                <PolicyLockBadge
                  contactEmail={contactEmail}
                  organizationName={orgName}
                  reason={modeEntry?.reason}
                />
              ) : undefined
            }
            title={t`Storage policy`}
          >
            <span className="text-sm text-foreground">
              {formatSecretStorageMode(posture.policy_mode)}
            </span>
          </SettingsRow>

          {forbidPlaintextEntry?.locked ? (
            <SettingsRow
              description={t`Whether an unencrypted file may be used when no system credential store is available.`}
              note={
                <PolicyLockBadge
                  contactEmail={contactEmail}
                  organizationName={orgName}
                  reason={forbidPlaintextEntry.reason}
                />
              }
              title={t`Plaintext file fallback`}
            >
              <span className="text-sm text-foreground">
                {forbidPlaintextEntry.value ? t`Blocked` : t`Allowed`}
              </span>
            </SettingsRow>
          ) : null}

          {allowEnvEntry?.locked ? (
            <SettingsRow
              description={t`Whether sign-in tokens may be read from process environment variables.`}
              note={
                <PolicyLockBadge
                  contactEmail={contactEmail}
                  organizationName={orgName}
                  reason={allowEnvEntry.reason}
                />
              }
              title={t`Environment credentials`}
            >
              <span className="text-sm text-foreground">
                {allowEnvEntry.value ? t`Allowed` : t`Blocked`}
              </span>
            </SettingsRow>
          ) : null}

          {requireRevokeEntry?.locked ? (
            <SettingsRow
              description={t`Whether signing out attempts to revoke tokens with the provider as well as clearing them locally.`}
              note={
                <PolicyLockBadge
                  contactEmail={contactEmail}
                  organizationName={orgName}
                  reason={requireRevokeEntry.reason}
                />
              }
              title={t`Revoke access on sign out`}
            >
              <span className="text-sm text-foreground">
                {requireRevokeEntry.value ? t`Required` : t`Optional`}
              </span>
            </SettingsRow>
          ) : null}

          <AuthDelegationsSection showPolicyRows />

          <SettingsGroupLabel className="mt-6">{t`Maintenance`}</SettingsGroupLabel>

          <SettingsRow
            description={t`Move credentials saved by earlier versions into the active credential store and remove the legacy files.`}
            error={migrationError ?? undefined}
            note={migrationNote ?? undefined}
            title={t`Legacy credential files`}
          >
            {migrationDisabledReason ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex" data-slot="migrate-disabled-trigger" tabIndex={0}>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={migrationDisabled}
                      onClick={runMigration}
                      className="pointer-events-none"
                    >
                      {migrate.isPending ? t`Migrating…` : t`Migrate saved credentials`}
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{migrationDisabledReason}</TooltipContent>
              </Tooltip>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={migrationDisabled}
                onClick={runMigration}
              >
                {migrate.isPending ? t`Migrating…` : t`Migrate saved credentials`}
              </Button>
            )}
          </SettingsRow>
        </div>
      ) : null}

      {vaultDialog ? (
        <EncryptedVaultDialog
          mode={vaultDialog}
          onOpenChange={(open) => {
            if (!open) setVaultDialog(null);
          }}
          open
        />
      ) : null}
    </div>
  );
}
