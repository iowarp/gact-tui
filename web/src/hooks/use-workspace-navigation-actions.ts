import { resetA2uiSessionProcessors } from '@/lib/a2ui/registry-store';
import { queryKeys } from '@/lib/query-keys';
import { loadSessionReviewRenderer } from '@/lib/session-export/renderer-assets';
import { viewKeeper } from '@/lib/session-export/view-keeper';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ResourceActions } from '@/components/clio/resource-dialogs';
import { forgetComposerDraft } from '@/hooks/use-composer-draft';
import { releaseAttachments } from '@/lib/kept-attachments';
import { useAvailableSessionNavigation } from '@/hooks/use-available-session-navigation';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from '@/hooks/use-connection-action-origin';
import { useStableEvent } from '@/hooks/use-stable-event';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { toast } from 'sonner';
import { inTauri } from '@/lib/transport/tauri-runtime';
import {
  closeEmbeddedTerminalsForSession,
  openWorkspaceFolder,
  openWorkspaceTerminal,
} from '@/tauri/workspace-terminal';
import { TransportError, type Session } from '@clio/core/v3';
import { resetFamilyExecutionProvenanceQueries } from '@/lib/conditional-poll';
import {
  isPartialSessionDeleteFailure,
  partialSessionDeleteAffectedIds,
} from '@/lib/resource-delete';
import { withoutSessionsData } from '@/lib/session-entity-retention';
import {
  dropReloadSessions,
  dropReloadTranscript,
  retireReloadTranscript,
} from '@/lib/session-reload-cache';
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
  sessionId: string;
  visit: number;
  workspaceId: string;
}

function collectRelatedFamilyIds(
  affectedIds: ReadonlySet<string>,
  knownSessions: ReadonlyMap<string, Pick<Session, 'id' | 'parent_session_id'>>,
): Set<string> {
  const related = new Set<string>(affectedIds);
  if (affectedIds.size === 0 || knownSessions.size === 0) return related;
  const rootCache = new Map<string, string>();
  const rootOf = (id: string): string => {
    const cached = rootCache.get(id);
    if (cached !== undefined) return cached;
    const path: string[] = [];
    const seen = new Set<string>();
    let current = id;
    while (!seen.has(current)) {
      const existingRoot = rootCache.get(current);
      if (existingRoot !== undefined) {
        current = existingRoot;
        break;
      }
      seen.add(current);
      path.push(current);
      const parent = knownSessions.get(current)?.parent_session_id;
      if (!parent || !knownSessions.has(parent)) break;
      current = parent;
    }
    for (const node of path) rootCache.set(node, current);
    return current;
  };
  const affectedRoots = new Set<string>();
  for (const id of affectedIds) {
    affectedRoots.add(rootOf(id));
  }
  for (const session of knownSessions.values()) {
    if (affectedRoots.has(rootOf(session.id))) {
      related.add(session.id);
    }
  }
  return related;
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
  const { settings } = useConnectionSettings();
  const { scope, captureOrigin, isOriginConnection, canApplyLiveUi, canInvalidateEndpointCache } =
    useConnectionActionOrigin();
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

  // The open route and router are read when an action runs, so the actions keep
  // one identity across conversations and the memoized rail rows don't re-render
  // on every switch (`navigate` itself changes with each location).
  const route = useStableEvent(() => ({
    navigate,
    navigateToAvailableSession,
    sessionId,
    workspaceId,
  }));

  const captureActionOrigin = useCallback((): NavigationActionOrigin => {
    const connectionOrigin = captureOrigin();
    const { sessionId: currentSessionId, workspaceId: currentWorkspaceId } = route();
    const current = activeTargetRef.current;
    const visit =
      current.scope === connectionOrigin.scope &&
      current.sessionId === currentSessionId &&
      current.workspaceId === currentWorkspaceId
        ? current.visit
        : current.visit + 1;
    return {
      ...connectionOrigin,
      sessionId: currentSessionId,
      visit,
      workspaceId: currentWorkspaceId,
    };
  }, [captureOrigin, route]);

  const canApplyNavigationRoute = useCallback(
    (origin: NavigationActionOrigin) => {
      if (!canApplyLiveUi(origin)) return false;
      const current = activeTargetRef.current;
      return (
        current.scope === origin.scope &&
        current.sessionId === origin.sessionId &&
        current.workspaceId === origin.workspaceId &&
        current.visit === origin.visit
      );
    },
    [canApplyLiveUi],
  );

  const invalidateNavigationForWorkspaces = useCallback(
    async (workspaceIds: Iterable<string>, origin: ConnectionActionOrigin = captureOrigin()) => {
      if (!canInvalidateEndpointCache(origin)) return;
      const targetEndpoint = origin.endpoint;
      const uniqueWorkspaces = [...new Set(workspaceIds)].filter(Boolean);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.key('workspaces', targetEndpoint) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', targetEndpoint, 'all'),
        }),
        ...uniqueWorkspaces.map((wsId) =>
          queryClient.invalidateQueries({
            queryKey: queryKeys.key('sessions', targetEndpoint, wsId),
          }),
        ),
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
    [canInvalidateEndpointCache, captureOrigin, queryClient],
  );

  const refreshNavigation = useCallback(
    async (
      targetWorkspaceId = route().workspaceId,
      origin: ConnectionActionOrigin = captureOrigin(),
    ) => invalidateNavigationForWorkspaces(targetWorkspaceId ? [targetWorkspaceId] : [], origin),
    [captureOrigin, invalidateNavigationForWorkspaces, route],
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
      knownSessions: ReadonlyMap<string, Pick<Session, 'id' | 'parent_session_id'>> = new Map(),
    ) => {
      const ids = [...new Set(affectedSessionIds)].filter(Boolean);
      const affectedSet = new Set(ids);
      const relatedFamilyIds = collectRelatedFamilyIds(affectedSet, knownSessions);
      const endpoint = origin.endpoint;
      const targetScope = origin.scope;
      const canInvalidate = canInvalidateEndpointCache(origin);
      for (const id of ids) {
        dropReloadTranscript(targetScope, id);
      }
      for (const familyId of relatedFamilyIds) {
        dropReloadSessions(targetScope, `family:${familyId}`);
      }
      if (isOriginConnection(origin) && affectedSet.size > 0) {
        useLiveStore.setState((state) => {
          const nextEntities = withoutSessionsData(state.entities, affectedSet);
          const nextSessions = { ...nextEntities.sessions };
          const nextRevisions = { ...nextEntities.revisions };
          const nextDetached = { ...state.detachedTranscriptSessions };
          const nextVersions = { ...state.sessionTranscriptReconcileVersions };
          for (const id of ids) {
            delete nextRevisions[id];
            delete nextSessions[id];
            delete nextDetached[id];
            nextVersions[id] = (nextVersions[id] ?? 0) + 1;
          }
          return {
            entities: {
              ...nextEntities,
              sessions: nextSessions,
              revisions: nextRevisions,
            },
            detachedTranscriptSessions: nextDetached,
            sessionTranscriptReconcileVersions: nextVersions,
          };
        });
      }
      const retained = retainedSessionScope(queryClient, targetScope);
      const resets: Promise<unknown>[] = [];
      for (const id of ids) {
        retained?.snapshotSync.drop(id);
        resets.push(
          queryClient.resetQueries({ queryKey: queryKeys.transcript(targetScope, id) }),
          queryClient.resetQueries({ queryKey: queryKeys.sessionArtifacts(targetScope, id) }),
          queryClient.resetQueries({ queryKey: queryKeys.sessionContext(targetScope, id) }),
          queryClient.resetQueries({ queryKey: queryKeys.sessionObservability(targetScope, id) }),
        );
      }
      if (affectedSet.size > 0) {
        resets.push(
          resetFamilyExecutionProvenanceQueries(
            queryClient,
            targetScope,
            affectedSet,
            relatedFamilyIds,
          ),
        );
      }
      if (!canInvalidate) {
        await Promise.all(resets);
        return;
      }
      for (const id of ids) {
        resets.push(
          queryClient.resetQueries({
            queryKey: queryKeys.key('sessions', endpoint, 'family', id),
          }),
        );
      }
      const workspaces = [...new Set(workspacesToRefresh)].filter(Boolean);
      if (workspaces.length === 0 && origin.workspaceId) workspaces.push(origin.workspaceId);
      resets.push(invalidateNavigationForWorkspaces(workspaces, origin));
      await Promise.all(resets);
    },
    [
      canInvalidateEndpointCache,
      invalidateNavigationForWorkspaces,
      isOriginConnection,
      queryClient,
    ],
  );

  const refreshTranscript = useCallback(
    async (targetSessionId: string, origin: NavigationActionOrigin = captureActionOrigin()) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.transcript(origin.scope, targetSessionId),
        }),
        refreshNavigation(origin.workspaceId, origin),
      ]);
    },
    [captureActionOrigin, queryClient, refreshNavigation],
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
        if (!canApplyNavigationRoute(origin)) return;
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
                [previous, origin.workspaceId, targetWorkspaceId].filter((id): id is string =>
                  Boolean(id),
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
        if (result.deleted_message_ids.length > 0) {
          retireReloadTranscript(
            origin.scope,
            targetSessionId,
            queryClient.getQueryData(queryKeys.transcriptPage(origin.scope, targetSessionId)),
          );
        }
        if (isOriginConnection(origin)) {
          if (result.deleted_message_ids.length > 0) {
            resetA2uiSessionProcessors(targetSessionId, origin.scope);
          }
          useLiveStore
            .getState()
            .removeSessionMessages(targetSessionId, result.deleted_message_ids);
        }
        await Promise.all([refreshTranscript(targetSessionId, origin)]);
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
              }
            }
            for (const id of affectedIds) {
              const wsId = knownBefore.get(id)?.workspace_id;
              if (wsId) workspacesToRefresh.add(wsId);
            }
            await reconcileAfterPartialDelete(
              affectedIds,
              workspacesToRefresh,
              origin,
              knownBefore,
            ).catch(() => undefined);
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
            await reconcileAfterPartialDelete(
              affectedIds,
              workspacesToRefresh,
              origin,
              knownBefore,
            ).catch(() => undefined);
          }
          throw error;
        }
        const draft = forgetComposerDraft(origin.scope, targetSessionId);
        // Uploads that waited in its message box go with it, unless another prompt has them.
        void releaseAttachments(
          repository,
          { connection: origin.scope, origin: `${origin.scope}:${origin.workspaceId}` },
          draft,
        );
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
          viewKeeper(repository, { endpoint: settings.endpoint, scope }),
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
      canApplyNavigationRoute,
      captureActionOrigin,
      isOriginConnection,
      queryClient,
      reconcileAfterPartialDelete,
      refreshNavigation,
      refreshTranscript,
      refreshWorkspaceFolders,
      repository,
      route,
      scope,
      settings.endpoint,
      updateSessionIdentity,
    ],
  );

  return { navigationActions, refreshNavigation };
}
