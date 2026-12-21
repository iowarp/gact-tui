import type {
  Artifact,
  Session,
  SessionReviewSnapshot,
  SubagentRun,
  Task,
  ToolInvocation,
  Workspace,
} from '@clio/core/v3';
import { useLiveStore } from '@/store/live-store';
import type { ArchiveData, ArchiveTranscriptRow } from './archive-workbench';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readSnapshotJson(snapshot: SessionReviewSnapshot, path: string): unknown {
  const entry = snapshot.responses[`GET ${path}`];
  return entry?.json;
}

/**
 * Hydrate the live entity store from the captured archive snapshot and transcript views so
 * reused live workbench components (`WorkbenchPlanTab`, `AgentCompositionView`,
 * `WorkbenchActivityList`, `WorkbenchActivityDetail`, `ClioSubagentCanvasView`) read real
 * offline session, workspace, tool, task, subagent, and artifact entities.
 */
export function hydrateArchiveStore(
  data: ArchiveData,
  rows: readonly ArchiveTranscriptRow[],
): { workspaceId: string } {
  const workspaces: Record<string, Workspace> = {};
  const rawWorkspaces = readSnapshotJson(data.snapshot, '/v1/workspaces');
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

  const sessions: Record<string, Session> = {};
  const messages: Record<string, never> = {};
  const tools: Record<string, ToolInvocation> = {};
  const tasks: Record<string, Task> = {};
  const subagents: Record<string, SubagentRun> = {};
  const artifacts: Record<string, Artifact> = {};
  const surfaces: Record<string, never> = {};

  let resolvedWorkspaceId = '';

  for (const row of rows) {
    const sid = row.session.id;
    const rawSession = readSnapshotJson(data.snapshot, `/v1/sessions/${encodeURIComponent(sid)}`);
    if (isRecord(rawSession) && typeof rawSession.id === 'string') {
      sessions[sid] = rawSession as unknown as Session;
      if (!resolvedWorkspaceId && typeof rawSession.workspace_id === 'string') {
        resolvedWorkspaceId = rawSession.workspace_id;
      }
    } else {
      const wsId =
        typeof row.session.workspace_id === 'string'
          ? row.session.workspace_id
          : typeof row.session.metadata?.workspace_id === 'string'
            ? row.session.metadata.workspace_id
            : Object.keys(workspaces)[0] ?? '';
      if (!resolvedWorkspaceId && wsId) resolvedWorkspaceId = wsId;
      sessions[sid] = {
        id: sid,
        workspace_id: wsId,
        title: row.session.title,
        status: 'completed',
        created_at: row.session.created_at ?? data.transcript.exported_at,
        updated_at: row.session.created_at ?? data.transcript.exported_at,
      } as unknown as Session;
    }

    const view = data.transcript_views[sid];
    if (!view) continue;
    for (const item of view.messages) {
      if (isRecord(item) && typeof item.id === 'string') {
        (messages as Record<string, unknown>)[item.id] = item;
      }
    }
    for (const item of view.tools) {
      if (isRecord(item) && typeof item.id === 'string') {
        tools[item.id] = item as unknown as ToolInvocation;
      }
    }
    for (const item of view.tasks) {
      if (isRecord(item) && typeof item.id === 'string') {
        tasks[item.id] = item as unknown as Task;
      }
    }
    for (const item of view.subagents) {
      if (isRecord(item) && typeof item.id === 'string') {
        subagents[item.id] = item as unknown as SubagentRun;
      }
    }
    for (const item of view.artifacts) {
      if (isRecord(item) && typeof item.id === 'string') {
        artifacts[item.id] = item as unknown as Artifact;
      }
    }
    for (const item of view.surfaces) {
      if (isRecord(item) && typeof item.id === 'string') {
        (surfaces as Record<string, unknown>)[item.id] = item;
      }
    }

    // Also pull artifacts captured via GET /v1/sessions/{sid}/artifacts (paginated)
    for (const [key, entry] of Object.entries(data.snapshot.responses)) {
      if (
        entry.json === undefined ||
        !key.startsWith(`GET /v1/sessions/${encodeURIComponent(sid)}/artifacts`)
      )
        continue;
      const body = entry.json;
      const items = Array.isArray(body)
        ? body
        : isRecord(body) && Array.isArray(body.artifacts)
          ? body.artifacts
          : [];
      for (const item of items) {
        if (isRecord(item) && typeof item.id === 'string' && !artifacts[item.id]) {
          artifacts[item.id] = item as unknown as Artifact;
        }
      }
    }
  }

  if (!resolvedWorkspaceId) {
    resolvedWorkspaceId = Object.keys(workspaces)[0] ?? '';
  }

  useLiveStore.getState().replaceSnapshots({
    workspaces,
    sessions,
    messages,
    tools,
    tasks,
    subagents,
    artifacts,
    surfaces,
  });

  return { workspaceId: resolvedWorkspaceId };
}
