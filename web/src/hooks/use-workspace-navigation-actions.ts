import { queryKeys } from '@/lib/query-keys';
import { loadSessionReviewRenderer } from '@/lib/session-export/renderer-assets';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ResourceActions } from '@/components/clio/resource-dialogs';
import { useAvailableSessionNavigation } from '@/hooks/use-available-session-navigation';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from '@/hooks/use-connection-action-origin';
import { useStableEvent } from '@/hooks/use-stable-event';
import { useRepository } from '@/hooks/use-repository';
import { toast } from 'sonner';
import { inTauri } from '@/lib/transport/tauri-runtime';
import {
  closeEmbeddedTerminalsForSession,
  openWorkspaceFolder,
  openWorkspaceTerminal,
} from '@/tauri/workspace-terminal';
import { TransportError, type Session } from '@clio/core/v3';
import { resetSessionActivityQueries } from '@/lib/conditional-poll';
import {
  isPartialSessionDeleteFailure,
  partialSessionDeleteAffectedIds,
} from '@/lib/resource-delete';
import { dropReloadTranscript } from '@/lib/session-reload-cache';
import { retainedSessionScope } from '@/hooks/use-session-cache-retention';
import { useLiveStore } from '@/store/live-store';
import {
  clearSessionMoveRepair,
  collectKnownSessions,
  isRecoverableSessionMoveFailure,
  movedFromWorkspace,
  ownedManagedChildren,
  recordSessionMoveRepair,
  sessionMoveFailure,
} from '@/lib/session-move';
import { plural, t } from '@lingui/core/macro';

interface NavigationActionOrigin extends ConnectionActionOrigin {
  workspaceId: string;
}

/**
 * The workspace/session CRUD surface for navigation-owning components (command
 * menu, sidebar): create, rename, pin, archive, delete, export/import, plus
 * the query-invalidation refresh every mutation needs afterward.
 */
export function useWorkspaceNavigationActions(workspaceId: string, sessionId: string) {
  const navigate = useNavigate();
  const navigateToAvailableSession = useAvailableSessionNavigation();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const {
    captureOrigin,
    isOriginConnection,
    canApplyLiveUi,
    canInvalidateEndpointCache,
  } = useConnectionActionOrigin();
  // The open route and router are read when an action runs, so the actions keep
  // one identity across conversations and the memoized rail rows don't re-render
  // on every switch (`navigate` itself changes with each location).
  const route = useStableEvent(() => ({
    navigate,
    navigateToAvailableSession,
    sessionId,
    workspaceId,
  }));

  const captureActionOrigin = useCallback(
    (): NavigationActionOrigin => ({
      ...captureOrigin(),
      workspaceId: route().workspaceId,
    }),
    [captureOrigin, route],
  );

  const refreshNavigation = useCallback(
    async (
      targetWorkspaceId = route().workspaceId,
      origin: ConnectionActionOrigin = captureOrigin(),
    ) => {
      if (!canInvalidateEndpointCache(origin)) return;
      const targetEndpoint = origin.endpoint;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.key('workspaces', targetEndpoint) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', targetEndpoint, 'all'),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', targetEndpoint, targetWorkspaceId),
        }),
        // The open session's family, which the sidebar shows: the live stream
        // does not report renames or pins.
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
    },
    [canInvalidateEndpointCache, captureOrigin, queryClient, route],
  );

  const updateSessionIdentity = useCallback(
    async (
      id: string,
      patch: { title?: string; pinned?: boolean },
      origin: ConnectionActionOrigin,
    ) => {
      const updated = await repository.updateSession(id, patch);
      if (!isOriginConnection(origin)) return;
      // A live session owns its streamed row, so a list refetch alone cannot
      // update its name/pin. Apply only acknowledged identity fields; retain
      // any newer work state and other fields delivered while the request ran.
      useLiveStore.setState((state) => {
        const current = state.entities.sessions[id];
        if (!current) return state;
        return {
          entities: {
            ...state.entities,
            sessions: {
              ...state.entities.sessions,
              [id]: {
                ...current,
                ...(patch.title !== undefined ? { title: updated.title } : {}),
                ...(patch.pinned !== undefined ? { pinned: updated.pinned } : {}),
              },
            },
          },
        };
      });
    },
    [isOriginConnection, repository],
  );

  const reconcileAfterPartialDelete = useCallback(
    async (
      affectedSessionIds: Iterable<string>,
      workspacesToRefresh: Iterable<string>,
      origin: NavigationActionOrigin,
    ) => {
      const ids = [...new Set(affectedSessionIds)].filter(Boolean);
      if (isOriginConnection(origin) && ids.length > 0) {
        const live = useLiveStore.getState();
        for (const id of ids) {
          live.dropSessionData(id);
        }
        useLiveStore.setState((state) => {
          const nextSessions = { ...state.entities.sessions };
          const nextRevisions = { ...state.entities.revisions };
          let changed = false;
          for (const id of ids) {
            if (id in nextRevisions) {
              delete nextRevisions[id];
              changed = true;
            }
            if (id in nextSessions) {
              delete nextSessions[id];
              changed = true;
            }
          }
          return changed
            ? { entities: { ...state.entities, sessions: nextSessions, revisions: nextRevisions } }
            : state;
        });
      }
      if (!canInvalidateEndpointCache(origin)) return;
      const endpoint = origin.endpoint;
      const retained = retainedSessionScope(queryClient, origin.scope);
      const resets: Promise<unknown>[] = [];
      for (const id of ids) {
        retained?.snapshotSync.drop(id);
        dropReloadTranscript(endpoint, id);
        resets.push(
          resetSessionActivityQueries(queryClient, endpoint, id, {
            includeFamilyProvenance: true,
          }),
          queryClient.resetQueries({ queryKey: queryKeys.key('transcript', endpoint, id) }),
          queryClient.resetQueries({ queryKey: queryKeys.key('session-artifacts', endpoint, id) }),
          queryClient.resetQueries({ queryKey: queryKeys.key('session-context', endpoint, id) }),
          queryClient.resetQueries({
            queryKey: queryKeys.key('session-observability', endpoint, id),
          }),
          queryClient.resetQueries({
            queryKey: queryKeys.key('sessions', endpoint, 'family', id),
          }),
        );
      }
      const workspaces = [...new Set(workspacesToRefresh)].filter(Boolean);
      if (workspaces.length === 0) workspaces.push(origin.workspaceId);
      for (const wsId of workspaces) {
        resets.push(refreshNavigation(wsId, origin));
      }
      await Promise.all(resets);
    },
    [canInvalidateEndpointCache, isOriginConnection, queryClient, refreshNavigation],
  );

  const refreshTranscript = useCallback(
    async (targetSessionId: string, origin: NavigationActionOrigin = captureActionOrigin()) => {
      if (!canInvalidateEndpointCache(origin)) return;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('transcript', origin.endpoint, targetSessionId),
        }),
        refreshNavigation(origin.workspaceId, origin),
      ]);
    },
    [canInvalidateEndpointCache, captureActionOrigin, queryClient, refreshNavigation],
  );

  const refreshWorkspaceFolders = useCallback(
    async (targetWorkspaceId: string, origin: ConnectionActionOrigin = captureOrigin()) => {
      if (!canInvalidateEndpointCache(origin)) return;
      await Promise.all([
        refreshNavigation(targetWorkspaceId, origin),
        queryClient.invalidateQueries({
          predicate: ({ queryKey }) =>
            queryKey.includes(origin.endpoint) &&
            queryKey.includes(targetWorkspaceId) &&
            typeof queryKey[0] === 'string' &&
            queryKey[0].startsWith('workspace-'),
        }),
      ]);
    },
    [canInvalidateEndpointCache, captureOrigin, queryClient, refreshNavigation],
  );

  const navigationActions = useMemo<ResourceActions>(
    () => ({
      createWorkspace: async ({ name, rootPath }) => {
        const origin = captureActionOrigin();
        await repository.createWorkspace({ name, root_path: rootPath });
        await refreshNavigation(origin.workspaceId, origin);
      },
      renameWorkspace: async (targetWorkspaceId, name) => {
        const origin = captureActionOrigin();
        await repository.updateWorkspace(targetWorkspaceId, { name });
        await refreshNavigation(targetWorkspaceId, origin);
      },
      updateWorkspace: async (targetWorkspaceId, input) => {
        const origin = captureActionOrigin();
        await repository.updateWorkspace(targetWorkspaceId, input);
        await refreshWorkspaceFolders(targetWorkspaceId, origin);
      },
      grantWorkspaceFolder: async (targetWorkspaceId, path) => {
        const origin = captureActionOrigin();
        await repository.grantWorkspaceFolder(targetWorkspaceId, path);
        await refreshWorkspaceFolders(targetWorkspaceId, origin);
      },
      revokeWorkspaceFolder: async (targetWorkspaceId, path) => {
        const origin = captureActionOrigin();
        await repository.revokeWorkspaceFolder(targetWorkspaceId, path);
        await refreshWorkspaceFolders(targetWorkspaceId, origin);
      },
      renameSession: async (targetSessionId, title) => {
        const origin = captureActionOrigin();
        await updateSessionIdentity(targetSessionId, { title }, origin);
        await refreshNavigation(origin.workspaceId, origin);
      },
      setWorkspacePinned: async (targetWorkspaceId, pinned) => {
        const origin = captureActionOrigin();
        await repository.updateWorkspace(targetWorkspaceId, { pinned });
        await refreshNavigation(targetWorkspaceId, origin);
      },
      setSessionPinned: async (targetSessionId, pinned) => {
        const origin = captureActionOrigin();
        await updateSessionIdentity(targetSessionId, { pinned }, origin);
        await refreshNavigation(origin.workspaceId, origin);
      },
      archiveSession: async (targetSessionId) => {
        const origin = captureActionOrigin();
        await repository.updateSession(targetSessionId, { archived: true });
        if (canApplyLiveUi(origin) && targetSessionId === route().sessionId) {
          await route().navigateToAvailableSession();
          return;
        }
        await refreshNavigation(origin.workspaceId, origin);
      },
      forkSession: async (targetSessionId) => {
        const origin = captureActionOrigin();
        const forked = await repository.forkSession(targetSessionId, {});
        await refreshNavigation(forked.workspace_id, origin);
        if (!canApplyLiveUi(origin)) return;
        await route().navigate(
          `/workspaces/${encodeURIComponent(forked.workspace_id)}/sessions/${encodeURIComponent(forked.id)}`,
        );
      },
      moveSession: async (targetSessionId, targetWorkspaceId) => {
        const origin = captureActionOrigin();
        const knownBefore = collectKnownSessions(
          queryClient,
          origin.endpoint,
          useLiveStore.getState().entities.sessions,
          { includeInvalidated: true },
        );
        const previous = knownBefore.get(targetSessionId)?.workspace_id;
        let moved: Session;
        try {
          moved = await repository.moveSession(targetSessionId, targetWorkspaceId);
        } catch (error: unknown) {
          if (isOriginConnection(origin)) {
            if (isRecoverableSessionMoveFailure(error)) {
              recordSessionMoveRepair(origin.scope, targetSessionId, {
                targetWorkspaceId,
                fromWorkspaceId: previous ?? origin.workspaceId,
              });
              const workspacesToRefresh = new Set(
                [previous, origin.workspaceId, targetWorkspaceId].filter(
                  (id): id is string => Boolean(id),
                ),
              );
              await Promise.allSettled(
                [...workspacesToRefresh].map((workspaceId) =>
                  refreshNavigation(workspaceId, origin),
                ),
              );
            } else if (error instanceof TransportError && error.code === 'not_found') {
              clearSessionMoveRepair(origin.scope, targetSessionId);
            }
          }
          throw sessionMoveFailure(error);
        }
        const previousRepair = isOriginConnection(origin)
          ? clearSessionMoveRepair(origin.scope, targetSessionId)
          : undefined;
        const ownedChildren = ownedManagedChildren(targetSessionId, knownBefore.values());
        const affectedWorkspaces = new Set<string>();
        const from = movedFromWorkspace(moved) ?? previous ?? origin.workspaceId;
        if (from) affectedWorkspaces.add(from);
        if (previousRepair?.fromWorkspaceId) affectedWorkspaces.add(previousRepair.fromWorkspaceId);
        affectedWorkspaces.add(moved.workspace_id);
        for (const child of ownedChildren) {
          if (child.workspace_id) affectedWorkspaces.add(child.workspace_id);
        }
        if (isOriginConnection(origin)) {
          const ownedIds = new Set(ownedChildren.map((child) => child.id));
          useLiveStore.setState((state) => {
            let changed = false;
            const sessions = { ...state.entities.sessions };
            const current = sessions[targetSessionId];
            if (current && current.workspace_id !== moved.workspace_id) {
              sessions[targetSessionId] = { ...current, workspace_id: moved.workspace_id };
              changed = true;
            }
            for (const childId of ownedIds) {
              const child = sessions[childId];
              if (child && child.workspace_id !== moved.workspace_id) {
                sessions[childId] = { ...child, workspace_id: moved.workspace_id };
                changed = true;
              }
            }
            if (!changed) return state;
            return {
              entities: {
                ...state.entities,
                sessions,
              },
            };
          });
        }
        await Promise.all(
          [...affectedWorkspaces].map((workspaceId) => refreshNavigation(workspaceId, origin)),
        );
        if (!canApplyLiveUi(origin)) return;
        const open = route();
        if (targetSessionId === open.sessionId && moved.workspace_id !== open.workspaceId) {
          await open.navigate(
            `/workspaces/${encodeURIComponent(moved.workspace_id)}/sessions/${encodeURIComponent(moved.id)}`,
            { replace: true },
          );
        }
      },
      shareSession: async (targetSessionId, ttlSeconds) => {
        const origin = captureActionOrigin();
        const shared = await repository.shareSession(targetSessionId, ttlSeconds);
        return new URL(shared.url, origin.endpoint).toString();
      },
      compactSession: async (targetSessionId) => {
        const origin = captureActionOrigin();
        const result = await repository.compactSession(targetSessionId);
        await refreshTranscript(targetSessionId, origin);
        if (!canApplyLiveUi(origin)) return;
        if (result.compacted) toast.success(t`Conversation compacted`);
        else
          toast.info(t`Conversation was not compacted`, {
            description: result.reason ?? t`The service did not report a reason.`,
          });
      },
      undoSession: async (targetSessionId) => {
        const origin = captureActionOrigin();
        const result = await repository.undoSession(targetSessionId);
        if (isOriginConnection(origin)) {
          useLiveStore.getState().removeSessionMessages(targetSessionId, result.deleted_message_ids);
        }
        await refreshTranscript(targetSessionId, origin);
        if (!canApplyLiveUi(origin)) return;
        toast.success(
          plural(result.deleted_message_ids.length, {
            1: 'Last message removed',
            other: '# messages removed',
          }),
        );
      },
      openSystemTerminal: inTauri()
        ? async (workspacePath) => {
            try {
              await openWorkspaceTerminal(workspacePath);
            } catch (error) {
              toast.error(t`Could not open the workspace terminal`, {
                description:
                  error instanceof Error
                    ? error.message
                    : t`No supported terminal could be started.`,
              });
            }
          }
        : undefined,
      openSystemFolder: inTauri()
        ? async (workspacePath) => {
            try {
              await openWorkspaceFolder(workspacePath);
            } catch (error) {
              toast.error(t`Could not open the workspace folder`, {
                description:
                  error instanceof Error
                    ? error.message
                    : t`The file manager could not be started.`,
              });
            }
          }
        : undefined,
      restoreSession: async (targetSessionId) => {
        const origin = captureActionOrigin();
        await repository.updateSession(targetSessionId, { archived: false });
        await refreshNavigation(origin.workspaceId, origin);
      },
      deleteWorkspace: async (targetWorkspaceId) => {
        const origin = captureActionOrigin();
        const knownBefore = collectKnownSessions(
          queryClient,
          origin.endpoint,
          isOriginConnection(origin) ? useLiveStore.getState().entities.sessions : {},
          { includeInvalidated: true },
        );
        try {
          await repository.deleteWorkspace(targetWorkspaceId);
        } catch (error) {
          if (isPartialSessionDeleteFailure(error)) {
            const affectedIds = new Set<string>(partialSessionDeleteAffectedIds(error));
            const workspacesToRefresh = new Set<string>([targetWorkspaceId]);
            for (const candidate of knownBefore.values()) {
              if (candidate.workspace_id === targetWorkspaceId) {
                affectedIds.add(candidate.id);
                for (const child of ownedManagedChildren(candidate.id, knownBefore.values())) {
                  affectedIds.add(child.id);
                }
              }
            }
            for (const id of affectedIds) {
              const wsId = knownBefore.get(id)?.workspace_id;
              if (wsId) workspacesToRefresh.add(wsId);
            }
            await reconcileAfterPartialDelete(affectedIds, workspacesToRefresh, origin).catch(
              () => undefined,
            );
          }
          throw error;
        }
        if (canApplyLiveUi(origin) && targetWorkspaceId === route().workspaceId) {
          await route().navigateToAvailableSession();
          return;
        }
        await refreshNavigation(targetWorkspaceId, origin);
      },
      deleteSession: async (targetSessionId) => {
        const origin = captureActionOrigin();
        const knownBefore = collectKnownSessions(
          queryClient,
          origin.endpoint,
          isOriginConnection(origin) ? useLiveStore.getState().entities.sessions : {},
          { includeInvalidated: true },
        );
        const ownedChildren = ownedManagedChildren(targetSessionId, knownBefore.values());
        // Best-effort: an embedded terminal opened under this session must
        // not outlive it, even if its workbench tab was never explicitly
        // closed. Never blocks the actual delete on pty teardown.
        await closeEmbeddedTerminalsForSession(targetSessionId).catch(() => undefined);
        try {
          await repository.deleteSession(targetSessionId);
        } catch (error) {
          if (isPartialSessionDeleteFailure(error)) {
            const affectedIds = new Set<string>([
              targetSessionId,
              ...ownedChildren.map((child) => child.id),
              ...partialSessionDeleteAffectedIds(error),
            ]);
            const workspacesToRefresh = new Set<string>([origin.workspaceId]);
            for (const id of affectedIds) {
              const wsId = knownBefore.get(id)?.workspace_id;
              if (wsId) workspacesToRefresh.add(wsId);
            }
            await reconcileAfterPartialDelete(affectedIds, workspacesToRefresh, origin).catch(
              () => undefined,
            );
          }
          throw error;
        }
        if (canApplyLiveUi(origin) && targetSessionId === route().sessionId) {
          await route().navigateToAvailableSession();
          return;
        }
        await refreshNavigation(origin.workspaceId, origin);
      },
      exportSession: async (targetSessionId, mode, options) =>
        repository.prepareSessionArchive(
          targetSessionId,
          mode,
          await loadSessionReviewRenderer(),
          options,
        ),
      previewSessionDocumentOmissions: (targetSessionId, mode, signal) =>
        repository.previewSessionDocumentOmissions(targetSessionId, mode, signal),
      importSession: async (value) => {
        const origin = captureActionOrigin();
        const imported = await repository.importSession(value);
        await refreshNavigation(imported.workspace_id, origin);
        if (!canApplyLiveUi(origin)) return;
        await route().navigate(
          `/workspaces/${encodeURIComponent(imported.workspace_id)}/sessions/${encodeURIComponent(imported.id)}`,
        );
      },
    }),
    [
      canApplyLiveUi,
      captureActionOrigin,
      isOriginConnection,
      queryClient,
      reconcileAfterPartialDelete,
      refreshNavigation,
      refreshTranscript,
      refreshWorkspaceFolders,
      repository,
      route,
      updateSessionIdentity,
    ],
  );

  return { navigationActions, refreshNavigation };
}
