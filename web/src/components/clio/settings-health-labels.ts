import type { StatusTone } from '@clio/view-kit/react/status-indicator';
import { healthIntegrationTitle } from '@/lib/health-integration-title';
import { t } from '@lingui/core/macro';

/** Health check names and states in words, shared by Health and Report a problem. */
export function statusValue(status: string) {
  if (['ready', 'healthy', 'live'].includes(status)) return 'healthy';
  if (['degraded', 'warning', 'reconnecting'].includes(status)) return 'degraded';
  return 'unavailable';
}

export function statusOf(status: string): { tone: StatusTone; label: string } {
  const value = statusValue(status);
  if (value === 'healthy') return { tone: 'success', label: t`Ready` };
  if (value === 'degraded') return { tone: 'warning', label: t`Needs attention` };
  return { tone: 'error', label: t`Unavailable` };
}

export function integrationTitle(name: string) {
  return healthIntegrationTitle(name);
}
