import {
  extractGrantRevokedEvent,
  TransportError,
  type ApproveAuthGrantRequest,
  type AuthGrantsResponse,
  type GrantRevokedEvent,
  type GrantSummary,
  type ListAuthGrantsOptions,
  type PlanAuthGrantRequest,
  type RevokeAuthGrantRequest,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { queryKeys } from '@/lib/query-keys';
import { STREAM_RECONNECT_BASE_MS } from '@/lib/runtime-limits';
import { abortableDelay, nextReconnectDelay } from '@/lib/streaming/reconnect';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

export type GrantStreamState = 'connecting' | 'live' | 'offline';

/** True when an older backend does not expose the D8 remote auth grants routes yet. */
export function isAuthGrantsUnsupported(error: unknown): boolean {
  return error instanceof TransportError && [404, 405, 501].includes(error.status ?? 0);
}

function upsertGrantInCache(
  queryClient: QueryClient,
  endpoint: string,
  summary: GrantSummary,
): void {
  queryClient.setQueriesData<AuthGrantsResponse>(
    { queryKey: queryKeys.key('auth-grants', endpoint) },
    (current) => {
      if (!current) return current;
      const index = current.grants.findIndex((item) => item.grant_id === summary.grant_id);
      const nextGrants =
        index >= 0
          ? current.grants.map((item, idx) => (idx === index ? summary : item))
          : [summary, ...current.grants];
      return { ...current, grants: nextGrants };
    },
  );
}

function applyRevokedEventToCache(
  queryClient: QueryClient,
  endpoint: string,
  event: GrantRevokedEvent,
): void {
  queryClient.setQueriesData<AuthGrantsResponse>(
    { queryKey: queryKeys.key('auth-grants', endpoint) },
    (current) => {
      if (!current) return current;
      let changed = false;
      const nextGrants = current.grants.map((item) => {
        if (item.grant_id !== event.grant_id) return item;
        changed = true;
        return {
          ...item,
          status: 'revoked' as const,
          revoked_at: event.revoked_at ?? item.revoked_at ?? new Date().toISOString(),
          revocation_reason: event.reason ?? item.revocation_reason ?? 'user_revoked',
        };
      });
      return changed ? { ...current, grants: nextGrants } : current;
    },
  );
}

/** Read active and recent remote access grants plus issuer policy. */
export function useAuthGrants(
  options: ListAuthGrantsOptions & { enabled?: boolean } = {},
) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const includeImplicit = options.includeImplicit ?? false;
  const targetSite = options.targetSite ?? '';
  const status = options.status ?? '';

  return useQuery({
    queryKey: queryKeys.key(
      'auth-grants',
      settings.endpoint,
      includeImplicit ? 'all' : 'explicit',
      targetSite,
      status,
    ),
    queryFn: ({ signal }) =>
      repository.authGrants(
        {
          includeImplicit,
          targetSite: targetSite || undefined,
          status: options.status,
        },
        signal,
      ),
    enabled: options.enabled ?? true,
    staleTime: 15_000,
    retry: (failureCount, error) => !isAuthGrantsUnsupported(error) && failureCount < 1,
  });
}

/** Dry-run issuer placement and provider compatibility check for the approval sheet. */
export function usePlanAuthGrant() {
  const repository = useRepository();
  return useMutation({
    mutationFn: (input: PlanAuthGrantRequest) => repository.planAuthGrant(input),
  });
}

/** Approve and issue a scoped remote access grant. */
export function useApproveAuthGrant() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();

  return useMutation({
    mutationFn: (input: ApproveAuthGrantRequest) => repository.approveAuthGrant(input),
    onSuccess: (result) => {
      upsertGrantInCache(queryClient, settings.endpoint, result.summary);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('auth-grants', settings.endpoint),
      });
    },
  });
}

/** Revoke an active remote access grant and optionally revoke its upstream token. */
export function useRevokeAuthGrant() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();

  return useMutation({
    mutationFn: ({
      grantId,
      input,
    }: {
      grantId: string;
      input?: RevokeAuthGrantRequest;
    }) => repository.revokeAuthGrant(grantId, input),
    onSuccess: (result) => {
      if (result.summary) {
        upsertGrantInCache(queryClient, settings.endpoint, result.summary);
      } else {
        applyRevokedEventToCache(queryClient, settings.endpoint, {
          kind: 'grant_revoked',
          grant_id: result.grant_id,
          revoked_at: result.revoked_at ?? undefined,
          reason: 'user_revoked',
        });
      }
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('auth-grants', settings.endpoint),
      });
    },
  });
}

/**
 * Subscribe to `GET /v1/auth/grants/issuer/events` so `grant_revoked` SSE
 * pushes update the grants list live without a manual reload.
 */
export function useAuthGrantEvents({
  enabled = true,
  targetSite,
  onGrantRevoked,
}: {
  enabled?: boolean;
  targetSite?: string;
  onGrantRevoked?: (event: GrantRevokedEvent) => void;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const [activeStreamState, setActiveStreamState] = useState<GrantStreamState>('connecting');
  const [lastEvent, setLastEvent] = useState<GrantRevokedEvent | null>(null);
  const onRevokedRef = useRef(onGrantRevoked);

  useEffect(() => {
    onRevokedRef.current = onGrantRevoked;
  }, [onGrantRevoked]);

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    let backoffMs = STREAM_RECONNECT_BASE_MS;
    let lastCursor: string | undefined;

    const run = async () => {
      await Promise.resolve();
      while (!controller.signal.aborted) {
        setActiveStreamState('connecting');
        let openTimer: number | undefined;
        try {
          const stream = repository.streamAuthGrantEvents(
            settings.endpoint,
            { targetSite, cursor: lastCursor },
            controller.signal,
          );
          let opened = false;
          // An SSE stream may stay quiet after HTTP 200 until the first grant_revoked push.
          openTimer = window.setTimeout(() => {
            if (!controller.signal.aborted && !opened) {
              opened = true;
              backoffMs = STREAM_RECONNECT_BASE_MS;
              setActiveStreamState('live');
            }
          }, 600);
          for await (const frame of stream) {
            if (controller.signal.aborted) return;
            if (!opened) {
              opened = true;
              if (openTimer !== undefined) window.clearTimeout(openTimer);
              backoffMs = STREAM_RECONNECT_BASE_MS;
              setActiveStreamState('live');
            }
            if (frame.cursor) lastCursor = frame.cursor;
            if (frame.eventName === 'ready') {
              const readyRecord =
                frame.data && typeof frame.data === 'object'
                  ? (frame.data as { connected_sites?: unknown })
                  : undefined;
              if (Array.isArray(readyRecord?.connected_sites)) {
                const sites = readyRecord.connected_sites.filter(
                  (item): item is string => typeof item === 'string',
                );
                queryClient.setQueriesData<AuthGrantsResponse>(
                  { queryKey: queryKeys.key('auth-grants', settings.endpoint) },
                  (current) => (current ? { ...current, connected_sites: sites } : current),
                );
              }
              continue;
            }
            if (
              frame.eventName === 'grant_revoked' ||
              frame.eventName === 'push' ||
              frame.eventName === 'message'
            ) {
              const parsed = extractGrantRevokedEvent(frame.data);
              if (parsed) {
                applyRevokedEventToCache(queryClient, settings.endpoint, parsed);
                setLastEvent(parsed);
                onRevokedRef.current?.(parsed);
                void queryClient.invalidateQueries({
                  queryKey: queryKeys.key('auth-grants', settings.endpoint),
                });
              }
            }
          }
          if (!opened) setActiveStreamState('live');
        } catch (error) {
          if (controller.signal.aborted) return;
          if (isAuthGrantsUnsupported(error)) {
            setActiveStreamState('offline');
            return;
          }
          setActiveStreamState('offline');
        } finally {
          if (openTimer !== undefined) window.clearTimeout(openTimer);
        }
        if (controller.signal.aborted) return;
        await abortableDelay(controller, backoffMs);
        backoffMs = nextReconnectDelay(backoffMs);
      }
    };

    void run();

    return () => {
      controller.abort();
    };
  }, [enabled, queryClient, repository, settings.endpoint, targetSite]);

  return { streamState: enabled ? activeStreamState : 'offline', lastEvent };
}
