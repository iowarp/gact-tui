import {
  CheckIcon,
  CopyIcon,
  SendIcon,
  ShieldCheckIcon,
  UploadIcon,
} from 'lucide-react';
import { DeleteIcon, RefreshIcon } from '@/lib/icon-vocabulary';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  useEffectivePolicy,
  useFlushTelemetrySpool,
  usePruneProvenanceJournals,
  useTelemetryStatus,
} from '@/hooks/use-policy-telemetry';
import { useRepository } from '@/hooks/use-repository';
import { copyText } from '@/lib/clipboard';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { cn } from '@/lib/utils';
import { ph, t } from '@lingui/core/macro';
import {
  agenticStoreLabel,
  artifactsProviderLabel,
  buildAiProvenanceDisclosure,
  collectorSourceLabel,
  flowceptConfirmationLabel,
  formatBytes,
  formatPolicyValue,
  identityModeLabel,
  organizationDisplayName,
  policyKeyLabel,
  policyKeyTechnicalHint,
  rolloutRingLabel,
  telemetrySignalLabel,
} from './policy-display-labels';
import { PolicyLockBadge } from './policy-lock-badge';
import { StateView } from './primitives/state-view';
import { StatusIndicator } from './primitives/status-indicator';
import { SanitizedCaseBundleDialog } from './sanitized-case-bundle-dialog';
import { SettingsLoadError } from './settings-health-load-error';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';

/**
 * Settings › App › Telemetry:
 * - Managed client: shows "Managed by <organization>", locked settings (reason once),
 *   and in plain words what gets sent and where.
 * - Unmanaged client: no policy section, just personal telemetry status and local history controls.
 * Policy configuration is an organization-admin tool in Organization Hub (/settings/hub-admin).
 */
export function TelemetryPolicySettings() {
  const repository = useRepository();
  const effectivePolicy = useEffectivePolicy();
  const telemetryStatus = useTelemetryStatus();
  const pruneMutation = usePruneProvenanceJournals();
  const flushMutation = useFlushTelemetrySpool();

  const [bundleOpen, setBundleOpen] = useState(false);
  const [copiedDisclosure, setCopiedDisclosure] = useState(false);
  const [reloading, setReloading] = useState(false);

  const policy = effectivePolicy.data;
  const status = telemetryStatus.data;
  const profile = policy?.envelope?.profile ?? null;
  const isManaged = Boolean(policy?.managed);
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

  const handlePrune = async () => {
    try {
      const result = await pruneMutation.mutateAsync({});
      if (result.skipped) {
        toast.info(t`Journal prune skipped: ${ph({ reason: result.reason ?? t`nothing to remove` })}`);
      } else {
        toast.success(
          t`Removed ${ph({ count: result.deleted_files })} rotated journal files and reclaimed ${ph({ size: formatBytes(result.reclaimed_bytes) })}.`,
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t`Could not prune rotated provenance journals.`,
      );
    }
  };

  const handleFlush = async () => {
    try {
      const result = await flushMutation.mutateAsync();
      if (!result.enabled) {
        toast.info(t`Operational telemetry is currently disabled; nothing waiting to send.`);
      } else {
        toast.success(
          t`Sent waiting telemetry batches: ${ph({ exported: result.exported })} sent, ${ph({ drained: result.drained_from_spool })} cleared from disk.`,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not send queued telemetry batches.`);
    }
  };

  const handleCopyDisclosure = async () => {
    const text = buildAiProvenanceDisclosure(profile, status);
    await copyText(text);
    setCopiedDisclosure(true);
    toast.success(t`AI & Provenance Disclosure copied to clipboard.`);
    window.setTimeout(() => setCopiedDisclosure(false), 2000);
  };

  const heading = (
    <SettingsSectionHeading
      info={
        isManaged
          ? t`See which settings your organization manages and what operational telemetry or history leaves this computer.`
          : t`Review operational telemetry status, local history files, and opt-in support bundles on this computer.`
      }
      title={isManaged ? t`Telemetry and policy` : t`Telemetry`}
    />
  );

  if (effectivePolicy.isPending && telemetryStatus.isPending) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {heading}
        <StateView kind="loading" size="row" title={t`Loading telemetry status…`} />
      </div>
    );
  }

  if (effectivePolicy.isError && telemetryStatus.isError) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {heading}
        <SettingsLoadError
          error={effectivePolicy.error}
          noun="telemetry"
          onRetry={() => void handleReload()}
          retrying={reloading}
          title={t`Telemetry status unavailable.`}
        />
      </div>
    );
  }

  const signals = status?.signals ?? [];
  const orgName = organizationDisplayName(profile);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      {heading}

      {/* Managed Client Banner — shown ONLY when a managed policy is active */}
      {isManaged ? (
        <div
          className={cn(
            'mb-4 flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4',
            SETTINGS_COLUMN,
          )}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid min-w-0 gap-1">
              <StatusIndicator
                icon={<ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />}
                label={t`Managed by ${ph({ org: orgName })}`}
                tone="success"
              />
              <p className="text-xs text-muted-foreground">
                {t`${ph({ org: orgName })} policy (${ph({ ring: rolloutRingLabel(status?.rollout_ring ?? profile?.rollout?.ring_required) })})`}
              </p>
              {profile?.contact_email ? (
                <p className="text-xs text-muted-foreground">
                  {t`Administrator contact: ${ph({ email: profile.contact_email })}`}
                </p>
              ) : null}
            </div>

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
          </div>
        </div>
      ) : null}

      {/* Locked Settings — shown ONLY on managed clients */}
      {lockedEntries.length > 0 ? (
        <>
          <SettingsGroupLabel
            actions={
              <Link
                className="text-xs text-primary underline-offset-4 hover:underline"
                to="/settings/runtime"
              >
                {t`Open runtime settings`}
              </Link>
            }
            info={t`Locked by ${ph({ org: orgName })}. Attempts to change these settings locally are refused.`}
          >
            {t`Locked settings`}
          </SettingsGroupLabel>
          <p className={cn('mb-2 text-xs text-muted-foreground', SETTINGS_COLUMN)}>
            {t`Managed by ${ph({ org: orgName })}. Hover a lock badge for details.`}
          </p>
          {lockedEntries.map(([key, entry]) => (
            <SettingsRow
              info={
                <div className="grid gap-1">
                  <p>{policyKeyTechnicalHint(key)}</p>
                  {entry.reason ? <p>{entry.reason}</p> : null}
                  {policy?.source_path ? (
                    <p>{t`Source file: ${ph({ path: policy.source_path })}`}</p>
                  ) : null}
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

      {/* What gets sent and where (Operational Telemetry) */}
      <SettingsGroupLabel
        info={t`Operational telemetry (OpenTelemetry / OTLP) is separate from workflow history and capped at summary metrics (cost, tokens, cache hits, latency, and error counts). Prompts and code never leave this computer.`}
      >
        {isManaged ? t`What gets sent and where` : t`Operational telemetry`}
      </SettingsGroupLabel>

      <SettingsRow
        description={
          status?.otel_enabled
            ? t`Summary operational metrics (cost, tokens, cache hits, latency, and errors) are sent; prompts and code stay on this computer.`
            : t`No operational telemetry is sent from this computer.`
        }
        title={t`Telemetry status`}
      >
        <StatusIndicator
          label={
            status?.otel_enabled
              ? t`Enabled (summary metrics only)`
              : t`Disabled (this computer only)`
          }
          tone={status?.otel_enabled ? 'success' : 'inactive'}
        />
      </SettingsRow>

      {status?.collector_url || (status?.collector_source && status.collector_source !== 'none') ? (
        <SettingsRow
          description={t`Address receiving summary-only operational telemetry batches (OpenTelemetry / OTLP).`}
          note={
            status.collector_source && status.collector_source !== 'none'
              ? t`Source: ${ph({ source: collectorSourceLabel(status.collector_source) })}`
              : undefined
          }
          title={t`Telemetry receiver`}
        >
          <span className="max-w-full truncate font-mono text-xs text-muted-foreground">
            {status.collector_url || collectorSourceLabel(status.collector_source)}
          </span>
        </SettingsRow>
      ) : null}

      {status?.signal_endpoints && Object.keys(status.signal_endpoints).length > 0 ? (
        <SettingsRow
          description={t`Active destination address for each operational telemetry data type.`}
          title={t`Signal destinations`}
        >
          <div className="grid gap-1 text-right">
            {Object.entries(status.signal_endpoints).map(([sig, url]) => (
              <div className="flex flex-wrap items-center justify-end gap-2 text-xs" key={sig}>
                <span className="font-medium text-foreground">{telemetrySignalLabel(sig)}</span>
                <span className="max-w-full truncate font-mono text-muted-foreground">{url}</span>
              </div>
            ))}
          </div>
        </SettingsRow>
      ) : null}

      {status?.otel_enabled ? (
        <>
          <SettingsRow
            description={t`Which operational telemetry data types are sent and how this seat is identified.`}
            title={t`Data types and identity`}
          >
            <span className="text-sm text-foreground">
              {signals.length
                ? t`${ph({ signals: signals.map(telemetrySignalLabel).join(', ') })} (${ph({ mode: identityModeLabel(status.identity_mode) })})`
                : identityModeLabel(status.identity_mode)}
            </span>
          </SettingsRow>

          <SettingsRow
            description={t`Unsent telemetry batches buffered on disk until delivered to your receiver or Hub (OTLP spool).`}
            note={t`Queued ${ph({ queued: formatBytes(status.otel_spool_queued_bytes) })} of ${ph({ cap: status.otel_spool_max_mb })} MB, sent ${ph({ exported: status.exported_batches })}, failed ${ph({ failed: status.otel_spool_failed_batches })}`}
            title={t`Offline telemetry buffer`}
          >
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
          </SettingsRow>
        </>
      ) : null}

      {/* Local History & Lineage */}
      <SettingsGroupLabel
        info={t`Workflow history and file lineage record how results were produced, stored locally or in an institutional provenance database.`}
      >
        {t`Workflow history and lineage`}
      </SettingsGroupLabel>

      <SettingsRow
        description={t`Where step-by-step agent activity is recorded (technical key: provenance.agentic.store).`}
        title={t`Workflow history store`}
      >
        <span className="text-sm text-foreground">{agenticStoreLabel(status?.agentic_store)}</span>
      </SettingsRow>

      <SettingsRow
        description={t`Where generated datasets and output files are tracked (technical key: provenance.artifacts.provider).`}
        title={t`File lineage tracker`}
      >
        <span className="text-sm text-foreground">
          {artifactsProviderLabel(status?.artifacts_provider)}
        </span>
      </SettingsRow>

      {status?.agentic_store === 'flowcept' ? (
        <>
          <SettingsRow
            description={t`Whether Flowcept has confirmed database storage before local buffer files are cleared.`}
            title={t`Flowcept database status`}
          >
            <StatusIndicator
              label={flowceptConfirmationLabel(status.flowcept_confirmation_status)}
              tone={status.flowcept_confirmation_status === 'confirmed' ? 'success' : 'warning'}
            />
          </SettingsRow>
          <SettingsRow
            description={t`Local buffer kept on disk until Flowcept confirms storage.`}
            title={t`Flowcept local buffer`}
          >
            <span className="text-sm text-foreground">
              {t`${ph({ used: formatBytes(status.flowcept_spool_bytes) })} of ${ph({ cap: status.flowcept_spool_max_mb })} MB (${ph({ segments: status.flowcept_spool_segments })} segments)`}
            </span>
          </SettingsRow>
        </>
      ) : (
        <SettingsRow
          description={t`Local rotating history files on disk, capped by size and retention window.`}
          note={
            status
              ? t`Active ${ph({ active: formatBytes(status.native_active_bytes) })}, rotated ${ph({ rotated: formatBytes(status.native_rotated_bytes) })} (${ph({ segments: status.native_rotated_segments })} files), limit ${ph({ cap: status.native_max_total_mb })} MB, retention ${ph({ days: status.native_retention_days })} days`
              : undefined
          }
          title={t`Local history files`}
        >
          <Button
            className="cursor-pointer"
            disabled={pruneMutation.isPending}
            onClick={() => void handlePrune()}
            size="sm"
            type="button"
            variant="outline"
          >
            <DeleteIcon aria-hidden="true" className="size-3.5" />
            {pruneMutation.isPending ? t`Pruning…` : t`Prune old files`}
          </Button>
        </SettingsRow>
      )}

      {/* Support & Attribution */}
      <SettingsGroupLabel
        info={t`Opt-in diagnostic bundles and ready-to-paste attribution statements for publications.`}
      >
        {t`Support and attribution`}
      </SettingsGroupLabel>

      <SettingsRow
        description={t`Preview removed personal details and send a privacy-cleaned support bundle to your organization Hub (checked with Redactor v2).`}
        title={t`Privacy-cleaned support bundle`}
      >
        <Button
          className="cursor-pointer"
          onClick={() => setBundleOpen(true)}
          size="sm"
          type="button"
          variant="outline"
        >
          <SendIcon aria-hidden="true" className="size-3.5" />
          {t`Submit support bundle`}
        </Button>
      </SettingsRow>

      <SettingsRow
        description={t`Copy a concise attribution statement summarizing the active history stores and telemetry setup.`}
        title={t`AI and provenance disclosure`}
      >
        <Button
          className="cursor-pointer"
          onClick={() => void handleCopyDisclosure()}
          size="sm"
          type="button"
          variant="outline"
        >
          {copiedDisclosure ? (
            <CheckIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <CopyIcon aria-hidden="true" className="size-3.5" />
          )}
          {copiedDisclosure ? t`Copied` : t`Copy disclosure`}
        </Button>
      </SettingsRow>

      <SanitizedCaseBundleDialog onOpenChange={setBundleOpen} open={bundleOpen} />
    </div>
  );
}
