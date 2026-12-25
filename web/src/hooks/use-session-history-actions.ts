import type { CheckpointRewind } from '@clio/core/v3';
import { connectionScope } from '@/lib/connection-scope';
import { externalAgentQueryKeys } from '@/lib/external-agents';
import { queryKeys } from '@/lib/query-keys';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { useRepository } from './use-repository';
import { plural, t, ph } from '@lingui/core/macro';

interface HistoryActionOrigin {
  scope: string;
  endpoint: string;
  sessionId: string;
  workspaceId: string;
}

/** Authoritative branching and destructive transcript-history mutations for the focused session. */
export function useSessionHistoryActions(sessionId: string, workspaceId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { settings, getCurrentSettings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const removeSessionMessages = useLiveStore((state) => state.removeSessionMessages);

  const captureOrigin = (): HistoryActionOrigin => ({
    scope,
    endpoint: settings.endpoint,
    sessionId,
    workspaceId,
  });

  const liveConnection = () => {
    const live = getCurrentSettings();
    return { scope: connectionScope(live), endpoint: live.endpoint };
  };

  const isOriginConnection = (origin?: HistoryActionOrigin) =>
    liveConnection().scope === (origin?.scope ?? scope);

  const canApplyLiveUi = (origin?: HistoryActionOrigin) =>
    mountedRef.current && isOriginConnection(origin);

  const canInvalidateEndpointCache = (origin?: HistoryActionOrigin) => {
    const targetScope = origin?.scope ?? scope;
    const targetEndpoint = origin?.endpoint ?? settings.endpoint;
    const live = liveConnection();
    return live.scope === targetScope || live.endpoint !== targetEndpoint;
  };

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

  const applyMessageRemoval = (
    origin: HistoryActionOrigin | undefined,
    deletedMessageIds: readonly string[],
    successMessage: string,
  ) => {
    if (!isOriginConnection(origin)) return;
    const targetSessionId = origin?.sessionId ?? sessionId;
    removeSessionMessages(targetSessionId, deletedMessageIds);
    if (mountedRef.current) toast.success(successMessage);
  };

  const reportActionError = (
    origin: HistoryActionOrigin | undefined,
    title: string,
    error: Error,
  ) => {
    if (!canApplyLiveUi(origin)) return;
    toast.error(title, { description: error.message });
  };

  const invalidateOriginSession = async (
    origin: HistoryActionOrigin | undefined,
    options?: { includeSessionFamily?: boolean; includeExternalAgent?: boolean },
  ) => {
    const targetScope = origin?.scope ?? scope;
    const targetEndpoint = origin?.endpoint ?? settings.endpoint;
    const targetSessionId = origin?.sessionId ?? sessionId;
    const targetWorkspaceId = origin?.workspaceId ?? workspaceId;
    const invalidations: Promise<unknown>[] = [];
    if (canInvalidateEndpointCache(origin)) {
      invalidations.push(refreshFocusedSession(targetEndpoint, targetSessionId, targetWorkspaceId));
      if (options?.includeSessionFamily) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionFamily(targetEndpoint, targetSessionId),
          }),
        );
      }
    }
    if (options?.includeExternalAgent) {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.settings(targetScope, targetSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.diff(targetScope, targetSessionId),
        }),
      );
    }
    await Promise.all(invalidations);
  };

  const fork = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'fork'),
    onMutate: captureOrigin,
    mutationFn: (atMessageId?: string) =>
      repository.forkSession(sessionId, atMessageId ? { at_message_id: atMessageId } : {}),
    onSuccess: async (forked, _variables, origin) => {
      if (canInvalidateEndpointCache(origin)) {
        const targetEndpoint = origin?.endpoint ?? settings.endpoint;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.key('workspaces', targetEndpoint) }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('sessions', targetEndpoint, 'all'),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('sessions', targetEndpoint, forked.workspace_id),
          }),
        ]);
      }
      if (!canApplyLiveUi(origin)) return;
      toast.success(t`Branched into ${ph({ title: forked.title })}`);
      await navigate(
        `/workspaces/${encodeURIComponent(forked.workspace_id)}/sessions/${encodeURIComponent(forked.id)}`,
      );
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to branch this session`, error),
  });

  const compact = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'compact'),
    onMutate: captureOrigin,
    mutationFn: () => repository.compactSession(sessionId),
    onSuccess: async (result, _variables, origin) => {
      await invalidateOriginSession(origin);
      if (!canApplyLiveUi(origin)) return;
      if (result.compacted) toast.success(t`Conversation compacted`);
      else
        toast.info(t`Conversation was not compacted`, {
          description: result.reason ?? t`The service did not report a reason.`,
        });
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to compact this conversation`, error),
  });

  const undo = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'undo'),
    onMutate: captureOrigin,
    mutationFn: () => repository.undoSession(sessionId),
    onSuccess: async (result, _variables, origin) => {
      applyMessageRemoval(
        origin,
        result.deleted_message_ids,
        plural(result.deleted_message_ids.length, {
          1: 'Last message removed',
          other: '# messages removed',
        }),
      );
      await invalidateOriginSession(origin);
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to remove the last message`, error),
  });

  const rewind = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'rewind'),
    onMutate: captureOrigin,
    mutationFn: (messageId: string) => repository.rewindSession(sessionId, messageId),
    onSuccess: async (result, _variables, origin) => {
      applyMessageRemoval(
        origin,
        result.deleted_message_ids,
        plural(result.deleted_message_ids.length, {
          1: 'One later message removed',
          other: '# later messages removed',
        }),
      );
      await invalidateOriginSession(origin);
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to rewind this conversation`, error),
  });

  const restore = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'rewind'),
    onMutate: captureOrigin,
    mutationFn: (target: CheckpointRewind) => repository.restoreCheckpoint(sessionId, target),
    onSuccess: (result, _variables, origin) => {
      applyMessageRemoval(origin, result.deleted_message_ids, t`Restored`);
    },
    onError: (error, _variables, origin) => reportActionError(origin, t`Restore failed`, error),
    onSettled: async (_data, _error, _variables, origin) => {
      // A failed request may have left a recovery intent on the peer.
      await invalidateOriginSession(origin, {
        includeSessionFamily: true,
        includeExternalAgent: true,
      });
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
