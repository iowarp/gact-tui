import { TransportError, type SessionSettings, type SessionSettingsPatch } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/**
 * A conversation's settings with their sources, and the one way to change them. The same
 * settings a script gives (`tool_policy`, `fast_model`, ...). The live stream rereads them
 * when anyone changes them.
 */
export function useSessionSettings(sessionId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const key = queryKeys.key('session-settings', settings.endpoint, sessionId);
  const view = useQuery({
    queryKey: key,
    enabled: Boolean(sessionId),
    queryFn: ({ signal }) => repository.sessionSettings(sessionId, signal),
    // Another window or a script may have changed them while this one was closed.
    refetchOnMount: 'always',
    retry: (count, error) => !settingsNotOffered(error) && count < 2,
  });
  const update = useMutation({
    mutationFn: (changes: SessionSettingsPatch) =>
      repository.updateSessionSettings(sessionId, changes),
    onSuccess: (next: SessionSettings) => queryClient.setQueryData(key, next),
  });
  return { view, update };
}

/** An older service has no settings of one conversation. */
export function settingsNotOffered(error: Error | null): boolean {
  return error instanceof TransportError && error.status === 404;
}
