import type { CheckpointRewind } from '@clio/core/v3';
import { connectionScope } from '@/lib/connection-scope';
import { externalAgentQueryKeys } from '@/lib/external-agents';
import { queryKeys } from '@/lib/query-keys';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { useRepository } from './use-repository';
import { plural, t, ph } from '@lingui/core/macro';

/** Authoritative branching and destructive transcript-history mutations for the focused session. */
export function useSessionHistoryActions(sessionId: string, workspaceId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const currentConnectionRef = useRef({ scope, endpoint: settings.endpoint });
  useLayoutEffect(() => {
    currentConnectionRef.current = { scope, endpoint: settings.endpoint };
  }, [scope, settings.endpoint]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const removeSessionMessages = useLiveStore((state) => state.removeSessionMessages);

  const refreshFocusedSession = async (
    targetEndpoint = settings.endpoint,
    targetSessionId = sessionId,
    targetWorkspaceId = workspaceId,
  ) => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('transcript', targetEndpoint, targetSessionId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('sessions', targetEndpoint, targetWorkspaceId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('sessions', targetEndpoint, 'all'),
      }),
    ]);
  };

  const fork = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'fork'),
    mutationFn: (atMessageId?: string) =>
      repository.forkSession(sessionId, atMessageId ? { at_message_id: atMessageId } : {}),
    onSuccess: async (forked) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.key('workspaces', settings.endpoint) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', settings.endpoint, 'all'),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', settings.endpoint, forked.workspace_id),
        }),
      ]);
      toast.success(t`Branched into ${ph({ title: forked.title })}`);
      await navigate(
        `/workspaces/${encodeURIComponent(forked.workspace_id)}/sessions/${encodeURIComponent(forked.id)}`,
      );
    },
    onError: (error) =>
      toast.error(t`Unable to branch this session`, { description: error.message }),
  });

  const compact = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'compact'),
    mutationFn: () => repository.compactSession(sessionId),
    onSuccess: async (result) => {
      await refreshFocusedSession();
      if (result.compacted) toast.success(t`Conversation compacted`);
      else
        toast.info(t`Conversation was not compacted`, {
          description: result.reason ?? t`The service did not report a reason.`,
        });
    },
    onError: (error) =>
      toast.error(t`Unable to compact this conversation`, { description: error.message }),
  });

  const undo = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'undo'),
    mutationFn: () => repository.undoSession(sessionId),
    onSuccess: async (result) => {
      removeSessionMessages(sessionId, result.deleted_message_ids);
      await refreshFocusedSession();
      toast.success(
        plural(result.deleted_message_ids.length, {
          1: 'Last message removed',
          other: '# messages removed',
        }),
      );
    },
    onError: (error) =>
      toast.error(t`Unable to remove the last message`, { description: error.message }),
  });

  const rewind = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'rewind'),
    mutationFn: (messageId: string) => repository.rewindSession(sessionId, messageId),
    onSuccess: async (result) => {
      removeSessionMessages(sessionId, result.deleted_message_ids);
      await refreshFocusedSession();
      toast.success(
        plural(result.deleted_message_ids.length, {
          1: 'One later message removed',
          other: '# later messages removed',
        }),
      );
    },
    onError: (error) =>
      toast.error(t`Unable to rewind this conversation`, { description: error.message }),
  });

  const restore = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'rewind'),
    onMutate: () => ({
      scope,
      endpoint: settings.endpoint,
      sessionId,
      workspaceId,
    }),
    mutationFn: (target: CheckpointRewind) => repository.restoreCheckpoint(sessionId, target),
    onSuccess: (result, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      const targetSessionId = context?.sessionId ?? sessionId;
      if (!mountedRef.current || currentConnectionRef.current.scope !== targetScope) return;
      removeSessionMessages(targetSessionId, result.deleted_message_ids);
      toast.success(t`Restored`);
    },
    onError: (error, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      if (!mountedRef.current || currentConnectionRef.current.scope !== targetScope) return;
      toast.error(t`Restore failed`, { description: error.message });
    },
    onSettled: async (_data, _error, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      const targetEndpoint = context?.endpoint ?? settings.endpoint;
      const targetSessionId = context?.sessionId ?? sessionId;
      const targetWorkspaceId = context?.workspaceId ?? workspaceId;
      const isActiveScope = mountedRef.current && currentConnectionRef.current.scope === targetScope;
      const endpointInvalidations =
        isActiveScope || currentConnectionRef.current.endpoint !== targetEndpoint
          ? [
              refreshFocusedSession(targetEndpoint, targetSessionId, targetWorkspaceId),
              queryClient.invalidateQueries({
                queryKey: queryKeys.sessionFamily(targetEndpoint, targetSessionId),
              }),
            ]
          : [];
      // A failed request may have left a recovery intent on the peer.
      await Promise.all([
        ...endpointInvalidations,
        ...[
          externalAgentQueryKeys.settings(targetScope, targetSessionId),
          externalAgentQueryKeys.diff(targetScope, targetSessionId),
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ]);
    },
  });

  const share = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'share'),
    mutationFn: async (ttlSeconds: number) => {
      const result = await repository.shareSession(sessionId, ttlSeconds);
      return { ...result, url: new URL(result.url, settings.endpoint).toString() };
    },
    onError: (error) =>
      toast.error(t`Unable to create a share link`, { description: error.message }),
  });

  const isPending = [compact, fork, restore, rewind, share, undo].some((action) => action.isPending);
  return { compact, fork, restore, rewind, share, undo, isPending };
}
