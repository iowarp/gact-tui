import { useQuery } from '@tanstack/react-query';
import { t } from '@lingui/core/macro';
import { usePluginNames } from '@/hooks/use-plugin-names';
import { useRepository } from '@/hooks/use-repository';
import { behaviorSource } from '@/lib/plugin-card-text';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings, useHasConnection } from '@/providers/connection-provider';

const NAMES_STALE_MS = 60_000;

/**
 * How a person reads the id of a behavior in a record: its author's title and its plugin. The
 * conversation's own list has them. A behavior that is gone by now, or a record read without a
 * service, is named from its id.
 */
export function useBehaviorSource(hook: string | undefined, sessionId: string | undefined): string {
  const repository = useRepository();
  const connected = useHasConnection();
  const { settings } = useConnectionSettings();
  const { nameOf } = usePluginNames();
  const known = useQuery({
    queryKey: queryKeys.key('hook-inspection', settings.endpoint, sessionId),
    queryFn: ({ signal }) => repository.hooks(signal, sessionId),
    enabled: connected && Boolean(hook && sessionId),
    staleTime: NAMES_STALE_MS,
  });
  if (!hook) return t`a plugin’s behavior`;
  const row = known.data?.hooks.find(({ id }) => id === hook);
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return behaviorSource({ hook, title: text(row?.title), plugin: text(row?.plugin) }, nameOf);
}
