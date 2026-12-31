import type { RuntimeEcosystem, ServiceHealth } from '@clio/core/v3';
import { hashKey, useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { WrenchIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { useRuntimePackages } from '@/hooks/use-runtime-packages';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { operationProgressText } from '@/lib/infrastructure-operation-text';
import { healthWithPreparationStarting } from '@/lib/managed-packages-preparation';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { StateView } from '@clio/view-kit/react/state-view';
import { t } from '@lingui/core/macro';

/**
 * Start the document tools' preparation again after it failed or stopped,
 * without a terminal. The row reads preparing as soon as the person asks: the service
 * answers only once its worker has recorded the run, and until then health still reports
 * the failure. A failed request puts the row back and says why.
 */
export function ManagedPackagesRetry() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const healthKey = queryKeys.key('service-health', settings.endpoint);
  const mutationKey = [...healthKey, 'prepare'];
  const retry = useMutation({
    mutationKey,
    mutationFn: () => repository.prepareManagedPackages(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: healthKey });
      const previous = queryClient.getQueryData<ServiceHealth>(healthKey);
      const startedAt = Date.now();
      const hold = () => {
        const current = queryClient.getQueryData<ServiceHealth>(healthKey);
        const next = current && healthWithPreparationStarting(current, startedAt);
        if (next && next !== current) queryClient.setQueryData(healthKey, next);
      };
      hold();
      // Any health read before the service answers still predates the run.
      const hash = hashKey(healthKey);
      const release = queryClient.getQueryCache().subscribe((event) => {
        if (event.type === 'updated' && event.query.queryHash === hash) hold();
      });
      return { previous, release };
    },
    onError: (_error, _input, context) => {
      context?.release();
      if (context?.previous) queryClient.setQueryData(healthKey, context.previous);
    },
    onSuccess: (_result, _input, context) => context?.release(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: healthKey }),
  });
  // The row leaves and returns when a retry fails, so its outcome lives in the cache.
  const latest = useMutationState({ filters: { mutationKey }, select: (item) => item.state }).at(
    -1,
  );
  const pending = latest?.status === 'pending';
  const error = latest?.status === 'error' ? latest.error : null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          aria-busy={pending || undefined}
          disabled={pending}
          onClick={(event) => {
            event.stopPropagation();
            retry.mutate();
          }}
          size="compact"
          variant="outline"
        >
          <RetryIcon aria-hidden="true" />
          {pending ? t`Starting…` : t`Retry`}
        </Button>
      </div>
      {error ? <StateView kind="error" size="row" title={error.message} /> : null}
    </div>
  );
}

/**
 * Rebuild one of CLIO's runtime environments: its defaults and the packages added to it.
 * The service names the environment (a health row's repair endpoint or an ecosystem in
 * needs repair); its entry shows in the packages history.
 */
export function ManagedPackagesRepair({
  ecosystem,
  label,
}: {
  ecosystem: RuntimeEcosystem;
  /** Names the environment when it is not the row's own (npm rows repair Python). */
  label?: string;
}) {
  const state = useRuntimePackages({ history: false });
  const operation = state.packages.data?.running.find((item) => item.action === 'repair');
  const running = state.repair.isPending || Boolean(operation);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          aria-busy={running || undefined}
          disabled={running || state.busy}
          onClick={(event) => {
            event.stopPropagation();
            state.repair.mutate(ecosystem);
          }}
          size="compact"
          variant="outline"
        >
          <WrenchIcon aria-hidden="true" />
          {running ? t`Repairing…` : (label ?? t`Repair`)}
        </Button>
        {operation?.progress ? (
          <span className="min-w-0 text-meta text-muted-foreground">
            {operationProgressText(operation)}
          </span>
        ) : null}
      </div>
      {state.repair.error ? (
        <StateView kind="error" size="row" title={state.repair.error.message} />
      ) : null}
    </div>
  );
}
