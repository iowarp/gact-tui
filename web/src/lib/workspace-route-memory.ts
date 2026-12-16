import type { Session } from '@clio/core/v3';

const LAST_WORKSPACE_ROUTE = 'clio.last-workspace-route';

/** Address a presentation-only composer, without allocating a session id. */
export function newConversationRoute(workspaceId: string): string {
  return `/workspaces/${encodeURIComponent(workspaceId)}/new`;
}

function connectionRouteKey(endpoint: string): string {
  return `${LAST_WORKSPACE_ROUTE}:${encodeURIComponent(endpoint)}`;
}

export function rememberWorkspaceRoute(
  endpoint: string,
  workspaceId: string,
  sessionId: string,
): void {
  localStorage.setItem(
    connectionRouteKey(endpoint),
    `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export function rememberValidatedWorkspaceRoute(
  endpoint: string,
  workspaceId: string,
  session: Pick<Session, 'id' | 'workspace_id' | 'session_kind'> | undefined,
): boolean {
  // A workspace link to a Code thread redirects to Code, never back to Agent.
  if (!session || session.workspace_id !== workspaceId || session.session_kind === 'code')
    return false;
  rememberWorkspaceRoute(endpoint, workspaceId, session.id);
  return true;
}

export function lastWorkspaceRoute(endpoint: string): string {
  const key = connectionRouteKey(endpoint);
  const persistent = localStorage.getItem(key);
  if (persistent) return persistent;
  const previousSessionValue = sessionStorage.getItem(key);
  if (previousSessionValue) {
    localStorage.setItem(key, previousSessionValue);
    return previousSessionValue;
  }
  return '/';
}

export function returnRouteFromState(state: unknown, endpoint: string, fallback?: string): string {
  if (state && typeof state === 'object' && 'from' in state && 'endpoint' in state) {
    const { from, endpoint: sourceEndpoint } = state as {
      from?: unknown;
      endpoint?: unknown;
    };
    if (
      sourceEndpoint === endpoint &&
      typeof from === 'string' &&
      from.startsWith('/workspaces/')
    ) {
      return from;
    }
  }
  return fallback ?? lastWorkspaceRoute(endpoint);
}

export function workspaceIdFromRoute(route: string): string | undefined {
  const match = /^\/workspaces\/([^/]+)\/(?:sessions\/|new(?:[?#]|$))/u.exec(route);
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
}

export function sessionIdFromRoute(route: string): string | undefined {
  const match = /^\/workspaces\/[^/]+\/sessions\/([^/?#]+)/u.exec(route);
  if (!match?.[1]) return undefined;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
}
