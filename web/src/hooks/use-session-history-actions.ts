import type { CheckpointRewind } from '@clio/core/v3';
import { reportFailure } from '@/lib/behavior-refusal';
import { resetSessionActivityQueries } from '@/lib/conditional-poll';
import { codeWorktreeWorkspaceId } from '@/components/clio/code/code-api';
import { externalAgentQueryKeys } from '@/lib/external-agents';
import { resetA2uiSessionProcessors } from '@/lib/a2ui/registry-store';
import { queryKeys } from '@/lib/query-keys';
import { retireReloadTranscript } from '@/lib/session-reload-cache';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useLiveStore } from '@/store/live-store';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from './use-connection-action-origin';
import { invalidateFlowRunsForHistoryRestore, knownParentSessionId } from './use-flow-run';
import { scienceLogQueryKey } from './use-science-log';
import { useRepository } from './use-repository';
import { plural, t, ph } from '@lingui/core/macro';

interface HistoryActionOrigin extends ConnectionActionOrigin {
  sessionId: string;
  workspaceId: string;
  visit: number;
}

/** Authoritative branching and destructive transcript-history mutations for the focused session. */
export function useSessionHistoryActions(sessionId: string, workspaceId: string) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const {
    scope,
    endpoint,
    captureOrigin: captureConnectionOrigin,
    isOriginConnection,
    canApplyLiveUi,
    canInvalidateEndpointCache,
  } = useConnectionActionOrigin();
  const removeSessionMessages = useLiveStore((state) => state.removeSessionMessages);
  const activeTargetRef = useRef({
    scope,
    sessionId,
    workspaceId,
    visit: 0,
  });

  useLayoutEffect(() => {
    const current = activeTargetRef.current;
    if (
      current.scope === scope &&
      current.sessionId === sessionId &&
      current.workspaceId === workspaceId
    ) {
      return;
    }
    activeTargetRef.current = {
      scope,
      sessionId,
      workspaceId,
      visit: current.visit + 1,
    };
  }, [scope, sessionId, workspaceId]);

  const captureOrigin = (): HistoryActionOrigin => {
    const connectionOrigin = captureConnectionOrigin();
    const current = activeTargetRef.current;
    const visit =
      current.scope === connectionOrigin.scope &&
      current.sessionId === sessionId &&
      current.workspaceId === workspaceId
        ? current.visit
        : current.visit + 1;
    return {
      ...connectionOrigin,
      sessionId,
      workspaceId,
      visit,
    };
  };

  const canApplySessionUi = (origin: HistoryActionOrigin | undefined) => {
    if (!canApplyLiveUi(origin)) return false;
    if (!origin) return true;
    const current = activeTargetRef.current;
    return (
      current.scope === origin.scope &&
      current.sessionId === origin.sessionId &&
      current.workspaceId === origin.workspaceId &&
      current.visit === origin.visit
    );
  };

  const refreshFocusedSession = async (
    targetEndpoint = endpoint,
    targetSessionId = sessionId,
    targetWorkspaceId = workspaceId,
    targetScope = scope,
  ) => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.transcript(targetScope, targetSessionId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('sessions', targetEndpoint, targetWorkspaceId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.key('sessions', targetEndpoint, 'all'),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.sessionObservability(targetScope, targetSessionId),
        predicate: (query) => query.queryKey[3] !== 'processes',
      }),
      resetSessionActivityQueries(queryClient, targetEndpoint, targetSessionId, {
        scope: targetScope,
        includeFamilyProvenance: true,
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.sessionArtifacts(targetScope, targetSessionId),
      }),
      queryClient.invalidateQueries({
        queryKey: scienceLogQueryKey(targetScope, targetSessionId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.sessionContext(targetScope, targetSessionId),
      }),
    ]);
  };

  const applyMessageRemoval = (
    origin: HistoryActionOrigin | undefined,
    deletedMessageIds: readonly string[],
    successMessage: string,
  ) => {
    const targetScope = origin?.scope ?? scope;
    const targetSessionId = origin?.sessionId ?? sessionId;
    retireReloadTranscript(
      targetScope,
      targetSessionId,
      queryClient.getQueryData(queryKeys.transcriptPage(targetScope, targetSessionId)),
    );
    if (!isOriginConnection(origin)) return;
    if (deletedMessageIds.length > 0) {
      resetA2uiSessionProcessors(targetSessionId, targetScope);
      removeSessionMessages(targetSessionId, deletedMessageIds);
    }
    if (canApplySessionUi(origin)) toast.success(successMessage);
  };

  const reportActionError = (
    origin: HistoryActionOrigin | undefined,
    title: string,
    error: Error,
  ) => {
    if (!canApplySessionUi(origin)) return;
    reportFailure(title, error);
  };

  const invalidateOriginSession = async (
    origin: HistoryActionOrigin | undefined,
    options?: {
      includeSessionFamily?: boolean;
      includeExternalAgent?: boolean;
      includeFlowRuns?: boolean;
    },
  ) => {
    const targetScope = origin?.scope ?? scope;
    const targetEndpoint = origin?.endpoint ?? endpoint;
    const targetSessionId = origin?.sessionId ?? sessionId;
    const targetWorkspaceId = origin?.workspaceId ?? workspaceId;
    const invalidations: Promise<unknown>[] = [];
    if (canInvalidateEndpointCache(origin)) {
      invalidations.push(
        refreshFocusedSession(targetEndpoint, targetSessionId, targetWorkspaceId, targetScope),
      );
      if (options?.includeSessionFamily) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: queryKeys.sessionFamily(targetEndpoint, targetSessionId),
          }),
        );
      }
    } else {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: queryKeys.transcript(targetScope, targetSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionArtifacts(targetScope, targetSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: scienceLogQueryKey(targetScope, targetSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionObservability(targetScope, targetSessionId),
          predicate: (query) => query.queryKey[3] !== 'processes',
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionContext(targetScope, targetSessionId),
        }),
        resetSessionActivityQueries(queryClient, targetEndpoint, targetSessionId, {
          scope: targetScope,
          includeFamilyProvenance: true,
        }),
      );
    }
    if (options?.includeExternalAgent) {
      const worktreeWid = codeWorktreeWorkspaceId(targetSessionId);
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.settings(targetScope, targetSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.diff(targetScope, targetSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.sessionsPrefix(targetScope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('workspace-files', targetEndpoint, worktreeWid),
        }),
      );
    }
    if (options?.includeFlowRuns) {
      invalidations.push(
        invalidateFlowRunsForHistoryRestore(queryClient, targetScope, {
          sessionId: targetSessionId,
          parentSessionId: knownParentSessionId(
            queryClient,
            targetEndpoint,
            targetSessionId,
            isOriginConnection(origin),
          ),
        }),
      );
    }
    await Promise.all(invalidations);
  };

  const scopedActionKey = (action: string) =>
    [...queryKeys.sessionAction(endpoint, sessionId, action), scope] as const;

  const fork = useMutation({
    mutationKey: scopedActionKey('fork'),
    onMutate: captureOrigin,
    mutationFn: (atMessageId?: string) =>
      repository.forkSession(sessionId, atMessageId ? { at_message_id: atMessageId } : {}),
    onSuccess: async (forked, _variables, origin) => {
      if (canInvalidateEndpointCache(origin)) {
        const targetEndpoint = origin?.endpoint ?? endpoint;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.key('workspaces', targetEndpoint) }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('sessions', targetEndpoint, 'all'),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('sessions', targetEndpoint, forked.workspace_id),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('sessions', targetEndpoint, 'family'),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('session-pages', targetEndpoint),
          }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('session-directory', targetEndpoint),
          }),
        ]);
      }
      if (!canApplySessionUi(origin)) return;
      toast.success(t`Branched into ${ph({ title: forked.title })}`);
      await navigate(
        `/workspaces/${encodeURIComponent(forked.workspace_id)}/sessions/${encodeURIComponent(forked.id)}`,
      );
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to branch this session`, error),
  });

  const compact = useMutation({
    mutationKey: scopedActionKey('compact'),
    onMutate: captureOrigin,
    mutationFn: () => repository.compactSession(sessionId),
    onSuccess: async (result, _variables, origin) => {
      await invalidateOriginSession(origin);
      if (!canApplySessionUi(origin)) return;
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
    mutationKey: scopedActionKey('undo'),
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
      await invalidateOriginSession(origin, { includeFlowRuns: true });
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to remove the last message`, error),
  });

  const rewind = useMutation({
    mutationKey: scopedActionKey('rewind'),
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
      await invalidateOriginSession(origin, { includeFlowRuns: true });
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to rewind this conversation`, error),
  });

  const restore = useMutation({
    mutationKey: scopedActionKey('restore'),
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
        includeFlowRuns: true,
      });
    },
  });

  const share = useMutation({
    mutationKey: scopedActionKey('share'),
    onMutate: captureOrigin,
    mutationFn: async (ttlSeconds: number) => {
      const origin = captureOrigin();
      const result = await repository.shareSession(sessionId, ttlSeconds);
      return { ...result, url: new URL(result.url, origin.endpoint).toString() };
    },
    onError: (error, _variables, origin) =>
      reportActionError(origin, t`Unable to create a share link`, error),
  });

  const isPending = [compact, fork, restore, rewind, share, undo].some(
    (action) => action.isPending,
  );
  return { compact, fork, restore, rewind, share, undo, isPending };
}
