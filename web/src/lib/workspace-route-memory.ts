const LAST_WORKSPACE_ROUTE = 'clio.last-workspace-route';
const SCOPED_LAST_WORKSPACE_ROUTE = 'clio.last-workspace-route.v2';

/** Address a presentation-only composer, without allocating a session id. */
export function newConversationRoute(workspaceId: string): string {
  return `/workspaces/${encodeURIComponent(workspaceId)}/new`;
}

function connectionRouteKey(endpoint: string): string {
  return `${LAST_WORKSPACE_ROUTE}:${encodeURIComponent(endpoint)}`;
}

function scopedRouteKey(scope: string): string {
  return `${SCOPED_LAST_WORKSPACE_ROUTE}:${encodeURIComponent(scope)}`;
}

export function rememberWorkspaceRoute(
  endpoint: string,
  workspaceId: string,
  sessionId: string,
  scope?: string,
): void {
  const key = scope ? scopedRouteKey(scope) : connectionRouteKey(endpoint);
  localStorage.setItem(
    key,
    `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export function rememberNewConversationRoute(
  endpoint: string,
  workspaceId: string,
  scope?: string,
): void {
  const key = scope ? scopedRouteKey(scope) : connectionRouteKey(endpoint);
  localStorage.setItem(key, newConversationRoute(workspaceId));
}

export function rememberValidatedWorkspaceRoute(
  endpoint: string,
  workspaceId: string,
  session: { id: string; workspace_id: string } | undefined,
  scope?: string,
): boolean {
  if (!session || session.workspace_id !== workspaceId) return false;
  rememberWorkspaceRoute(endpoint, workspaceId, session.id, scope);
  return true;
}

export function lastWorkspaceRoute(endpoint: string, scope?: string): string {
  if (scope) {
    return localStorage.getItem(scopedRouteKey(scope)) ?? '/';
  }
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

export function returnRouteFromState(state: unknown, endpoint: string, scope?: string): string {
  if (state && typeof state === 'object' && 'from' in state && 'endpoint' in state) {
    const {
      from,
      endpoint: sourceEndpoint,
      scope: sourceScope,
    } = state as {
      from?: unknown;
      endpoint?: unknown;
      scope?: unknown;
    };
    const scopeMatches = scope ? sourceScope === scope : true;
    if (
      sourceEndpoint === endpoint &&
      scopeMatches &&
      typeof from === 'string' &&
      (from.startsWith('/workspaces/') || from.startsWith('/code'))
    ) {
      return from;
    }
  }
  return lastWorkspaceRoute(endpoint, scope);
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
