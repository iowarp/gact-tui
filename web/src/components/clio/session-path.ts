import type { Session } from '@clio/core/v3';
import { pluginPageRouteForContext } from '@/lib/a2ui/plugin-pages';

export function codeSessionPath(sessionId: string): string {
  return `/code/${encodeURIComponent(sessionId)}`;
}

/**
 * Where a session opens: a Code thread in the Code surface, a plugin page's context on its
 * page, anything else in its workspace.
 */
export function sessionPath(
  session: Pick<Session, 'id' | 'session_kind' | 'workspace_id'>,
): string {
  if (session.session_kind === 'code') return codeSessionPath(session.id);
  // A plugin page's context belongs to no conversation: its requests open the page.
  if (session.session_kind === 'page') {
    const page = pluginPageRouteForContext(session.id);
    if (page) return page;
  }
  return `/workspaces/${encodeURIComponent(session.workspace_id)}/sessions/${encodeURIComponent(session.id)}`;
}
