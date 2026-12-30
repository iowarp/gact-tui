import { unattendedTrustSchema, type SessionSetting, type UnattendedTrust } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { queryKeys } from '@/lib/query-keys';
import { SETTING_KEYS } from '@/lib/session-settings';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';
import { useSessionSettings } from './use-session-settings';
import { t } from '@lingui/core/macro';

/** What a person picked before the conversation exists; it is sent with the first message. */
export interface UnattendedTrustDraft {
  value: UnattendedTrust | undefined;
  onChange: (value: UnattendedTrust) => void;
}

/**
 * What answers a question of trust in a plugin when nobody is asked: the conversation's own
 * setting, or the one a new conversation starts with until it is picked in the draft.
 */
export function useUnattendedTrust(sessionId: string, draft: UnattendedTrustDraft) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const { view, update } = useSessionSettings(sessionId);
  const started = useQuery({
    queryKey: queryKeys.key('session-settings', settings.endpoint, 'new'),
    queryFn: ({ signal }) => repository.newSessionSettings(signal),
    enabled: !sessionId,
    refetchOnMount: 'always',
  });
  const setting: SessionSetting | undefined = (sessionId ? view.data : started.data)?.settings[
    SETTING_KEYS.unattendedTrust
  ];
  const stored = unattendedTrustSchema.safeParse(setting?.value).data;
  return {
    /** Undefined while it is read, and with a service that has no such setting. */
    value: sessionId ? stored : (draft.value ?? stored),
    /** An operator chose it for everyone. */
    locked: setting?.source === 'managed' ? setting : undefined,
    pending: update.isPending,
    choose: (value: UnattendedTrust) => {
      if (!sessionId) {
        draft.onChange(value);
        return;
      }
      update.mutate(
        { [SETTING_KEYS.unattendedTrust]: value },
        {
          onError: (error) =>
            toast.error(t`The conversation was not changed`, { description: error.message }),
        },
      );
    },
  };
}
