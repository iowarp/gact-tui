import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ModelSettingsUpdate } from '@/components/clio/settings-models-form';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { queryKeys } from '@/lib/query-keys';
import { clearCachedSessionModelReferences } from '@/lib/session-model-state';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useDesktopHost } from '@/providers/desktop-host-context';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { useLiveStore } from '@/store/live-store';
import { useRepository } from './use-repository';

/**
 * The ONE way a surface makes a provider and model the service's default
 * (`PUT /v1/providers/lm`): forwards a stored key for a key provider, then
 * adopts the new configuration and retires every cached answer that depended
 * on the old one (sessions' model refs, catalog, capabilities, defaults).
 * Settings > Models and Settings > Providers both apply through it.
 */
export function useApplyModelConfiguration(onApplied?: () => void) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const desktopHost = useDesktopHost();
  const inPractice = usePracticeLayer();
  const clearSessionModelReferences = useLiveStore((state) => state.clearSessionModelReferences);
  const { settings } = useConnectionSettings();
  const { scope, captureOrigin, isOriginConnection, canApplyLiveUi, canInvalidateEndpointCache } =
    useConnectionActionOrigin();
  return useMutation({
    mutationFn: async ({
      update,
      requiresKey,
    }: {
      update: ModelSettingsUpdate;
      requiresKey: boolean;
    }) => {
      if (requiresKey && !update.api_key) {
        // Answered from the desktop host's per-launch cache after the first read, so
        // repeated applies never re-raise the OS keychain prompt.
        const stored = await desktopHost.readProviderCredential(
          update.provider_id,
          update.api_base,
        );
        if (stored) update.api_key = stored;
      }
      return repository.updateLanguageModelConfiguration(update);
    },
    onMutate: () => ({ origin: captureOrigin() }),
    onSuccess: (next, _variables, context) => {
      const targetEndpoint = context?.origin.endpoint ?? settings.endpoint;
      const targetScope = context?.origin.scope ?? scope;
      if (canApplyLiveUi(context?.origin)) {
        onApplied?.();
      }
      queryClient.setQueryData(
        queryKeys.languageModelConfiguration(targetEndpoint, targetScope),
        next,
      );
      const canTouchSharedEndpoint = canInvalidateEndpointCache(context?.origin);
      if (canTouchSharedEndpoint) {
        clearCachedSessionModelReferences(queryClient, targetEndpoint);
      }
      if (!inPractice && isOriginConnection(context?.origin)) {
        clearSessionModelReferences();
      }
      // Saving ends when the write is acknowledged; dependent views refresh in the background.
      const invalidations: Promise<unknown>[] = [
        queryClient.invalidateQueries({
          queryKey: queryKeys.capabilities(targetEndpoint, targetScope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionDefaults(targetEndpoint, targetScope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.providerModels(targetEndpoint, targetScope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.providerCatalog(targetEndpoint, targetScope),
        }),
      ];
      if (canTouchSharedEndpoint) {
        invalidations.push(
          queryClient.invalidateQueries({ queryKey: queryKeys.key('sessions', targetEndpoint) }),
        );
      }
      void Promise.allSettled(invalidations);
    },
  });
}
