import {
  CheckIcon,
  CopyIcon,
  SendIcon,
  ShieldCheckIcon,
  UploadIcon,
} from 'lucide-react';
import { AdjustIcon, DeleteIcon, RefreshIcon } from '@/lib/icon-vocabulary';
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
  classificationLabel,
  deploymentModeLabel,
  flowceptConfirmationLabel,
  formatBytes,
  formatPolicyValue,
  identityModeLabel,
  policyKeyLabel,
  providerLabel,
  rolloutRingLabel,
  telemetrySignalLabel,
} from './policy-display-labels';
import { PolicyLockBadge } from './policy-lock-badge';
import { PolicyWizardDialog } from './policy-wizard-dialog';
import { StateView } from './primitives/state-view';
import { StatusIndicator } from './primitives/status-indicator';
import { SanitizedCaseBundleDialog } from './sanitized-case-bundle-dialog';
import { SettingsLoadError } from './settings-health-load-error';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';

/**
 * Settings › App › Telemetry & Policy:
 * Active governance banner, managed (locked) settings overview, strictly separated
 * Provenance (Plane A) and Production Telemetry (Plane B, metadata-only) status,
 * hygiene controls (prune rotated journals & flush OTLP spool), the 5-step Policy
 * Wizard, opt-in sanitized case-bundle submission, and AI & Provenance Disclosure copy.
 */
export function TelemetryPolicySettings() {
  const repository = useRepository();
  const effectivePolicy = useEffectivePolicy();
  const telemetryStatus = useTelemetryStatus();
  const pruneMutation = usePruneProvenanceJournals();
  const flushMutation = useFlushTelemetrySpool();

  const [wizardOpen, setWizardOpen] = useState(false);
  const [bundleOpen, setBundleOpen] = useState(false);
  const [copiedDisclosure, setCopiedDisclosure] = useState(false);
  const [reloading, setReloading] = useState(false);

  const policy = effectivePolicy.data;
  const status = telemetryStatus.data;
  const profile = policy?.envelope?.profile ?? null;
  const lockedEntries = Object.entries(policy?.effective ?? {}).filter(([, entry]) => entry.locked);

  const handleReload = async () => {
    setReloading(true);
    try {
      await repository.effectivePolicy({ reload: true });
      await Promise.all([effectivePolicy.refetch(), telemetryStatus.refetch()]);
      toast.success(t`Policy and telemetry status refreshed.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not refresh policy status.`);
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
        toast.info(t`Production telemetry is currently disabled; no spool to flush.`);
      } else {
        toast.success(
          t`Flushed telemetry spool: ${ph({ exported: result.exported })} exported, ${ph({ drained: result.drained_from_spool })} drained from disk.`,
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not flush telemetry spool.`);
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
      info={t`Review active organization governance, locked settings, local provenance storage, and metadata-only production telemetry.`}
      title={t`Telemetry and policy`}
    />
  );

  if (effectivePolicy.isPending && telemetryStatus.isPending) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {heading}
        <StateView kind="loading" size="row" title={t`Loading telemetry and policy status…`} />
      </div>
    );
  }

  if (effectivePolicy.isError && telemetryStatus.isError) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {heading}
        <SettingsLoadError
          error={effectivePolicy.error}
          noun="telemetry and policy"
          onRetry={() => void handleReload()}
          retrying={reloading}
          title={t`Telemetry and policy status unavailable.`}
        />
      </div>
    );
  }

  const allowedProviders = profile?.models?.allowed_providers ?? [];
  const signals = status?.signals ?? [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      {heading}

      {/* Active Policy Banner */}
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
              label={
                policy?.managed
                  ? t`Managed by ${ph({ org: profile?.organization || profile?.name || t`organization policy` })}`
                  : t`Personal mode (no managed policy)`
              }
              tone={policy?.managed ? 'success' : 'idle'}
            />
            <p className="text-xs text-muted-foreground">
              {policy?.managed
                ? t`Policy ${ph({ name: profile?.name ?? t`Active policy` })} (${ph({ ring: rolloutRingLabel(status?.rollout_ring ?? profile?.rollout?.ring_required) })})`
                : t`All settings are controlled locally on this workstation. Use the policy wizard to build and export an organization deployment pack.`}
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

      {/* Governance & Locked Settings */}
      <SettingsGroupLabel
        info={t`Active governance profile, approved model providers, and settings locked by your organization.`}
      >
        {t`Governance`}
      </SettingsGroupLabel>

      <SettingsRow
        description={t`Deployment mode and rollout ring reported by the connected service.`}
        title={t`Deployment mode`}
      >
        <span className="text-sm text-foreground">
          {deploymentModeLabel(status?.deployment_mode)}
        </span>
      </SettingsRow>

      <SettingsRow
        description={t`Default data classification applied to new workspaces.`}
        title={t`Workspace classification`}
      >
        <span className="text-sm text-foreground">
          {classificationLabel(profile?.workspace?.default_classification)}
        </span>
      </SettingsRow>

      <SettingsRow
        description={t`Model providers approved under the current governance profile.`}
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
            actions={
              <Link
                className="text-xs text-primary underline-offset-4 hover:underline"
                to="/settings/runtime"
              >
                {t`Open runtime settings`}
              </Link>
            }
            info={t`Settings locked by your organization cannot be changed locally; attempts to modify them are refused.`}
          >
            {t`Locked settings`}
          </SettingsGroupLabel>
          {lockedEntries.map(([key, entry]) => (
            <SettingsRow
              info={
                <div className="grid gap-1">
                  {entry.reason ? <p>{entry.reason}</p> : null}
                  {policy?.source_path ? (
                    <p>{t`Source file: ${ph({ path: policy.source_path })}`}</p>
                  ) : null}
                </div>
              }
              key={key}
              note={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <PolicyLockBadge
                    contactEmail={profile?.contact_email}
                    policyName={profile?.name}
                    reason={entry.reason}
                  />
                  {entry.reason ? <span>{entry.reason}</span> : null}
                </span>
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

      {/* Provenance (Plane A — Semantic Tracking) */}
      <SettingsGroupLabel
        info={t`Provenance records semantic workflow steps and scientific artifact lineage locally or in an institutional provenance store.`}
      >
        {t`Provenance`}
      </SettingsGroupLabel>

      <SettingsRow
        description={t`Single active store for agentic step lineage.`}
        title={t`Agentic provenance store`}
      >
        <span className="text-sm text-foreground">{agenticStoreLabel(status?.agentic_store)}</span>
      </SettingsRow>

      <SettingsRow
        description={t`Single active provider for scientific artifact lineage.`}
        title={t`Artifact provenance provider`}
      >
        <span className="text-sm text-foreground">
          {artifactsProviderLabel(status?.artifacts_provider)}
        </span>
      </SettingsRow>

      {status?.agentic_store === 'flowcept' ? (
        <>
          <SettingsRow
            description={t`Flowcept database persistence confirmation before local spool retirement.`}
            title={t`Flowcept database status`}
          >
            <StatusIndicator
              label={flowceptConfirmationLabel(status.flowcept_confirmation_status)}
              tone={status.flowcept_confirmation_status === 'confirmed' ? 'success' : 'warning'}
            />
          </SettingsRow>
          <SettingsRow
            description={t`Local write-ahead spool held until Flowcept confirms persistence.`}
            title={t`Flowcept write-ahead spool`}
          >
            <span className="text-sm text-foreground">
              {t`${ph({ used: formatBytes(status.flowcept_spool_bytes) })} of ${ph({ cap: status.flowcept_spool_max_mb })} MB (${ph({ segments: status.flowcept_spool_segments })} segments)`}
            </span>
          </SettingsRow>
        </>
      ) : (
        <SettingsRow
          description={t`Local rotating journals on disk, capped by size and retention window.`}
          note={
            status
              ? t`Active ${ph({ active: formatBytes(status.native_active_bytes) })}, rotated ${ph({ rotated: formatBytes(status.native_rotated_bytes) })} (${ph({ segments: status.native_rotated_segments })} files), cap ${ph({ cap: status.native_max_total_mb })} MB, retention ${ph({ days: status.native_retention_days })} days`
              : undefined
          }
          title={t`Native provenance journals`}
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
            {pruneMutation.isPending ? t`Pruning…` : t`Prune rotated journals`}
          </Button>
        </SettingsRow>
      )}

      {/* Production Telemetry (Plane B — Metadata-only Operational Tracking) */}
      <SettingsGroupLabel
        info={t`Production telemetry is strictly separate from provenance and capped at metadata (cost, tokens, cache hits, latency, and error counts). Prompts and code never leave the workstation.`}
      >
        {t`Production telemetry`}
      </SettingsGroupLabel>

      <SettingsRow
        description={t`Operational telemetry is always capped at metadata-only allow-listed scalars.`}
        title={t`Telemetry status`}
      >
        <StatusIndicator
          label={
            status?.otel_enabled
              ? t`Enabled (metadata only)`
              : t`Disabled (local only)`
          }
          tone={status?.otel_enabled ? 'success' : 'inactive'}
        />
      </SettingsRow>

      {status?.collector_url ? (
        <SettingsRow
          description={t`Destination OTLP endpoint receiving metadata-only batches.`}
          title={t`Collector endpoint`}
        >
          <span className="max-w-full truncate font-mono text-xs text-muted-foreground">
            {status.collector_url}
          </span>
        </SettingsRow>
      ) : null}

      <SettingsRow
        description={t`Active OpenTelemetry signals and seat identity mode.`}
        title={t`Signals and identity`}
      >
        <span className="text-sm text-foreground">
          {signals.length
            ? t`${ph({ signals: signals.map(telemetrySignalLabel).join(', ') })} (${ph({ mode: identityModeLabel(status?.identity_mode) })})`
            : identityModeLabel(status?.identity_mode)}
        </span>
      </SettingsRow>

      <SettingsRow
        description={t`Buffered OTLP batches waiting for delivery to the collector or Hub.`}
        note={
          status
            ? t`Queued ${ph({ queued: formatBytes(status.otel_spool_queued_bytes) })} of ${ph({ cap: status.otel_spool_max_mb })} MB, exported ${ph({ exported: status.exported_batches })}, failed ${ph({ failed: status.otel_spool_failed_batches })}`
            : undefined
        }
        title={t`Telemetry spool`}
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
          {flushMutation.isPending ? t`Flushing…` : t`Flush spool`}
        </Button>
      </SettingsRow>

      {/* Support & Attribution */}
      <SettingsGroupLabel
        info={t`Opt-in diagnostic bundles and ready-to-paste attribution statements for publications.`}
      >
        {t`Support and attribution`}
      </SettingsGroupLabel>

      <SettingsRow
        description={t`Preview Redactor v2 counts and send a sanitized diagnostic bundle to your organization Hub.`}
        title={t`Sanitized case bundle`}
      >
        <Button
          className="cursor-pointer"
          onClick={() => setBundleOpen(true)}
          size="sm"
          type="button"
          variant="outline"
        >
          <SendIcon aria-hidden="true" className="size-3.5" />
          {t`Submit case bundle`}
        </Button>
      </SettingsRow>

      <SettingsRow
        description={t`Copy a concise attribution statement summarizing the active governance profile and provenance stores.`}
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

      <PolicyWizardDialog
        initialProfile={profile}
        onOpenChange={setWizardOpen}
        open={wizardOpen}
      />

      <SanitizedCaseBundleDialog onOpenChange={setBundleOpen} open={bundleOpen} />
    </div>
  );
}
