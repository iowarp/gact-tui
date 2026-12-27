import {
  decodeEventEnvelope,
  type McpAppServedOperation,
  type McpAppServiceClosedEvent,
} from '@clio/core/v3';
import { useQueries } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { jobFromResource, jobResourceUri } from '@/lib/job-snapshot';
import { serverResourceQueryKey } from '@/lib/server-resource';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * A view keeps its tab across a drop of its service's link (relay's viewer contract,
 * D5). Its descriptor names the relay operations that serve it; each one's card says
 * whether the forward reaches the service (`link`: `up`, `reconnecting`, `down` or
 * `starting`, since when). CLIO also says when the service ended the view's own
 * connection (`mcp_app_service_closed`). From those the surface marks the view stale at
 * once and mounts the same view again in place: when the link is `up` again with a newer
 * `since`, or when its own connection closed while the link is up, retrying while the
 * service does not answer yet.
 */

export const MCP_APP_SERVICE_CLOSED_EVENT = 'mcp_app_service_closed';

/** One served operation's link, as its card says now. */
export interface ServedLink {
  operation: string;
  state: string | null;
  since: string | null;
}

interface ServiceClosedState {
  /** The newest close per App instance, counted so a repeat is seen. */
  closes: Record<string, { count: number; code: number | null; reason: string }>;
}

export const useMcpAppServiceClosedStore = create<ServiceClosedState>(() => ({ closes: {} }));

function serviceClosedEvent(value: unknown): McpAppServiceClosedEvent | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { session_id, app_instance_id, code, reason } = value as Record<string, unknown>;
  if (typeof session_id !== 'string' || typeof app_instance_id !== 'string') return undefined;
  return {
    session_id,
    app_instance_id,
    code: typeof code === 'number' ? code : null,
    reason: typeof reason === 'string' ? reason : '',
  };
}

/** A streamed `mcp_app_service_closed`: the surface holding that view connects it again. */
export function dispatchMcpAppServiceClosedFrame(frame: {
  eventName?: string;
  data: unknown;
}): void {
  if (frame.eventName !== MCP_APP_SERVICE_CLOSED_EVENT) return;
  let payload: unknown;
  try {
    payload = decodeEventEnvelope(frame.data).payload;
  } catch {
    return; // Frame reduction owns malformed-envelope reporting.
  }
  const closed = serviceClosedEvent(payload);
  if (!closed) return;
  useMcpAppServiceClosedStore.setState((state) => ({
    closes: {
      ...state.closes,
      [closed.app_instance_id]: {
        count: (state.closes[closed.app_instance_id]?.count ?? 0) + 1,
        code: closed.code,
        reason: closed.reason,
      },
    },
  }));
}

/** How many times a view that did not answer yet is mounted again, and how far apart. */
export const REJOIN_ATTEMPTS = 12;
const REJOIN_DELAY_MAX_MS = 10_000;
/** A service that keeps ending the view's connection is not joined again forever. */
export const CLOSE_REJOINS = 6;
const CLOSE_WINDOW_MS = 120_000;

/** What the surface shows for the view's link; null when nothing is wrong. */
export type McpAppLinkStatus = 'reconnecting' | 'down' | 'gave_up' | null;

export interface RejoinState {
  /** Each served operation's link as last seen. */
  seen: Record<string, { state: string | null; since: string | null }>;
  /** A rejoin is under way: the view's connection closed or its link came back. */
  waiting: boolean;
  /** Mounts in a row whose service did not answer. */
  attempt: number;
  /** When the service ended the view's own connection, newest last. */
  closes: number[];
  gaveUp: boolean;
  stale: 'reconnecting' | 'down' | null;
}

export type RejoinEvent =
  | { kind: 'links'; links: ServedLink[] }
  | { kind: 'closed'; code: number | null }
  | { kind: 'service'; reason: string | null };

export interface RejoinStep {
  state: RejoinState;
  /** Mount the view again now. */
  remount?: boolean;
  /** Mount the view again after this long. */
  retryInMs?: number;
}

export const initialRejoinState: RejoinState = {
  seen: {},
  waiting: false,
  attempt: 0,
  closes: [],
  gaveUp: false,
  stale: null,
};

function staleState(state: string | null): 'reconnecting' | 'down' | null {
  return state === 'reconnecting' || state === 'down' ? state : null;
}

function newer(since: string | null, before: string | null): boolean {
  if (!since) return false;
  if (!before) return true;
  const [now, then] = [Date.parse(since), Date.parse(before)];
  return Number.isNaN(now) || Number.isNaN(then) ? since !== before : now > then;
}

/** Mount the view again after a growing wait, until the last attempt. */
function retry(state: RejoinState): RejoinStep {
  const attempt = state.attempt + 1;
  if (attempt > REJOIN_ATTEMPTS)
    return { state: { ...state, waiting: false, attempt: 0, gaveUp: true } };
  return {
    state: { ...state, waiting: true, attempt },
    retryInMs: Math.min(1000 * 2 ** (attempt - 1), REJOIN_DELAY_MAX_MS),
  };
}

/**
 * The view's next step on a link change, its own connection closing or a mount's answer.
 * A reconnecting link comes back by itself, so the view waits for it. A down link comes
 * back only on the next connection, so the view keeps mounting: each mount is that try.
 */
export function rejoinStep(state: RejoinState, event: RejoinEvent, now: number): RejoinStep {
  if (event.kind === 'links') {
    const seen = { ...state.seen };
    let back = false;
    let stale: RejoinState['stale'] = null;
    for (const link of event.links) {
      const before = state.seen[link.operation];
      seen[link.operation] = { state: link.state, since: link.since };
      stale = stale === 'down' ? stale : (staleState(link.state) ?? stale);
      if (link.state === 'up' && before && (before.state !== 'up' || newer(link.since, before.since)))
        back = true;
    }
    const next = { ...state, seen, stale };
    // A down link came back through the view's own mount: it is already joined.
    if (!stale && back && state.stale === 'down' && !state.waiting && !state.gaveUp)
      return { state: { ...next, attempt: 0 } };
    // The link is back, or it held while the view waited on it: join the service again.
    if (!stale && (back || (state.waiting && state.stale)))
      return { state: { ...next, waiting: true, attempt: 0, gaveUp: false }, remount: true };
    if (stale === 'down' && state.stale !== 'down')
      return retry({ ...next, attempt: 0, gaveUp: false });
    return { state: next };
  }
  if (event.kind === 'closed') {
    // A normal close is the service's own choice, not a drop.
    if (event.code === 1000) return { state };
    if (state.stale === 'down') return retry(state);
    const closes = [...state.closes.filter((at) => now - at < CLOSE_WINDOW_MS), now];
    if (closes.length > CLOSE_REJOINS)
      return { state: { ...state, closes, waiting: false, gaveUp: true } };
    const next = { ...state, closes, waiting: true, attempt: 0, gaveUp: false };
    // While the link reconnects the service cannot answer: wait for the link to come back.
    return state.stale ? { state: next } : { state: next, remount: true };
  }
  if (!state.waiting) return { state };
  if (event.reason !== 'service_unreachable')
    return {
      state: { ...state, waiting: false, attempt: state.stale === 'down' ? state.attempt : 0 },
    };
  if (state.stale === 'reconnecting') return { state };
  return retry(state);
}

export function rejoinStatus(state: RejoinState): McpAppLinkStatus {
  if (state.stale) return state.stale;
  if (state.waiting) return 'reconnecting';
  return state.gaveUp ? 'gave_up' : null;
}

/**
 * The view's rejoin: follows its links, its own connection closing and each mount's
 * answer, and calls `remount` to mount the same view again in its place.
 */
export function useMcpAppRejoin(appInstanceId: string, remount: () => void) {
  const [state, setState] = useState(initialRejoinState);
  const current = useRef(state);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestRemount = useRef(remount);
  useEffect(() => {
    latestRemount.current = remount;
  });
  const apply = useCallback((event: RejoinEvent) => {
    const step = rejoinStep(current.current, event, Date.now());
    current.current = step.state;
    setState(step.state);
    if (step.remount || step.retryInMs !== undefined) clearTimeout(timer.current);
    if (step.remount) latestRemount.current();
    else if (step.retryInMs !== undefined)
      timer.current = setTimeout(() => latestRemount.current(), step.retryInMs);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Only a close after this surface mounted is this view's.
  const close = useMcpAppServiceClosedStore((store) => store.closes[appInstanceId]);
  const handled = useRef(close?.count ?? 0);
  useEffect(() => {
    if (!close || close.count <= handled.current) return;
    handled.current = close.count;
    apply({ kind: 'closed', code: close.code });
  }, [apply, close]);
  const onLinks = useCallback((links: ServedLink[]) => apply({ kind: 'links', links }), [apply]);
  const onService = useCallback(
    (reason: string | null) => apply({ kind: 'service', reason }),
    [apply],
  );
  return { status: rejoinStatus(state), onLinks, onService };
}

/** How often a served operation's card is reread when no update reaches it. */
const LINK_POLL_MS = 30_000;

/**
 * Follows the cards of the operations serving a view and reports their links. A
 * component, not a hook, so a surface without a connection (a test, the gallery) does
 * not follow anything.
 */
export function McpAppLinkFollower({
  sessionId,
  served,
  onLinks,
}: {
  sessionId: string;
  served: McpAppServedOperation[];
  onLinks: (links: ServedLink[]) => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const holder = useId();
  const refs = useMemo(
    () =>
      served.map((entry) => ({
        operation: entry.operation,
        namespace: entry.server,
        uri: jobResourceUri({ operation_id: entry.operation }),
      })),
    [served],
  );
  const links = useQueries({
    queries: refs.map((ref) => ({
      queryKey: serverResourceQueryKey(settings.endpoint, scope, sessionId, ref.namespace, ref.uri),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        jobFromResource(
          await repository.readSessionServerResource(sessionId, ref.namespace, ref.uri, signal),
        ),
      refetchInterval: LINK_POLL_MS,
      retry: false,
    })),
    combine: (results) =>
      results.map((result, index) => ({
        operation: refs[index]!.operation,
        state: result.data?.link?.state ?? null,
        since: result.data?.link?.since ?? null,
      })),
  });
  const key = links.map((link) => `${link.operation}:${link.state}:${link.since}`).join('|');
  const report = useRef(onLinks);
  useEffect(() => {
    report.current = onLinks;
  });
  useEffect(() => {
    report.current(links);
    // `key` names everything `links` says.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const watched = refs.map((ref) => `${ref.namespace}\u0000${ref.uri}`).join('\u0001');
  useEffect(() => {
    const change = (watching: boolean) => {
      for (const ref of refs)
        void repository
          .watchSessionServerResource(sessionId, ref.namespace, ref.uri, { holder, watching })
          .catch(() => undefined);
    };
    change(true);
    return () => change(false);
    // `watched` names every resource `refs` holds.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [repository, sessionId, holder, watched]);
  return null;
}
