import { useQueryClient } from '@tanstack/react-query';
import { WrenchIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useRuntimePackages } from '@/hooks/use-runtime-packages';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { StateView } from './primitives/state-view';
import { t } from '@lingui/core/macro';

/**
 * Rebuild Office and the document tools after their Python environment went missing.
 * Restoring one of the Python packages CLIO ships prepares the whole environment again
 * first, so this reuses that operation; its entry shows in the packages history.
 */
export function ManagedPackagesRepair() {
  const state = useRuntimePackages({ history: false });
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const python = state.packages.data?.packages.filter(
    (item) => item.ecosystem === 'python' && item.origin === 'default',
  );
  const target = python?.find((item) => item.restorable) ?? python?.[0];
  const operation = state.packages.data?.running.find((item) => item.action === 'restore');
  const running = state.restore.isPending || Boolean(operation);
  const wasRunning = useRef(running);
  // The health row reads ready again once the environment is back.
  useEffect(() => {
    if (wasRunning.current && !running)
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('service-health', settings.endpoint),
      });
    wasRunning.current = running;
  }, [queryClient, running, settings.endpoint]);
  if (!target && !running) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          aria-busy={running || undefined}
          disabled={running || !target}
          onClick={(event) => {
            event.stopPropagation();
            if (target) state.restore.mutate({ ecosystem: target.ecosystem, name: target.name });
          }}
          size="compact"
          variant="outline"
        >
          <WrenchIcon aria-hidden="true" />
          {running ? t`Repairing…` : t`Repair`}
        </Button>
        {operation?.progress ? (
          <span className="min-w-0 text-meta text-muted-foreground">{operation.progress}</span>
        ) : null}
      </div>
      {state.restore.error ? (
        <StateView kind="error" size="row" title={state.restore.error.message} />
      ) : null}
    </div>
  );
}
