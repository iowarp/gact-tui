import {
  sessionSchema,
  workspaceSchema,
  type Session,
  type SessionPage,
  type Workspace,
} from '@clio/core/v3';
import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { queryKeys } from './query-keys';
import { lastWorkspaceRoute, workspaceIdFromRoute } from './workspace-route-memory';

/**
 * What the left bar listed when the app last ran: its workspaces and each one's
 * newest conversations. The desktop draws its full window from it at the next
 * launch, before its local service answers, and replaces it with the service's
 * own lists as soon as they arrive. Kept per service address on this computer.
 */
export interface LaunchSnapshot {
  workspaces: Workspace[];
  /** Each workspace's first rail page, newest first. */
  rails: Record<string, { sessions: Session[]; total?: number; more: boolean }>;
  pinned: Session[];
  /** The workspace the person last worked in. */
  workspaceId?: string;
}

/**
 * The desktop's own service listens on a new port at every launch, so its snapshot
 * is also kept under this name, which the next launch reads before the port is known.
 */
export const LOCAL_SERVICE_SNAPSHOT = 'local-service';

const STORAGE_PREFIX = 'clio.launch.v1:';
/** A rail page holds 30; the snapshot keeps the newest of them per workspace. */
const RAIL_ROWS = 30;
const MAX_CHARS = 1_500_000;

const snapshotSchema = z.object({
  workspaces: z.array(workspaceSchema),
  rails: z.record(
    z.string(),
    z.object({
      sessions: z.array(sessionSchema),
      total: z.number().int().nonnegative().optional(),
      more: z.boolean(),
    }),
  ),
  pinned: z.array(sessionSchema),
  workspaceId: z.string().optional(),
});

function storageKey(endpoint: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(endpoint)}`;
}

export function readLaunchSnapshot(endpoint: string): LaunchSnapshot | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(storageKey(endpoint));
    if (!raw) return undefined;
    const parsed = snapshotSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data as LaunchSnapshot;
    window.localStorage.removeItem(storageKey(endpoint));
  } catch {
    // A missing or stale snapshot only means the first frame lists nothing yet.
  }
  return undefined;
}

function writeLaunchSnapshot(endpoint: string, snapshot: LaunchSnapshot): void {
  try {
    const raw = JSON.stringify(snapshot);
    if (raw.length > MAX_CHARS) return;
    window.localStorage.setItem(storageKey(endpoint), raw);
  } catch {
    // Storage limits and privacy modes leave the previous snapshot in place.
  }
}

function railKey(endpoint: string, workspaceId: string) {
  return queryKeys.key('session-pages', endpoint, workspaceId, 'rail');
}

function pinnedKey(endpoint: string) {
  return queryKeys.key('session-pages', endpoint, 'pinned');
}

/** The left bar's lists as the query cache holds them now, or undefined before they load. */
export function captureLaunchSnapshot(
  client: QueryClient,
  endpoint: string,
): LaunchSnapshot | undefined {
  const workspaces = client.getQueryData<Workspace[]>(queryKeys.key('workspaces', endpoint));
  if (!workspaces) return undefined;
  const rails: LaunchSnapshot['rails'] = {};
  for (const workspace of workspaces) {
    const pages = client.getQueryData<InfiniteData<SessionPage>>(railKey(endpoint, workspace.id));
    const first = pages?.pages[0];
    if (!first) continue;
    rails[workspace.id] = {
      sessions: first.sessions.slice(0, RAIL_ROWS),
      total: first.total ?? undefined,
      more: Boolean(first.next_cursor) || first.sessions.length > RAIL_ROWS,
    };
  }
  const pinned =
    client
      .getQueryData<SessionPage>(pinnedKey(endpoint))
      ?.sessions.filter((session) => session.pinned && !session.archived) ?? [];
  return {
    workspaces,
    rails,
    pinned,
    workspaceId: workspaceIdFromRoute(lastWorkspaceRoute(endpoint)),
  };
}

/**
 * Fills a fresh query cache with the snapshot under the keys the left bar reads,
 * so it renders the remembered lists without asking the service.
 */
export function seedLaunchSnapshot(
  client: QueryClient,
  endpoint: string,
  snapshot: LaunchSnapshot,
): void {
  client.setQueryData(queryKeys.key('workspaces', endpoint), snapshot.workspaces);
  for (const [workspaceId, rail] of Object.entries(snapshot.rails)) {
    const page: SessionPage = {
      sessions: rail.sessions,
      next_cursor: null,
      total: rail.total ?? null,
    };
    client.setQueryData<InfiniteData<SessionPage, string | undefined>>(
      railKey(endpoint, workspaceId),
      { pages: [page], pageParams: [undefined] },
    );
    client.setQueryData<SessionPage>(
      queryKeys.key('session-pages', endpoint, workspaceId, 'count'),
      { sessions: [], next_cursor: null, total: rail.total ?? rail.sessions.length },
    );
  }
  client.setQueryData<SessionPage>(pinnedKey(endpoint), {
    sessions: snapshot.pinned,
    next_cursor: null,
    total: null,
  });
}

/**
 * Keeps the snapshot of `endpoint` current while it is connected: a short while
 * after the left bar's lists change, they are written again. Returns the stop.
 */
export function followLaunchSnapshot(
  client: QueryClient,
  endpoint: string,
  alias?: string,
): () => void {
  let timer: number | undefined;
  const flush = () => {
    timer = undefined;
    const snapshot = captureLaunchSnapshot(client, endpoint);
    if (!snapshot) return;
    writeLaunchSnapshot(endpoint, snapshot);
    if (alias) writeLaunchSnapshot(alias, snapshot);
  };
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    const [namespace, address] = event.query.queryKey as readonly unknown[];
    if (address !== endpoint) return;
    if (namespace !== 'workspaces' && namespace !== 'session-pages') return;
    if (timer === undefined) timer = window.setTimeout(flush, 2_000);
  });
  return () => {
    unsubscribe();
    if (timer !== undefined) {
      window.clearTimeout(timer);
      flush();
    }
  };
}

/** Follows the left bar's lists of the connected service into its launch snapshot. */
export function useFollowLaunchSnapshot(endpoint: string, enabled: boolean, alias?: string): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return followLaunchSnapshot(client, endpoint, alias);
  }, [alias, client, enabled, endpoint]);
}
