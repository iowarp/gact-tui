import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authSubjectSchema } from '@clio/core/v3';
import {
  invalidateAuthDependents,
  upsertAuthSubjectInCache,
} from '@/hooks/use-auth-subject';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { changesMcpServerStatus, invalidateMcpServerStatus } from '@/lib/mcp-server-status-reads';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { queryKeys } from '@/lib/query-keys';
import { STREAM_RECONNECT_BASE_MS } from '@/lib/runtime-limits';
import {
  dispatchMemoryChangeFrame,
  resetMemoryChangeSeenIds,
} from '@/lib/streaming/memory-events';
import { abortableDelay, nextReconnectDelay } from '@/lib/streaming/reconnect';
import { useConnectionSettings } from '@/providers/connection-provider';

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
  const { credentialsReady, settings } = useConnectionSettings();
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
        void queryClient.invalidateQueries({ queryKey: ['memory'] });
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
    if (!credentialsReady || !settings.endpoint || !visible) return;
    const controller = new AbortController();
    let reconnectDelay = STREAM_RECONNECT_BASE_MS;

    const run = async () => {
      while (!controller.signal.aborted) {
        const state = streamStateRef.current;
        const resumeCursor = state.cursor;
        const resuming = state.hasConnected;
        const resumeSince = state.disconnectedAt;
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
            } else if (frame.eventName === 'stream.gap') {
              void queryClient.invalidateQueries({ queryKey: ['memory'] });
              void queryClient.invalidateQueries({
                queryKey: queryKeys.providerCatalog(settings.endpoint),
              });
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
            dispatchMemoryChangeFrame(frame, {
              live: streamLive,
              connectedAt,
              resuming,
              hadCursor: Boolean(resumeCursor),
              resumeSince,
              tabConnectedAt: state.tabConnectedAt,
            });
            if (frame.eventName === 'auth.status.changed') {
              const payload =
                frame.data && typeof frame.data === 'object' && 'payload' in frame.data
                  ? (frame.data as { payload?: unknown }).payload
                  : frame.data;
              const parsed = authSubjectSchema.safeParse(payload);
              if (parsed.success) {
                upsertAuthSubjectInCache(queryClient, settings.endpoint, parsed.data);
                invalidateAuthDependents(queryClient, settings.endpoint, scope, parsed.data);
              }
            } else if (frame.eventName === 'provider_catalog.refreshed') {
              const catalogPayload =
                frame.data && typeof frame.data === 'object' && 'payload' in frame.data
                  ? (frame.data as { payload?: unknown }).payload
                  : frame.data;
              if (
                catalogPayload &&
                typeof catalogPayload === 'object' &&
                'providers' in catalogPayload &&
                Array.isArray((catalogPayload as { providers?: unknown }).providers)
              ) {
                queryClient.setQueryData(
                  queryKeys.providerCatalog(settings.endpoint),
                  catalogPayload,
                );
              }
              void queryClient.invalidateQueries({
                queryKey: queryKeys.key('language-model-configuration', settings.endpoint),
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
                queryKey: queryKeys.providerCatalog(settings.endpoint),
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
            void queryClient.invalidateQueries({ queryKey: ['memory'] });
          }
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error instanceof Error && error.name === 'AbortError') break;
          if (state.disconnectedAt === undefined) {
            state.disconnectedAt = Date.now();
          }
        }
        await abortableDelay(controller, reconnectDelay);
        reconnectDelay = nextReconnectDelay(reconnectDelay);
      }
    };

    void run();
    return () => controller.abort();
  }, [credentialsReady, queryClient, repository, scope, settings.endpoint, token, visible]);

  return null;
}
