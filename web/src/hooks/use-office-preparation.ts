import type { ServiceHealth } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { useRepository } from '@/hooks/use-repository';
import {
  MANAGED_PACKAGES,
  PREPARATION_RETRY_MS,
  type PackagePreparation,
  preparationFinished,
  preparationFailureFromError,
  preparationFromError,
  preparationFromHealth,
  preparationRetryMs,
  preparationStalled,
  viewerPreparation,
} from '@/lib/managed-packages-preparation';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * A PDF query's `refetchInterval` while Office prepares in the background: ask again when
 * the service says to, unless health has since reported the preparation failed (a retry
 * would start it over unasked).
 */
export function usePreparationRefetchInterval() {
  const { settings } = useConnectionSettings();
  const queryClient = useQueryClient();
  return useCallback(
    (query: { state: { error: Error | null } }) => {
      const row = queryClient
        .getQueryData<ServiceHealth>(queryKeys.key('service-health', settings.endpoint))
        ?.integrations.find((integration) => integration.name === MANAGED_PACKAGES);
      return preparationFromError(query.state.error) && !preparationStalled(row)
        ? preparationRetryMs(query.state.error)
        : false;
    },
    [queryClient, settings.endpoint],
  );
}

/**
 * Read health every few seconds while a row shows Office preparing, so its progress moves
 * on pages that otherwise read health rarely.
 */
export function useHealthWhilePreparing(preparing: boolean) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  useQuery({
    queryKey: queryKeys.key('service-health', settings.endpoint),
    queryFn: ({ signal }) => repository.serviceHealth(signal),
    enabled: preparing,
    refetchInterval: preparing ? PREPARATION_RETRY_MS : false,
  });
}

/**
 * The preparation a PDF query is waiting on, kept current from `/v1/health` while it waits.
 * When health says Office is ready, the query asks again at once.
 */
export function useOfficePreparation(pdf: {
  error: unknown;
  errorUpdatedAt: number;
  refetch: () => unknown;
}): PackagePreparation | undefined {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const preparing = preparationFromError(pdf.error, pdf.errorUpdatedAt);
  const managedPackages = useQuery({
    queryKey: queryKeys.key('service-health', settings.endpoint),
    queryFn: ({ signal }) => repository.serviceHealth(signal),
    enabled: preparing !== undefined,
    refetchInterval: preparing ? PREPARATION_RETRY_MS : false,
    select: (health) => health.integrations.find((row) => row.name === MANAGED_PACKAGES),
  });
  // Health read after the last answer is newer news about the preparation: only it can
  // say the preparation finished or failed. Any health that still says preparing can
  // fill in the progress an answer leaves out.
  const newerHealth =
    preparing && managedPackages.dataUpdatedAt >= pdf.errorUpdatedAt
      ? managedPackages.data
      : undefined;
  const stillPreparing =
    preparationFromHealth(managedPackages.data)?.state === 'preparing'
      ? managedPackages.data
      : undefined;
  const done = Boolean(preparing && preparationFinished(newerHealth));
  const { refetch } = pdf;
  useEffect(() => {
    if (done) void refetch();
  }, [done, refetch]);
  return (
    viewerPreparation(preparing, newerHealth ?? stillPreparing) ??
    preparationFailureFromError(pdf.error)
  );
}
