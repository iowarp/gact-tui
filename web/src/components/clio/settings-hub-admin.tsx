import { useQuery } from '@tanstack/react-query';
import { ServerIcon, ShieldCheckIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { useEffectivePolicy, useTelemetryStatus } from '@/hooks/use-policy-telemetry';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { AdjustIcon, RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ph, t } from '@lingui/core/macro';
import {
  classificationLabel,
  formatPolicyValue,
  identityModeLabel,
  organizationDisplayName,
  policyKeyLabel,
  policyKeyTechnicalHint,
  providerLabel,
  rolloutRingLabel,
  telemetrySignalLabel,
} from './policy-display-labels';
import { PolicyLockBadge } from './policy-lock-badge';
import { PolicyWizardDialog } from './policy-wizard-dialog';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { SettingsLoadError } from './settings-health-load-error';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';

/**
 * Settings › App › Organization Hub:
 * Admin-only view shown when connected to a CLIO Hub server. Hosts the
 * 5-step organization policy wizard & deployment pack exporter alongside
 * Hub enrollment and organization telemetry status.
 */
export function HubAdminSettings() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const effectivePolicy = useEffectivePolicy();
  const telemetryStatus = useTelemetryStatus();

  const [wizardOpen, setWizardOpen] = useState(false);
  const [reloading, setReloading] = useState(false);

  const policy = effectivePolicy.data;
  const status = telemetryStatus.data;
  const isHub = status?.deployment_mode === 'hub';

  const reportsQuery = useQuery({
    queryKey: queryKeys.key('org-reports', connectionScope(settings)),
    queryFn: ({ signal }) => repository.listOrgCaseReports(signal),
    enabled: isHub,
    retry: false,
    staleTime: 30_000,
  });

  const handleReload = async () => {
    setReloading(true);
    try {
      await repository.effectivePolicy({ reload: true });
      await Promise.all([
        effectivePolicy.refetch(),
        telemetryStatus.refetch(),
        reportsQuery.refetch(),
      ]);
      toast.success(t`Organization Hub status refreshed.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not refresh Hub status.`);
    } finally {
      setReloading(false);
    }
  };

  const heading = (
    <SettingsSectionHeading
      info={t`Configure organization-wide policies, build deployment packs for managed computers, and review Hub telemetry and support bundles.`}
      title={t`Organization Hub`}
    />
  );

  if (effectivePolicy.isPending && telemetryStatus.isPending) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {heading}
        <StateView kind="loading" size="row" title={t`Loading Organization Hub…`} />
      </div>
    );
  }

  if (effectivePolicy.isError && telemetryStatus.isError) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {heading}
        <SettingsLoadError
          error={effectivePolicy.error}
          noun="Organization Hub"
          onRetry={() => void handleReload()}
          retrying={reloading}
          title={t`Organization Hub status unavailable.`}
        />
      </div>
    );
  }

  if (!isHub) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {heading}
        <StateView
          detail={t`Organization policy configuration is only available when connected to a Hub server.`}
          kind="empty"
          size="row"
          title={t`Not connected to an Organization Hub`}
        />
      </div>
    );
  }

  const profile = policy?.envelope?.profile ?? null;
  const orgName = organizationDisplayName(profile);
  const lockedEntries = Object.entries(policy?.effective ?? {}).filter(([, entry]) => entry.locked);
  const allowedProviders = profile?.models?.allowed_providers ?? [];
  const signals = status?.signals ?? [];
  const reportCount = reportsQuery.data?.reports?.length ?? 0;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      {heading}

      {/* Hub Policy Builder Banner */}
      <div
        className={cn(
          'mb-4 flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4',
          SETTINGS_COLUMN,
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid min-w-0 gap-1">
            <StatusIndicator
              icon={<ServerIcon aria-hidden="true" className="size-3.5 text-primary" />}
              label={
                policy?.managed
                  ? t`Hub policy active for ${ph({ org: orgName })}`
                  : t`Organization Hub ready`
              }
              tone={policy?.managed ? 'success' : 'idle'}
            />
            <p className="text-xs text-muted-foreground">
              {policy?.managed
                ? t`${ph({ org: orgName })} policy (${ph({ ring: rolloutRingLabel(status?.rollout_ring ?? profile?.rollout?.ring_required) })})`
                : t`Use the policy wizard to configure organization defaults, preview what gets sent, and export deployment files for managed computers.`}
            </p>
            {profile?.contact_email ? (
              <p className="text-xs text-muted-foreground">
                {t`Administrator contact: ${ph({ email: profile.contact_email })}`}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              className="cursor-pointer"
              disabled={reloading}
              onClick={() => void handleReload()}
              size="sm"
              type="button"
              variant="outline"
            >
              <RefreshIcon aria-hidden="true" className="size-3.5" />
              {reloading ? t`Refreshing…` : t`Refresh`}
            </Button>
            <Button
              className="cursor-pointer"
              onClick={() => setWizardOpen(true)}
              size="sm"
              type="button"
            >
              <AdjustIcon aria-hidden="true" className="size-3.5" />
              {t`Configure policy`}
            </Button>
          </div>
        </div>
      </div>

      {/* Enrollment & Org Telemetry */}
      <SettingsGroupLabel
        info={t`Telemetry receiver address, data types accepted by this Hub, and privacy-cleaned support bundles submitted by enrolled computers.`}
      >
        {t`Enrollment and organization telemetry`}
      </SettingsGroupLabel>

      <SettingsRow
        description={t`Address where enrolled computers fetch policy updates and send summary-only operational telemetry.`}
        title={t`Hub address`}
      >
        <span className="max-w-full truncate font-mono text-xs text-muted-foreground">
          {status?.collector_url || settings.endpoint}
        </span>
      </SettingsRow>

      <SettingsRow
        description={t`Operational telemetry data types accepted by this Hub and how seats are identified.`}
        title={t`Data types and identity`}
      >
        <span className="text-sm text-foreground">
          {signals.length
            ? t`${ph({ signals: signals.map(telemetrySignalLabel).join(', ') })} (${ph({ mode: identityModeLabel(status?.identity_mode) })})`
            : identityModeLabel(status?.identity_mode)}
        </span>
      </SettingsRow>

      <SettingsRow
        description={t`Opt-in, privacy-cleaned support bundles received from enrolled computers.`}
        title={t`Received support bundles`}
      >
        <StatusIndicator
          icon={<ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />}
          label={
            reportsQuery.isPending
              ? t`Loading…`
              : t`${ph({ count: reportCount })} received`
          }
          tone={reportCount > 0 ? 'success' : 'idle'}
        />
      </SettingsRow>

      {/* Active Policy Overview */}
      {policy?.managed ? (
        <>
          <SettingsGroupLabel
            info={t`Summary of the organization policy currently loaded on this Hub.`}
          >
            {t`Published policy`}
          </SettingsGroupLabel>

          <SettingsRow
            description={t`Default data classification applied to new workspaces on enrolled computers.`}
            title={t`Workspace classification`}
          >
            <span className="text-sm text-foreground">
              {classificationLabel(profile?.workspace?.default_classification)}
            </span>
          </SettingsRow>

          <SettingsRow
            description={t`Model providers approved under this organization policy.`}
            title={t`Approved model providers`}
          >
            <span className="text-sm text-foreground">
              {allowedProviders.length
                ? allowedProviders.map(providerLabel).join(', ')
                : t`Any configured provider`}
            </span>
          </SettingsRow>

          {lockedEntries.length > 0 ? (
            <>
              <SettingsGroupLabel
                info={t`Settings locked by ${ph({ org: orgName })} on enrolled computers.`}
              >
                {t`Locked settings`}
              </SettingsGroupLabel>
              <p className={cn('mb-2 text-xs text-muted-foreground', SETTINGS_COLUMN)}>
                {t`Hover a lock badge for details.`}
              </p>
              {lockedEntries.map(([key, entry]) => (
                <SettingsRow
                  info={
                    <div className="grid gap-1">
                      <p>{policyKeyTechnicalHint(key)}</p>
                      {entry.reason ? <p>{entry.reason}</p> : null}
                    </div>
                  }
                  key={key}
                  note={
                    <PolicyLockBadge
                      contactEmail={profile?.contact_email}
                      organizationName={orgName}
                      reason={entry.reason}
                    />
                  }
                  title={policyKeyLabel(key)}
                >
                  <span className="text-sm text-foreground">
                    {formatPolicyValue(key, entry.value)}
                  </span>
                </SettingsRow>
              ))}
            </>
          ) : null}
        </>
      ) : null}

      <PolicyWizardDialog
        initialProfile={profile}
        onOpenChange={setWizardOpen}
        open={wizardOpen}
      />
    </div>
  );
}
