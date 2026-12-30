import { useEffect, useRef, useState } from 'react';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { authSubjectSchema } from '@clio/core/v3';
import { invalidateAuthDependents, upsertAuthSubjectInCache } from '@/hooks/use-auth-subject';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { changesMcpServerStatus, invalidateMcpServerStatus } from '@/lib/mcp-server-status-reads';
import { memoryQueryKeys } from '@/lib/memory-cache';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { queryKeys } from '@/lib/query-keys';
import { STREAM_RECONNECT_BASE_MS } from '@/lib/runtime-limits';
import { clearPluginPages } from '@/lib/a2ui/plugin-tab-store';
import { clearCachedSessionModelReferences } from '@/lib/session-model-state';
import { dispatchMemoryChangeFrame, resetMemoryChangeSeenIds } from '@/lib/streaming/memory-events';
import { abortableDelay, streamReconnectStep } from '@/lib/streaming/reconnect';
import { dispatchToolProgress } from '@/components/clio/plugin-view/requests/tools';
import { dispatchViewFrame } from '@/components/clio/plugin-view/view-events';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';

function extractFramePayload(data: unknown): unknown {
  return data && typeof data === 'object' && 'payload' in data
    ? (data as { payload?: unknown }).payload
    : data;
}

function modelAndDefaultsQueryKeys(endpoint: string, scope: string) {
  return [
    queryKeys.sessionDefaults(endpoint, scope),
    queryKeys.providerCatalog(endpoint, scope),
    queryKeys.providerModels(endpoint, scope),
    queryKeys.languageModelConfiguration(endpoint, scope),
    queryKeys.capabilities(endpoint, scope),
    queryKeys.key('saved-servers', endpoint),
  ] as const;
}

function invalidateModelAndDefaultsQueries(
  queryClient: QueryClient,
  endpoint: string,
  scope: string,
  onlyBefore?: number,
) {
  for (const queryKey of modelAndDefaultsQueryKeys(endpoint, scope)) {
    void queryClient.invalidateQueries({
      queryKey,
      ...(onlyBefore === undefined
        ? {}
        : {
            predicate: (query) =>
              query.state.dataUpdatedAt > 0 && query.state.dataUpdatedAt <= onlyBefore,
          }),
    });
  }
}

function invalidateProviderCatalogQueries(
  queryClient: QueryClient,
  endpoint: string,
  scope: string,
) {
  for (const queryKey of [
    queryKeys.providerCatalog(endpoint, scope),
    queryKeys.providerModels(endpoint, scope),
    queryKeys.languageModelConfiguration(endpoint, scope),
    queryKeys.capabilities(endpoint, scope),
    queryKeys.key('saved-servers', endpoint),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

function shouldRefreshProviderModelsForDefaults(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return true;
  const changedFields = (payload as { changed_fields?: unknown }).changed_fields;
  if (!Array.isArray(changedFields) || changedFields.length === 0) return true;
  return changedFields.includes('provider_id') || changedFields.includes('model_id');
}

interface GlobalStreamState {
  scope: string;
  cursor: string | undefined;
  hasConnected: boolean;
  tabConnectedAt: number | undefined;
  disconnectedAt: number | undefined;
  wasHidden: boolean;
}

function createGlobalStreamState(scope: string): GlobalStreamState {
  return {
    scope,
    cursor: undefined,
    hasConnected: false,
    tabConnectedAt: undefined,
    disconnectedAt: undefined,
    wasHidden: false,
  };
}

/**
 * Single app-wide `/v1/events` SSE subscriber for auth lifecycle, catalog updates,
 * delegation changes, plugin updates, MCP server status and memory notifications.
 * Works on every route (Settings, Home, Model Picker, Workspace) while holding only
 * one global HTTP/1.1 SSE connection per tab, persisting its cursor across hidden-tab
 * pauses and cancelled navigations.
 */
export function AuthLiveStreamSubscriber() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { credentialsReady, hasActiveConnection = true, settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const token = settings.token;
  const [visible, setVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  );
  const streamStateRef = useRef<GlobalStreamState>(createGlobalStreamState(scope));

  useEffect(() => {
    if (streamStateRef.current.scope !== scope) {
      streamStateRef.current = createGlobalStreamState(scope);
      resetMemoryChangeSeenIds();
    }
    return () => {
      clearPluginPages(scope);
    };
  }, [scope]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      const nextVisible = document.visibilityState === 'visible';
      const state = streamStateRef.current;
      if (!nextVisible) {
        state.wasHidden = true;
        if (state.disconnectedAt === undefined) {
          state.disconnectedAt = Date.now();
        }
      } else if (state.wasHidden) {
        state.wasHidden = false;
        // Reconcile Memory queries on return in case the server could not replay
        // changes that occurred while this tab was hidden.
        void queryClient.invalidateQueries({ queryKey: memoryQueryKeys.root(state.scope) });
      }
      setVisible(nextVisible);
    };
    const onUnload = () => {
      const state = streamStateRef.current;
      if (state.disconnectedAt === undefined) {
        state.disconnectedAt = Date.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
    };
  }, [queryClient]);

  useEffect(() => {
    if (streamStateRef.current.scope !== scope) {
      streamStateRef.current = createGlobalStreamState(scope);
      resetMemoryChangeSeenIds();
    }
    if (!credentialsReady || !hasActiveConnection || !settings.endpoint || !visible) return;
    const controller = new AbortController();
    let reconnectDelay = STREAM_RECONNECT_BASE_MS;

    const run = async () => {
      while (!controller.signal.aborted) {
        const state = streamStateRef.current;
        const resumeCursor = state.cursor;
        const resuming = state.hasConnected;
        const resumeSince = state.disconnectedAt;
        let lastError: unknown;
        try {
          const connectedAt = Date.now();
          if (state.tabConnectedAt === undefined) {
            state.tabConnectedAt = connectedAt;
          }
          let streamLive = false;
          for await (const frame of repository.stream(
            { connection_id: 'auth-global' },
            resumeCursor,
            controller.signal,
          )) {
            if (frame.cursor) state.cursor = frame.cursor;
            state.hasConnected = true;
            if (frame.eventName === 'stream.live') {
              streamLive = true;
              state.disconnectedAt = undefined;
              // Reconcile model/defaults/catalog reads that either predated the
              // stream becoming live (closing the initial boot race) or may have
              // missed invalidations while the stream was disconnected.
              invalidateModelAndDefaultsQueries(
                queryClient,
                settings.endpoint,
                scope,
                resuming ? undefined : Date.now(),
              );
            } else if (frame.eventName === 'stream.gap') {
              void queryClient.invalidateQueries({ queryKey: memoryQueryKeys.root(scope) });
              invalidateModelAndDefaultsQueries(queryClient, settings.endpoint, scope);
              void invalidatePluginDependents(queryClient, { endpoint: settings.endpoint, token });
              void invalidateMcpServerStatus(queryClient, settings.endpoint);
            } else if (frame.eventName === 'plugins.updated') {
              // Another client or the service changed installed plugins or marketplaces.
              void invalidatePluginDependents(queryClient, { endpoint: settings.endpoint, token });
            } else if (changesMcpServerStatus(frame.eventName)) {
              // A server failed or answers again, possibly from another client's reconnect.
              void invalidateMcpServerStatus(queryClient, settings.endpoint);
            }
            reconnectDelay = STREAM_RECONNECT_BASE_MS;
            dispatchViewFrame(frame);
            dispatchToolProgress(frame);
            dispatchMemoryChangeFrame(frame, {
              live: streamLive,
              connectedAt,
              scope,
              resuming,
              hadCursor: Boolean(resumeCursor),
              resumeSince,
              tabConnectedAt: state.tabConnectedAt,
            });
            if (frame.eventName === 'auth.status.changed') {
              const payload = extractFramePayload(frame.data);
              const parsed = authSubjectSchema.safeParse(payload);
              if (parsed.success) {
                upsertAuthSubjectInCache(queryClient, settings.endpoint, parsed.data);
                invalidateAuthDependents(queryClient, settings.endpoint, scope, parsed.data);
              }
            } else if (frame.eventName === 'session_defaults.updated') {
              const payload = extractFramePayload(frame.data);
              void queryClient.invalidateQueries({
                queryKey: queryKeys.sessionDefaults(settings.endpoint, scope),
              });
              if (shouldRefreshProviderModelsForDefaults(payload)) {
                void queryClient.invalidateQueries({
                  queryKey: queryKeys.providerModels(settings.endpoint, scope),
                });
              }
            } else if (frame.eventName === 'provider_catalog.invalidated') {
              invalidateProviderCatalogQueries(queryClient, settings.endpoint, scope);
            } else if (frame.eventName === 'provider_catalog.refreshed') {
              const catalogPayload = extractFramePayload(frame.data);
              if (
                catalogPayload &&
                typeof catalogPayload === 'object' &&
                'providers' in catalogPayload &&
                Array.isArray((catalogPayload as { providers?: unknown }).providers)
              ) {
                queryClient.setQueryData(
                  queryKeys.providerCatalog(settings.endpoint, scope),
                  catalogPayload,
                );
              } else {
                void queryClient.invalidateQueries({
                  queryKey: queryKeys.providerCatalog(settings.endpoint, scope),
                });
              }
              void queryClient.invalidateQueries({
                queryKey: queryKeys.languageModelConfiguration(settings.endpoint, scope),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.providerModels(settings.endpoint, scope),
              });
            } else if (frame.eventName === 'lm.provider.changed') {
              clearCachedSessionModelReferences(queryClient, settings.endpoint);
              useLiveStore.getState().clearSessionModelReferences();
              invalidateModelAndDefaultsQueries(queryClient, settings.endpoint, scope);
              void queryClient.invalidateQueries({
                queryKey: queryKeys.key('sessions', settings.endpoint),
              });
            } else if (frame.eventName === 'lm.provider.failed') {
              void queryClient.invalidateQueries({
                queryKey: queryKeys.capabilities(settings.endpoint, scope),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.languageModelConfiguration(settings.endpoint, scope),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.providerModels(settings.endpoint, scope),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.providerCatalog(settings.endpoint, scope),
              });
            } else if (
              frame.eventName === 'auth.delegation.updated' ||
              frame.eventName === 'auth.delegation.pending'
            ) {
              void queryClient.invalidateQueries({
                queryKey: queryKeys.key('auth-delegations', settings.endpoint),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.key('auth-delegations-pending', settings.endpoint),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.key('auth-delegation-sites', settings.endpoint),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.key('auth-credentials', settings.endpoint),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.key('providers', settings.endpoint),
              });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.providerCatalog(settings.endpoint, scope),
              });
              void queryClient.invalidateQueries({
                queryKey: ['connected-storage', scope],
              });
            }
          }
          if (!controller.signal.aborted && state.hasConnected) {
            if (state.disconnectedAt === undefined) {
              state.disconnectedAt = Date.now();
            }
            // Refresh Memory views after an unexpected disconnect or cancelled unload
            // in case events occurred while the stream was closed.
            void queryClient.invalidateQueries({ queryKey: memoryQueryKeys.root(scope) });
          }
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error instanceof Error && error.name === 'AbortError') break;
          lastError = error;
          if (state.disconnectedAt === undefined) {
            state.disconnectedAt = Date.now();
          }
        }
        if (controller.signal.aborted) break;
        const step = streamReconnectStep(reconnectDelay, lastError);
        await abortableDelay(controller, step.waitMs);
        reconnectDelay = step.nextBackoffMs;
      }
    };

    void run();
    return () => controller.abort();
  }, [
    credentialsReady,
    hasActiveConnection,
    queryClient,
    repository,
    scope,
    settings.endpoint,
    token,
    visible,
  ]);

  return null;
}
