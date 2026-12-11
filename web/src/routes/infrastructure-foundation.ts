// Shared presentation helpers for the Infrastructure > Agent foundation rows
// (`FoundationRow` and `SandboxFoundationRow`, in
// components/clio/infrastructure-foundation-row.tsx and
// infrastructure-sandbox-row.tsx respectively). Split out to a leaf module —
// no React, no query state — so both row components can import it without
// creating a cycle between the two component files.
import type { ServiceIntegrationHealth } from '@clio/core/v3';
import type { ClioStatusValue } from '@/components/clio/status';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { healthIntegrationTitle } from '@/lib/health-integration-title';
import { healthSummary } from '@/lib/health-messages';
import { preparationFromHealth, preparationNotStarted } from '@/lib/managed-packages-preparation';
import { t } from '@lingui/core/macro';

export function integrationStatus(status: string): ClioStatusValue {
  if (['ready', 'healthy', 'live', 'skipped'].includes(status)) return 'healthy';
  if (['degraded', 'warning', 'reconnecting'].includes(status)) return 'degraded';
  return 'unavailable';
}

export function integrationStatusLabel(status: ClioStatusValue): string {
  if (status === 'healthy') return t`Ready`;
  if (status === 'degraded') return t`Needs attention`;
  return t`Unavailable`;
}

/** The status mark for a foundation row; its words come from integrationStatusLabel. */
export function integrationTone(status: ClioStatusValue): StatusTone {
  if (status === 'healthy') return 'success';
  if (status === 'degraded') return 'warning';
  if (status === 'connecting') return 'running';
  return 'error';
}

/** What a ready row means, for its opened details; the row itself reads only "Ready". */
export function foundationMeaning(integration: ServiceIntegrationHealth): string | undefined {
  return integrationStatus(integration.status) === 'healthy'
    ? healthSummary(integration)
    : undefined;
}

/**
 * The row's sentence under its name. Ready rows have none (spec: name and
 * "Ready"); only rows that need attention or are unavailable explain why.
 */
export function foundationSummary(integration: ServiceIntegrationHealth): string | undefined {
  if (integrationStatus(integration.status) === 'healthy') return undefined;
  return healthSummary(integration) || t`This supporting service needs attention.`;
}

/** Group every displayed row once, using the same status mapping as its badge. */
export function foundationGroups(integrations: ServiceIntegrationHealth[]) {
  // A setup still running in the background is work in progress, not a warning.
  const preparing = (row: ServiceIntegrationHealth) =>
    preparationFromHealth(row)?.state === 'preparing';
  return {
    errors: integrations.filter((row) => integrationStatus(row.status) === 'unavailable'),
    warnings: integrations.filter(
      (row) =>
        integrationStatus(row.status) === 'degraded' &&
        !preparing(row) &&
        !preparationNotStarted(row),
    ),
    preparing: integrations.filter(preparing),
    notStarted: integrations.filter(preparationNotStarted),
    ready: integrations.filter(
      (row) => integrationStatus(row.status) === 'healthy' && !preparationNotStarted(row),
    ),
  };
}

export function foundationTitle(name: string): string {
  return healthIntegrationTitle(name);
}
