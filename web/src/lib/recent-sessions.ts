import type { Session } from '@clio/core/v3';
import { isManagedChildSession } from './session-state';

const DEFAULT_RECENT_LIMIT = 8;

/** The session kinds a person opens from lists (``kinds=`` of a server page). */
export const PRIMARY_SESSION_KINDS = ['conversation', 'branch'] as const;
const SEARCH_LIMIT = 20;

export function visibleWorkspaceSessions(
  sessions: readonly Session[],
  workspaceId: string,
  query: string,
  limit = DEFAULT_RECENT_LIMIT,
): Session[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const candidates = sessions
    .filter((session) => session.workspace_id === workspaceId && isPrimarySession(session))
    .filter(
      (session) => !normalizedQuery || session.title.toLocaleLowerCase().includes(normalizedQuery),
    )
    .toSorted((left, right) =>
      sessionInteractionAt(right).localeCompare(sessionInteractionAt(left)),
    );
  if (normalizedQuery) return candidates.slice(0, SEARCH_LIMIT);
  return candidates.slice(0, limit);
}

/**
 * A conversation or branch of the Agent lists, matching a server page's `kinds=`: live rows
 * of other kinds (a Code thread, a delegated agent) stay out even before a page replaces them.
 */
export function isPrimarySession(session: Session): boolean {
  const kind: string = session.session_kind ?? 'conversation';
  return (
    (PRIMARY_SESSION_KINDS as readonly string[]).includes(kind) && !isManagedChildSession(session)
  );
}

export function sessionInteractionAt(session: Session): string {
  return session.last_interaction_at || session.updated_at;
}

/**
 * Whether a conversation changed after the revision last seen. Only a newer
 * interaction counts: a list can still hold an older copy of a row seen since.
 */
export function hasUnseenActivity(session: Session, seenRevision: string | undefined): boolean {
  if (seenRevision === undefined) return true;
  const interactionAt = sessionInteractionAt(session);
  const at = Date.parse(interactionAt);
  const seen = Date.parse(seenRevision);
  return Number.isNaN(at) || Number.isNaN(seen) ? interactionAt !== seenRevision : at > seen;
}
