import type { CapabilityNegotiation } from '@clio/core/v3';
import {
  explicitRetryAfterMs,
  readRetryDelayMs,
  serviceStartFailed,
  serviceStillStarting,
  shouldRetryStartingRead,
} from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_RESULT_FIELDS } from '@/lib/query-notify';
import { useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { CONNECTION_LOST_PROBE_RETRY_MS } from '@/lib/runtime-limits';
import { useProviderCatalogWarmup } from './use-provider-catalog';

/**
 * The model catalog's observation time moves on every read, and no surface shows it.
 * Leaving it out lets a refetch with the same answer keep the same data, so the
 * conversation page doesn't re-render each time a Settings section reads capabilities.
 */
function withoutCatalogObservation({
  model_catalog: _observed,
  ...capabilities
}: CapabilityNegotiation) {
  return capabilities;
}

/**
 * As a reachability probe, one failed read is retried once after a short pause before
 * it counts as unreachable, so a single slow probe under load doesn't flash Offline. A
 * service still starting is waited out as every read does.
 */
const PROBE_RETRY = {
  retry: (failures: number, error: Error) =>
    serviceStartFailed(error)
      ? false
      : serviceStillStarting(error)
        ? shouldRetryStartingRead(failures, error)
        : failures < 1,
  retryDelay: (failures: number, error: Error) =>
    serviceStillStarting(error)
      ? readRetryDelayMs(failures, error)
      : Math.max(CONNECTION_LOST_PROBE_RETRY_MS, explicitRetryAfterMs(error) ?? 0),
};

/**
 * The service's capabilities and model configuration. `pollMs` re-reads the
 * capabilities on an interval, for a caller that uses them as a reachability probe;
 * as a function it picks the interval from whether the last read failed.
 */
export function useWorkspaceCapabilities({
  pollMs = false,
}: { pollMs?: number | false | ((failed: boolean) => number | false) } = {}) {
  useProviderCatalogWarmup();
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const capabilities = useQuery({
    queryKey: queryKeys.capabilities(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.capabilities(signal),
    select: withoutCatalogObservation,
    refetchInterval:
      typeof pollMs === 'function' ? (query) => pollMs(query.state.status === 'error') : pollMs,
    ...(pollMs === false ? {} : PROBE_RETRY),
  });
  const modelConfiguration = useQuery({
    queryKey: queryKeys.languageModelConfiguration(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.languageModelConfiguration(signal),
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
  });

  return { capabilities, modelConfiguration };
}
