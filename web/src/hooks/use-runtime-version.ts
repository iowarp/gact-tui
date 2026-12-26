import { useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { displayReleaseVersion } from '@/lib/release-version';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * The connected agent's release version, read from the same capabilities
 * entry every other surface uses, so opening a menu never adds a request
 * when the answer is already cached.
 */
export function useRuntimeVersion(): { version?: string; pending: boolean } {
  const repository = useRepository();
  const { credentialsReady = true, settings } = useConnectionSettings();
  const capabilities = useQuery({
    enabled: credentialsReady,
    queryKey: queryKeys.capabilities(settings.endpoint, connectionScope(settings)),
    queryFn: ({ signal }) => repository.capabilities(signal),
  });
  return {
    version: displayReleaseVersion(capabilities.data?.service?.version),
    pending: capabilities.isPending,
  };
}
