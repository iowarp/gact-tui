import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authSubjectSchema } from '@clio/core/v3';
import {
  invalidateAuthDependents,
  upsertAuthSubjectInCache,
} from '@/hooks/use-auth-subject';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { STREAM_RECONNECT_BASE_MS } from '@/lib/runtime-limits';
import { dispatchMemoryChangeFrame } from '@/lib/streaming/memory-events';
import { abortableDelay, nextReconnectDelay } from '@/lib/streaming/reconnect';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * Single app-wide `/v1/events` SSE subscriber for auth lifecycle, catalog updates,
 * delegation changes, and memory notifications.
 * Works on every route (Settings, Home, Model Picker, Workspace) while holding only
 * one global HTTP/1.1 SSE connection per tab.
 */
export function AuthLiveStreamSubscriber() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { credentialsReady, settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const [visible, setVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!credentialsReady || !settings.endpoint || !visible) return;
    const controller = new AbortController();
    let reconnectDelay = STREAM_RECONNECT_BASE_MS;
    let cursor: string | undefined;

    const run = async () => {
      while (!controller.signal.aborted) {
        try {
          const connectedAt = Date.now();
          let streamLive = false;
          for await (const frame of repository.stream(
            { connection_id: 'auth-global' },
            cursor,
            controller.signal,
          )) {
            if (frame.cursor) cursor = frame.cursor;
            if (frame.eventName === 'stream.live') streamLive = true;
            reconnectDelay = STREAM_RECONNECT_BASE_MS;
            dispatchMemoryChangeFrame(frame, { live: streamLive, connectedAt });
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
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error instanceof Error && error.name === 'AbortError') break;
        }
        await abortableDelay(controller, reconnectDelay);
        reconnectDelay = nextReconnectDelay(reconnectDelay);
      }
    };

    void run();
    return () => controller.abort();
  }, [credentialsReady, queryClient, repository, scope, settings.endpoint, visible]);

  return null;
}
