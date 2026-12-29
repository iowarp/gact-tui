import type {
  Artifact,
  Message,
  Session,
  SessionReviewSnapshot,
  SubagentRun,
  Task,
  ToolInvocation,
  Workspace,
} from '@clio/core/v3';
import { useLiveStore } from '@/store/live-store';
import type { ArchiveTranscriptView } from './archive-conversation';
import type {
  ArchivePieceStore,
  ArchiveSessionPieceEntry,
  ArchiveSnapshot,
} from './archive-pieces';
import type { ArchiveData, ArchiveTranscriptRow } from './archive-workbench';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSnapshotJson(
  snapshot: ArchiveSnapshot | SessionReviewSnapshot,
  path: string,
): unknown {
  const entry = snapshot.responses[`GET ${path}`];
  return entry?.json;
}

function collectCapturedSessionArtifacts(
  snapshot: ArchiveSnapshot | SessionReviewSnapshot | undefined,
  sessionId: string,
  artifacts: Record<string, Artifact>,
): void {
  if (!snapshot) return;
  const prefix = `GET /v1/sessions/${encodeURIComponent(sessionId)}/artifacts`;
  for (const [key, entry] of Object.entries(snapshot.responses)) {
    if (entry.json === undefined || !key.startsWith(prefix)) continue;
    const body = entry.json;
    // Never hydrate unscoped durable artifact listings into the active store;
    // `view.artifacts` already supplies active-branch transcript artifacts.
    if (!isRecord(body) || body.scope !== 'active') continue;
    const items = Array.isArray(body.artifacts) ? body.artifacts : [];
    for (const item of items) {
      if (isRecord(item) && typeof item.id === 'string' && !artifacts[item.id]) {
        artifacts[item.id] = item as unknown as Artifact;
      }
    }
  }
}

function collectViewEntities(
  view: ArchiveTranscriptView,
  target: {
    messages: Record<string, Message>;
    tools: Record<string, ToolInvocation>;
    tasks: Record<string, Task>;
    subagents: Record<string, SubagentRun>;
    artifacts: Record<string, Artifact>;
    surfaces: Record<string, unknown>;
  },
  existingTools?: Readonly<Record<string, ToolInvocation>>,
): void {
  for (const item of view.messages) {
    if (isRecord(item) && typeof item.id === 'string') {
      target.messages[item.id] = item as unknown as Message;
    }
  }
  for (const item of view.tools) {
    if (isRecord(item) && typeof item.id === 'string') {
      const candidate = item as unknown as ToolInvocation;
      const existing = existingTools?.[item.id];
      // Preserve already-hydrated full tool bodies instead of overwriting with slim references.
      if (existing && !existing.body && candidate.body) continue;
      target.tools[item.id] = candidate;
    }
  }
  for (const item of view.tasks) {
    if (isRecord(item) && typeof item.id === 'string') {
      target.tasks[item.id] = item as unknown as Task;
    }
  }
  for (const item of view.subagents) {
    if (isRecord(item) && typeof item.id === 'string') {
      target.subagents[item.id] = item as unknown as SubagentRun;
    }
  }
  for (const item of view.artifacts) {
    if (isRecord(item) && typeof item.id === 'string') {
      target.artifacts[item.id] = item as unknown as Artifact;
    }
  }
  for (const item of view.surfaces) {
    if (isRecord(item) && typeof item.id === 'string') {
      target.surfaces[item.id] = item;
    }
  }
}

function resolveSessionRecord(
  snapshot: ArchiveSnapshot | SessionReviewSnapshot,
  entry: {
    session: {
      id: string;
      title: string;
      created_at?: string;
      workspace_id?: string;
      metadata?: Record<string, unknown>;
    };
    workspace?: Record<string, unknown>;
  },
  workspaces: Record<string, Workspace>,
  exportedAt: string,
): { session: Session; workspaceId: string } {
  const sid = entry.session.id;
  const rawSession = readSnapshotJson(snapshot, `/v1/sessions/${encodeURIComponent(sid)}`);
  if (isRecord(rawSession) && typeof rawSession.id === 'string') {
    const wsId = typeof rawSession.workspace_id === 'string' ? rawSession.workspace_id : '';
    return { session: rawSession as unknown as Session, workspaceId: wsId };
  }
  const wsId =
    typeof entry.session.workspace_id === 'string'
      ? entry.session.workspace_id
      : typeof entry.workspace?.id === 'string'
        ? entry.workspace.id
        : typeof entry.session.metadata?.workspace_id === 'string'
          ? entry.session.metadata.workspace_id
          : (Object.keys(workspaces)[0] ?? '');
  return {
    workspaceId: wsId,
    session: {
      id: sid,
      workspace_id: wsId,
      title: entry.session.title,
      status: 'completed',
      created_at: entry.session.created_at ?? exportedAt,
      updated_at: entry.session.created_at ?? exportedAt,
    } as unknown as Session,
  };
}

function readWorkspaces(snapshot: ArchiveSnapshot | SessionReviewSnapshot): Record<string, Workspace> {
  const workspaces: Record<string, Workspace> = {};
  const rawWorkspaces = readSnapshotJson(snapshot, '/v1/workspaces');
  const workspaceList = Array.isArray(rawWorkspaces)
    ? rawWorkspaces
    : isRecord(rawWorkspaces) && Array.isArray(rawWorkspaces.workspaces)
      ? rawWorkspaces.workspaces
      : [];
  for (const item of workspaceList) {
    if (isRecord(item) && typeof item.id === 'string') {
      workspaces[item.id] = item as unknown as Workspace;
    }
  }
  return workspaces;
}

/**
 * Lightweight boot hydration for piecewise archives: seeds lightweight `Session`
 * metadata for every session in the archive index and hydrates ONLY the root
 * session's transcript entities. Child sessions merge on demand via
 * `mergeArchiveSessionView`.
 */
export function hydrateArchiveBootStore(
  store: ArchivePieceStore,
  orderedSessions: readonly ArchiveSessionPieceEntry[],
  rootView: ArchiveTranscriptView,
): { workspaceId: string } {
  const workspaces = readWorkspaces(store.snapshot);
  const sessions: Record<string, Session> = {};
  const entities = {
    messages: {} as Record<string, Message>,
    tools: {} as Record<string, ToolInvocation>,
    tasks: {} as Record<string, Task>,
    subagents: {} as Record<string, SubagentRun>,
    artifacts: {} as Record<string, Artifact>,
    surfaces: {} as Record<string, unknown>,
  };

  let resolvedWorkspaceId = '';
  const exportedAt = store.index.exported_at ?? '';

  for (const entry of orderedSessions) {
    const { session, workspaceId } = resolveSessionRecord(
      store.snapshot,
      entry,
      workspaces,
      exportedAt,
    );
    sessions[entry.session.id] = session;
    if (!resolvedWorkspaceId && workspaceId) resolvedWorkspaceId = workspaceId;
  }

  const rootSessionId = orderedSessions[0]?.session.id;
  if (rootSessionId) {
    collectViewEntities(rootView, entities);
    collectCapturedSessionArtifacts(store.snapshot, rootSessionId, entities.artifacts);
  }

  if (!resolvedWorkspaceId) {
    resolvedWorkspaceId = Object.keys(workspaces)[0] ?? '';
  }

  useLiveStore.getState().replaceSnapshots({
    workspaces,
    sessions,
    messages: entities.messages,
    tools: entities.tools,
    tasks: entities.tasks,
    subagents: entities.subagents,
    artifacts: entities.artifacts,
    surfaces: entities.surfaces as Record<string, never>,
  });

  return { workspaceId: resolvedWorkspaceId };
}

/**
 * Merge a lazily decoded child session's transcript view into `useLiveStore`
 * without disturbing already-loaded sessions or hydrated tool bodies.
 */
export function mergeArchiveSessionView(
  sessionId: string,
  view: ArchiveTranscriptView,
  snapshot?: ArchiveSnapshot | SessionReviewSnapshot,
): void {
  const existingTools = useLiveStore.getState().entities.tools;
  const entities = {
    messages: {} as Record<string, Message>,
    tools: {} as Record<string, ToolInvocation>,
    tasks: {} as Record<string, Task>,
    subagents: {} as Record<string, SubagentRun>,
    artifacts: {} as Record<string, Artifact>,
    surfaces: {} as Record<string, unknown>,
  };
  collectViewEntities(view, entities, existingTools);
  collectCapturedSessionArtifacts(snapshot, sessionId, entities.artifacts);
  useLiveStore.getState().addSnapshots({
    messages: entities.messages,
    tools: entities.tools,
    tasks: entities.tasks,
    subagents: entities.subagents,
    artifacts: entities.artifacts,
    surfaces: entities.surfaces as Record<string, never>,
  });
}

/**
 * Hydrate the live entity store from a monolithic legacy archive snapshot and transcript views.
 */
export function hydrateArchiveStore(
  data: ArchiveData,
  rows: readonly ArchiveTranscriptRow[],
): { workspaceId: string } {
  const workspaces = readWorkspaces(data.snapshot);
  const sessions: Record<string, Session> = {};
  const entities = {
    messages: {} as Record<string, Message>,
    tools: {} as Record<string, ToolInvocation>,
    tasks: {} as Record<string, Task>,
    subagents: {} as Record<string, SubagentRun>,
    artifacts: {} as Record<string, Artifact>,
    surfaces: {} as Record<string, unknown>,
  };

  let resolvedWorkspaceId = '';

  for (const row of rows) {
    const sid = row.session.id;
    const { session, workspaceId } = resolveSessionRecord(
      data.snapshot,
      row,
      workspaces,
      data.transcript.exported_at,
    );
    sessions[sid] = session;
    if (!resolvedWorkspaceId && workspaceId) resolvedWorkspaceId = workspaceId;

    const view = data.transcript_views[sid];
    if (view) collectViewEntities(view, entities);
    collectCapturedSessionArtifacts(data.snapshot, sid, entities.artifacts);
  }

  if (!resolvedWorkspaceId) {
    resolvedWorkspaceId = Object.keys(workspaces)[0] ?? '';
  }

  useLiveStore.getState().replaceSnapshots({
    workspaces,
    sessions,
    messages: entities.messages,
    tools: entities.tools,
    tasks: entities.tasks,
    subagents: entities.subagents,
    artifacts: entities.artifacts,
    surfaces: entities.surfaces as Record<string, never>,
  });

  return { workspaceId: resolvedWorkspaceId };
}
