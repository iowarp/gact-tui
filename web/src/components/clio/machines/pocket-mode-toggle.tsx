import { TransportError, type Session } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CodeXmlIcon, FlaskConicalIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { SegmentedControl } from '../primitives/segmented-control';

type PocketMode = 'science' | 'coding';

function normalizePocketMode(mode: Session['conversation_mode'] | undefined): PocketMode {
  return mode === 'coding' ? 'coding' : 'science';
}

function newestSession(live: Session | undefined, fetched: Session | undefined): Session | undefined {
  if (!live) return fetched;
  if (!fetched) return live;
  return live.updated_at >= fetched.updated_at ? live : fetched;
}

/** Science or Coding. Updates the open conversation's mode, or the new-session default when none is open. */
export function PocketModeToggle({
  activeSessionId,
  activeWorkspaceId,
  className,
}: {
  activeSessionId?: string;
  activeWorkspaceId?: string;
  className?: string;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { scope, captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  const replaceSnapshots = useLiveStore((state) => state.replaceSnapshots);
  const liveSession = useLiveStore((state) =>
    activeSessionId ? state.entities.sessions[activeSessionId] : undefined,
  );
  const sessionQuery = useQuery({
    queryKey: queryKeys.key('session', settings.endpoint, activeSessionId ?? ''),
    queryFn: ({ signal }) => repository.session(activeSessionId!, activeWorkspaceId!, signal),
    enabled: Boolean(activeSessionId && activeWorkspaceId),
  });
  const defaults = useQuery({
    queryKey: queryKeys.sessionDefaults(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.sessionDefaults(signal),
    enabled: !activeSessionId,
  });

  const currentSession = activeSessionId
    ? newestSession(liveSession, sessionQuery.data)
    : undefined;
  const value: PocketMode = activeSessionId
    ? normalizePocketMode(currentSession?.conversation_mode)
    : normalizePocketMode(defaults.data?.conversation_mode);

  const updateSessionMode = useMutation({
    mutationFn: ({ sessionId, mode }: { sessionId: string; mode: PocketMode }) =>
      repository.updateSession(sessionId, { conversation_mode: mode }),
    onSuccess: (updated) => {
      replaceSnapshots({
        sessions: { ...useLiveStore.getState().entities.sessions, [updated.id]: updated },
      });
      queryClient.setQueryData(queryKeys.key('session', settings.endpoint, updated.id), updated);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('sessions', settings.endpoint, updated.workspace_id),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('session-agent', settings.endpoint, updated.id),
      });
    },
    onError: (error) => {
      if (error instanceof TransportError && error.code === 'agent_unavailable') {
        toast.error(t`This conversation runs a fixed helper agent whose mode cannot change.`);
        return;
      }
      toast.error(t`Could not change the conversation mode.`, {
        description: error instanceof Error && error.message ? error.message : undefined,
      });
    },
  });

  const updateDefaultMode = useMutation({
    mutationFn: (mode: PocketMode) =>
      repository.updateSessionDefaults({ conversation_mode: mode }),
    onMutate: () => ({ origin: captureOrigin() }),
    onSuccess: (updated, _mode, context) => {
      const targetEndpoint = context?.origin.endpoint ?? settings.endpoint;
      const targetScope = context?.origin.scope ?? scope;
      queryClient.setQueryData(queryKeys.sessionDefaults(targetEndpoint, targetScope), updated);
    },
    onError: (error, _mode, context) => {
      if (!canApplyLiveUi(context?.origin)) return;
      toast.error(t`Could not change the default conversation mode.`, {
        description: error instanceof Error && error.message ? error.message : undefined,
      });
    },
  });

  const pending = updateSessionMode.isPending || updateDefaultMode.isPending;

  const handleValueChange = (next: PocketMode) => {
    if (pending || next === value) return;
    if (activeSessionId) {
      updateSessionMode.mutate({ sessionId: activeSessionId, mode: next });
      return;
    }
    updateDefaultMode.mutate(next);
  };

  return (
    <SegmentedControl<PocketMode>
      className={className}
      iconOnly
      label={t`Mode`}
      onValueChange={handleValueChange}
      options={[
        {
          value: 'science',
          label: t`Science mode`,
          icon: <FlaskConicalIcon />,
          disabled: pending,
        },
        {
          value: 'coding',
          label: t`Coding mode`,
          icon: <CodeXmlIcon />,
          unavailable: t`Coding mode, work in progress`,
        },
      ]}
      radiogroup
      size="mode"
      value={value}
    />
  );
}
