import type { RuntimeEcosystem, ServiceHealth } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { WrenchIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useRuntimePackages } from '@/hooks/use-runtime-packages';
import { operationProgressText } from '@/lib/infrastructure-operation-text';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { StateView } from './primitives/state-view';
import { t } from '@lingui/core/macro';

const HEALTH_RECHECK_MS = 2_000;
const HEALTH_SETTLE_MS = 40_000;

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
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const operation = state.packages.data?.running.find((item) => item.action === 'repair');
  const running = state.repair.isPending || Boolean(operation);
  const wasRunning = useRef(running);
  // The health row reads ready again once the environment is back. The service keeps a
  // health report for up to half a minute, so read it again until the row catches up.
  useEffect(() => {
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    if (!ended) return;
    const key = queryKeys.key('service-health', settings.endpoint);
    const settled = () =>
      queryClient
        .getQueryData<ServiceHealth>(key)
        ?.integrations.find((integration) => integration.name === 'managed_packages')?.status ===
      'ready';
    void queryClient.invalidateQueries({ queryKey: key });
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (settled() || Date.now() - startedAt > HEALTH_SETTLE_MS) window.clearInterval(timer);
      else void queryClient.invalidateQueries({ queryKey: key });
    }, HEALTH_RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [queryClient, running, settings.endpoint]);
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
