import type { ServiceHealth } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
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
 * A PDF query's `refetchInterval` while the document tools prepare in the background: ask again when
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
 * Read health every few seconds while a row shows the document tools preparing, so their
 * progress moves on pages that otherwise read health rarely.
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
 * When health says the document tools are ready, the query asks again at once.
 */
export function useDocumentPreparation(pdf: {
  error: unknown;
  errorUpdatedAt: number;
  isPending: boolean;
  refetch: () => unknown;
}): PackagePreparation | undefined {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  // Asking again clears the query's error until the next answer: the wait it was in still
  // holds, so the progress stays instead of giving way to a loading page every few seconds.
  const [waiting, setWaiting] = useState<{ error: unknown; at: number }>();
  if (pdf.error && waiting?.at !== pdf.errorUpdatedAt)
    setWaiting({ error: pdf.error, at: pdf.errorUpdatedAt });
  const asking = !pdf.error && pdf.isPending && waiting?.at === pdf.errorUpdatedAt;
  const preparing = preparationFromError(asking ? waiting?.error : pdf.error, pdf.errorUpdatedAt);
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
    preparing && !asking && managedPackages.dataUpdatedAt >= pdf.errorUpdatedAt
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
