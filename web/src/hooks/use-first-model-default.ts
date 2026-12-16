import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { compactModelName, type ClioModelOption } from '@/lib/model-options';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { t, ph } from '@lingui/core/macro';

/** Shared session-defaults query for new conversations, Code threads, and Settings. */
export function useSessionDefaults(enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('session-defaults', settings.endpoint),
    queryFn: ({ signal }) => repository.sessionDefaults(signal),
    enabled,
  });
}

/**
 * Keeps the first model a person picks as their default while they have none, so a
 * new conversation and a new Code thread start on it instead of asking again. With a
 * default already set, a pick stays the conversation's own.
 */
export function useFirstModelDefault(): (option: ClioModelOption) => void {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const queryKey = queryKeys.key('session-defaults', settings.endpoint);
  const defaults = useSessionDefaults();
  const keep = useMutation({
    mutationFn: (option: ClioModelOption) =>
      repository.updateSessionDefaults({ provider_id: option.providerId, model_id: option.id }),
    onSuccess: (value, option) => {
      queryClient.setQueryData(queryKey, value);
      const name = compactModelName(option.id, option.label);
      toast.success(t`${ph({ name })} is now your default model`, {
        description: t`New conversations and Code threads start on it. Change it in Settings > Session defaults.`,
      });
    },
  });
  return (option) => {
    if (!defaults.data || defaults.data.model_id || keep.isPending) return;
    if (option.kind === 'provider' || !option.available) return;
    keep.mutate(option);
  };
}
