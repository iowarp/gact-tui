import {
  ActivityIcon,
  AlertTriangleIcon,
  ClockIcon,
  DatabaseIcon,
  GlobeIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  UploadIcon,
  UsersIcon,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import {
  useEffectivePolicy,
  useFlushTelemetrySpool,
  useTelemetryStatus,
} from '@/hooks/use-policy-telemetry';
import { useRepository } from '@/hooks/use-repository';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { ph, t } from '@lingui/core/macro';
import { INFRA_WRAPPED_TEXT, InfraList, InfraRow, type InfraStatus } from './infrastructure-row';
import { InfraTabActions } from './infrastructure-tab-actions';
import {
  collectorSourceLabel,
  formatBytes,
  formatPolicyValue,
  organizationDisplayName,
  policyKeyLabel,
  policyKeyTechnicalHint,
  telemetrySignalLabel,
} from './policy-display-labels';
import { PolicyLockBadge } from './policy-lock-badge';
import { PolicyNotices } from './policy-notices';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';

function identityModePlainSentence(mode: string | null | undefined): string {
  switch (mode) {
    case 'pseudonymous_cohort':
      return t`You are counted under your team, not by name.`;
    case 'attributed':
      return t`Your organization can see which person sent it.`;
    case 'anonymous':
    default:
      return t`Your identity is not attached to telemetry batches.`;
  }
}

function identityModeShortValue(mode: string | null | undefined): string {
  switch (mode) {
    case 'pseudonymous_cohort':
      return t`Your team`;
    case 'attributed':
      return t`Named person`;
    case 'anonymous':
    default:
      return t`No one`;
  }
}

function formatExportTimestamp(iso: string | null | undefined): string {
  if (!iso) return t`None yet`;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  try {
    return new Date(parsed).toLocaleString();
  } catch {
    return iso;
  }
}

/**
 * Infrastructure › Telemetry ("This CLIO" single-user telemetry view):
 * Shows in plain words whether telemetry is on, where it is sent, who configured it
 * (managed policy + locked, or not managed), what kinds of data leave and what is
 * stripped, and recent send status with the exporter's own error text.
 * Strictly read-only when managed by an organization.
 */
export function InfrastructureTelemetry() {
  const repository = useRepository();
  const effectivePolicy = useEffectivePolicy();
  const telemetryStatus = useTelemetryStatus();
  const flushMutation = useFlushTelemetrySpool();
  const [reloading, setReloading] = useState(false);

  const policy = effectivePolicy.data;
  const status = telemetryStatus.data;
  const profile = policy?.envelope?.profile ?? null;
  const isManaged = Boolean(policy?.managed);
  const orgName = organizationDisplayName(profile);
  const lockedEntries = isManaged
    ? Object.entries(policy?.effective ?? {}).filter(([, entry]) => entry.locked)
    : [];

  const handleReload = async () => {
    setReloading(true);
    try {
      await repository.effectivePolicy({ reload: true });
      await Promise.all([effectivePolicy.refetch(), telemetryStatus.refetch()]);
      toast.success(t`Telemetry status refreshed.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not refresh telemetry status.`);
    } finally {
      setReloading(false);
    }
  };

  const handleFlush = async () => {
    try {
      const result = await flushMutation.mutateAsync();
      if (!result.enabled) {
        toast.info(t`Telemetry is off; nothing waiting to send.`);
      } else {
        toast.success(
          t`Sent waiting telemetry batches: ${ph({ exported: result.exported })} sent, ${ph({ drained: result.drained_from_spool })} cleared from disk.`,
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t`Could not send queued telemetry batches.`,
      );
    }
  };

  const tabActions = (
    <InfraTabActions>
      <IconButton
        aria-busy={reloading || undefined}
        disabled={reloading}
        icon={<RefreshIcon className={cn(reloading && 'motion-safe:animate-spin')} />}
        label={t`Refresh`}
        onClick={() => void handleReload()}
      />
    </InfraTabActions>
  );

  if (effectivePolicy.isPending && telemetryStatus.isPending) {
    return (
      <>
        {tabActions}
        <StateView kind="loading" size="row" title={t`Checking telemetry status…`} />
      </>
    );
  }

  if (effectivePolicy.isError && telemetryStatus.isError) {
    return (
      <>
        {tabActions}
        <StateView
          action={{ label: t`Retry`, onClick: () => void handleReload() }}
          className="mt-4 rounded-md border"
          detail={effectivePolicy.error.message}
          kind="error"
          size="row"
          title={t`Telemetry status could not load`}
        />
      </>
    );
  }

  const enabled = Boolean(status?.otel_enabled);
  const signals = status?.signals ?? [];
  const signalEndpoints = Object.entries(status?.signal_endpoints ?? {});
  const collectorUrl = status?.collector_url?.trim() || '';
  const collectorSource = status?.collector_source ?? 'none';
  const lastError = status?.last_export_error?.trim() || '';
  const failedBatches = status?.otel_spool_failed_batches ?? 0;
  const hasFailures = Boolean(lastError) || failedBatches > 0;
  const telemetryLockEntry =
    policy?.effective?.['telemetry.enabled'] ?? policy?.effective?.['telemetry.collector_url'];

  const sendStatus: InfraStatus = hasFailures
    ? { tone: 'error', label: t`Send failed` }
    : !enabled
      ? { tone: 'idle', label: t`Off` }
      : status?.last_export_ok_at
        ? { tone: 'success', label: t`Healthy` }
        : { tone: 'idle', label: t`No sends yet` };

  return (
    <div className={cn('flex min-w-0 flex-col gap-5 pt-2', INFRA_WRAPPED_TEXT)}>
      {tabActions}

      {/* Managed header card — shown once when an organization policy is active */}
      {isManaged ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-4"
          data-slot="infra-telemetry-managed-banner"
        >
          <StatusIndicator
            icon={<ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />}
            label={t`Managed by ${ph({ org: orgName })}`}
            tone="success"
          />
          <p className="text-xs text-muted-foreground">
            {t`Read-only on this computer. Your organization controls these telemetry settings.`}
            {profile?.contact_email
              ? ` ${t`Administrator contact: ${ph({ email: profile.contact_email })}`}`
              : ''}
          </p>
        </div>
      ) : null}

      <PolicyNotices notices={policy?.notices} />

      {/* 1. This computer: On/off, Who set it, Where it is sent */}
      <InfraList
        heading={t`This computer`}
        meta={0}
        pinned={false}
        status={148}
      >
        <InfraRow
          description={
            enabled
              ? t`Summary operational data is sent from this computer.`
              : t`No operational telemetry is sent from this computer.`
          }
          icon={<ActivityIcon />}
          status={{
            tone: enabled ? 'success' : 'inactive',
            label: enabled ? t`On` : t`Off`,
          }}
          title={t`Telemetry`}
        />

        <InfraRow
          description={
            isManaged
              ? t`Configured and locked by your organization's managed policy.`
              : collectorSource === 'environment'
                ? t`Not managed by an organization. Endpoint comes from this computer's system environment.`
                : t`No organization policy manages telemetry on this computer.`
          }
          details={
            isManaged ? (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <PolicyLockBadge
                  contactEmail={profile?.contact_email}
                  organizationName={orgName}
                  reason={telemetryLockEntry?.reason}
                />
                {policy?.source_path ? (
                  <span className="break-all font-mono text-xs text-muted-foreground">
                    {policy.source_path}
                  </span>
                ) : null}
              </div>
            ) : undefined
          }
          icon={isManaged ? <ShieldCheckIcon /> : <ShieldOffIcon />}
          status={
            isManaged
              ? { tone: 'success', label: t`Locked` }
              : { tone: 'inactive', label: t`Not managed` }
          }
          title={t`Who set this`}
        />

        <InfraRow
          description={
            collectorUrl
              ? t`Telemetry batches are delivered to the address below.`
              : t`No telemetry receiver address is configured.`
          }
          details={
            collectorUrl || signalEndpoints.length > 0 ? (
              <div className="grid gap-1.5 pt-1 text-xs">
                {collectorUrl ? (
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-medium text-foreground">{t`Endpoint`}</span>
                    <code className="break-all font-mono text-muted-foreground">{collectorUrl}</code>
                  </div>
                ) : null}
                {signalEndpoints.map(([sig, url]) => (
                  <div className="flex flex-wrap items-baseline gap-2" key={sig}>
                    <span className="font-medium text-foreground">
                      {telemetrySignalLabel(sig)}
                    </span>
                    <code className="break-all font-mono text-muted-foreground">{url}</code>
                  </div>
                ))}
              </div>
            ) : undefined
          }
          icon={<GlobeIcon />}
          status={
            collectorUrl
              ? { tone: 'success', label: collectorSourceLabel(collectorSource) }
              : { tone: 'idle', label: t`Not set` }
          }
          title={t`Where it is sent`}
        />
      </InfraList>

      {/* 2. What kinds of data leave & what is stripped */}
      <InfraList
        heading={t`What leaves this computer`}
        meta={0}
        pinned={false}
        status={180}
      >
        <InfraRow
          description={
            enabled && signals.length > 0
              ? t`Summary operational records included in each telemetry batch.`
              : t`Nothing is exported while telemetry is off.`
          }
          icon={<DatabaseIcon />}
          status={
            enabled && signals.length > 0
              ? {
                  tone: 'success',
                  label: signals.map(telemetrySignalLabel).join(', '),
                }
              : { tone: 'inactive', label: t`None` }
          }
          title={t`Data types`}
        />

        {enabled ? (
          <InfraRow
            description={identityModePlainSentence(status?.identity_mode)}
            icon={<UsersIcon />}
            status={{
              tone: 'idle',
              label: identityModeShortValue(status?.identity_mode),
            }}
            title={t`Who is counted`}
          />
        ) : null}

        <InfraRow
          description={t`Prompts, replies, source code, file contents, and personal file paths are stripped and never leave this computer. Only summary operational counts and timings (cost, tokens, cache hits, latency, and error counts) can be sent.`}
          icon={enabled ? <ShieldCheckIcon /> : <ShieldOffIcon />}
          status={
            enabled
              ? { tone: 'success', label: t`Summary only` }
              : { tone: 'inactive', label: t`Nothing leaves this computer` }
          }
          title={t`What is stripped`}
        />
      </InfraList>

      {/* 3. Recent send status & exporter errors */}
      <InfraList
        heading={t`Recent send status`}
        meta={0}
        pinned={false}
        status={148}
      >
        <InfraRow
          description={
            status
              ? t`Batches sent: ${ph({ exported: status.exported_batches })}. Waiting on disk: ${ph({ queued: formatBytes(status.otel_spool_queued_bytes) })} of ${ph({ cap: status.otel_spool_max_mb })} MB.`
              : t`No send activity recorded yet.`
          }
          details={
            !isManaged && enabled ? (
              <div className="flex pt-1">
                <Button
                  className="cursor-pointer"
                  disabled={flushMutation.isPending}
                  onClick={() => void handleFlush()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <UploadIcon aria-hidden="true" className="size-3.5" />
                  {flushMutation.isPending ? t`Sending…` : t`Send queued batches`}
                </Button>
              </div>
            ) : undefined
          }
          icon={<ClockIcon />}
          status={{
            tone: status?.last_export_ok_at ? 'success' : 'idle',
            label: formatExportTimestamp(status?.last_export_ok_at),
          }}
          title={t`Last successful send`}
        />

        <InfraRow
          description={
            hasFailures
              ? t`Failed batches waiting to retry: ${ph({ failed: failedBatches })}.`
              : enabled
                ? t`No delivery errors reported by the exporter.`
                : t`Telemetry is off; no sends have been attempted.`
          }
          details={
            lastError ? (
              <div
                className="mt-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs"
                data-slot="infra-telemetry-exporter-error"
              >
                <span className="font-medium text-destructive">{t`Exporter error:`}</span>{' '}
                <code className="break-all font-mono text-foreground">{lastError}</code>
              </div>
            ) : undefined
          }
          icon={<AlertTriangleIcon />}
          status={sendStatus}
          title={t`Failures`}
        />
      </InfraList>

      {/* 4. Managed-only read-only summary of locked policy settings */}
      {lockedEntries.length > 0 ? (
        <InfraList
          heading={t`Locked settings`}
          meta={0}
          pinned={false}
          status={148}
        >
          {lockedEntries.map(([key, entry]) => (
            <InfraRow
              description={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <PolicyLockBadge
                    contactEmail={profile?.contact_email}
                    organizationName={orgName}
                    reason={entry.reason}
                  />
                  <InfoTip label={t`About ${ph({ setting: policyKeyLabel(key) })}`}>
                    {policyKeyTechnicalHint(key)}
                  </InfoTip>
                </span>
              }
              key={key}
              status={{
                tone: 'idle',
                label: formatPolicyValue(key, entry.value),
              }}
              title={policyKeyLabel(key)}
            />
          ))}
        </InfraList>
      ) : null}
    </div>
  );
}
