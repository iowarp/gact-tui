import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  groupBehaviors,
  readModes,
  storedModes,
  withMode,
  type BehaviorGroup,
} from '@/lib/behavior-modes';
import { queryKeys } from '@/lib/query-keys';
import { SETTING_KEYS } from '@/lib/session-settings';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import type { BehaviorMode, BehaviorModes, SessionSetting } from '@clio/core/v3';
import { useRepository } from './use-repository';
import { useSessionSettings } from './use-session-settings';

/** How often what behaviors did is read again while the agent works. Unit: ms. */
const WORKING_REFETCH_MS = 4_000;

export interface BehaviorModeControl {
  groups: readonly BehaviorGroup[];
  /** What this conversation sets itself. */
  own: BehaviorModes;
  /** What holds, the service's own setting included. */
  effective: BehaviorModes;
  /** An operator chose it for everyone. */
  locked?: SessionSetting;
  pending: boolean;
  loading: boolean;
  /** Reading them failed. */
  error: Error | null;
  /** A change was refused. */
  refused: Error | null;
  retry: () => void;
  set: (of: { plugin?: string; behavior?: string }, mode: BehaviorMode) => void;
}

/** The behaviors a conversation has, and the person's On, Watch or Off for each. */
export function useBehaviorModes(sessionId: string): BehaviorModeControl {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { view, update } = useSessionSettings(sessionId);
  const key = queryKeys.key('hook-inspection', settings.endpoint, sessionId, 'behaviors');
  const behaviors = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => repository.behaviors(sessionId, signal),
    refetchOnMount: 'always',
  });
  const setting = view.data?.settings[SETTING_KEYS.behaviors];
  const own = readModes(view.data?.own[SETTING_KEYS.behaviors]);
  return {
    groups: groupBehaviors(behaviors.data ?? []),
    own,
    effective: readModes(setting?.value),
    locked: setting?.source === 'managed' ? setting : undefined,
    pending: update.isPending,
    loading: behaviors.isPending || view.isPending,
    error: behaviors.error ?? view.error,
    refused: update.error,
    retry: () => {
      void behaviors.refetch();
      void view.refetch();
    },
    set: (of, mode) =>
      update.mutate(
        { [SETTING_KEYS.behaviors]: storedModes(withMode(own, of, mode)) },
        { onSuccess: () => void queryClient.invalidateQueries({ queryKey: key }) },
      ),
  };
}

/** What behaviors did in a conversation and its subagents, read again while the agent works. */
export function usePluginActivity(sessionId: string) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const working = useLiveStore((state) => state.entities.sessions[sessionId]?.state === 'running');
  return useQuery({
    queryKey: queryKeys.key('hook-inspection', settings.endpoint, sessionId, 'activity'),
    queryFn: ({ signal }) => repository.pluginActivity(sessionId, signal),
    refetchInterval: working ? WORKING_REFETCH_MS : false,
    refetchOnMount: 'always',
  });
}
