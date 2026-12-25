import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { scheduleBackgroundRead } from '@/lib/background-read-scheduler';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';

export interface ExternalAgentAvailability {
  available: boolean;
  reason: string;
  message: string;
  fix?: string;
  details?: Record<string, unknown>;
}

export interface ExternalAgentSettingOption {
  value: string;
  name: string;
  description?: string;
}

export interface ExternalAgentSettingGroup {
  group: string;
  name: string;
  options: ExternalAgentSettingOption[];
}

export interface ExternalAgentSetting {
  id: string;
  name: string;
  description?: string;
  category?: string;
  type: 'select' | 'boolean';
  current_value: string | boolean;
  options?: ExternalAgentSettingOption[];
  groups?: ExternalAgentSettingGroup[];
}

export interface ExternalAgentEntry {
  id: string;
  plugin_id: string;
  plugin_ref: string;
  title: string;
  description: string;
  protocol: 'acp' | 'a2a' | string;
  profile?: string;
  platforms: string[];
  model_proxy: boolean;
  workspace_mode?: string;
  surfaces?: string[];
  endpoint?: string;
  subagent?: {
    id?: string;
    name?: string;
    description?: string;
  } | null;
  availability: ExternalAgentAvailability;
}

export interface ExternalAgentSettingsState {
  session_id?: string | null;
  agent_id: string;
  protocol: 'acp' | 'a2a' | string;
  active: boolean;
  editable?: boolean;
  settings: ExternalAgentSetting[];
  settings_extension?: string | null;
  extension_uri?: string | null;
  agent_card?: {
    name?: string;
    description?: string;
    version?: string;
    url?: string;
    skills?: Array<{ id?: string; name?: string; description?: string; tags?: string[] }>;
    capabilities?: {
      streaming?: boolean;
      pushNotifications?: boolean;
      stateTransitionHistory?: boolean;
      extensions?: Array<{ uri?: string; description?: string; required?: boolean }>;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  } | null;
}

export interface ExternalAgentDiffFile {
  path: string;
  status: string;
  insertions: number;
  deletions: number;
}

export interface ExternalAgentDiff {
  branch: string;
  base_branch: string;
  worktree_path: string;
  files: ExternalAgentDiffFile[];
  patch: string;
  truncated: boolean;
  dirty: boolean;
}

export interface ExternalAgentLandResult {
  landed: boolean;
  strategy: string;
  source_branch: string;
  target_branch: string;
  commit_sha: string;
  conflicts: string[];
  message: string;
}

export interface CreateExternalAgentSessionInput {
  agentId: string;
  workspaceId?: string;
  title?: string;
  repoPath?: string;
  baseBranch?: string;
  providerId?: string;
  modelId?: string;
}

export interface CreateExternalAgentSessionResponse {
  session: {
    id: string;
    workspace_id: string;
    title: string;
    metadata?: Record<string, unknown>;
  };
  external_agent: {
    id: string;
    protocol: string;
    plugin_ref?: string;
    worktree_path?: string;
    branch?: string;
    base_branch?: string;
    repo_root?: string;
  };
  settings: ExternalAgentSettingsState;
  agent_card?: Record<string, unknown> | null;
}

export interface CodeCheckpoint {
  paired: boolean;
  files: boolean;
  summary: boolean;
  detail: string;
}

export function sessionExternalAgentMeta(
  metadata: Record<string, unknown> | null | undefined,
): {
  id: string;
  protocol?: string;
  plugin_ref?: string;
  worktree_path?: string;
  branch?: string;
  base_branch?: string;
  repo_root?: string;
  checkpoints: boolean;
  pendingRewindMessageId?: string;
  checkpoint?: CodeCheckpoint;
} | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const raw = metadata.external_agent;
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id.trim()) return null;
  const point = record.checkpoint;
  const pending = record.pending_rewind;
  return {
    id: record.id.trim(),
    protocol: typeof record.protocol === 'string' ? record.protocol : undefined,
    plugin_ref: typeof record.plugin_ref === 'string' ? record.plugin_ref : undefined,
    worktree_path: typeof record.worktree_path === 'string' ? record.worktree_path : undefined,
    branch: typeof record.branch === 'string' ? record.branch : undefined,
    base_branch: typeof record.base_branch === 'string' ? record.base_branch : undefined,
    repo_root: typeof record.repo_root === 'string' ? record.repo_root : undefined,
    checkpoints: record.checkpoints === true,
    pendingRewindMessageId:
      pending &&
      typeof pending === 'object' &&
      'message_id' in pending &&
      typeof pending.message_id === 'string'
        ? pending.message_id
        : undefined,
    checkpoint:
      point && typeof point === 'object' && !Array.isArray(point)
        ? {
            paired: 'ready' in point && point.ready === true,
            files: 'files' in point && point.files === true,
            summary: 'summary' in point && point.summary === true,
            detail: 'detail' in point && typeof point.detail === 'string' ? point.detail : '',
          }
        : undefined,
  };
}

async function externalAgentRequest<T>(
  endpoint: string,
  token: string | undefined,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const base = endpoint.replace(/\/+$/u, '');
  const headers = new Headers(init?.headers);
  headers.set('Accept', 'application/json');
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const payload = (await response.json()) as {
        error?: unknown;
        detail?: unknown;
        message?: unknown;
      };
      if (
        payload.error &&
        typeof payload.error === 'object' &&
        'message' in payload.error &&
        typeof (payload.error as { message?: unknown }).message === 'string' &&
        (payload.error as { message: string }).message.trim()
      ) {
        detail = (payload.error as { message: string }).message;
      } else if (typeof payload.error === 'string' && payload.error.trim()) {
        detail = payload.error;
      } else if (typeof payload.detail === 'string' && payload.detail.trim()) {
        detail = payload.detail;
      } else if (
        payload.detail &&
        typeof payload.detail === 'object' &&
        'message' in payload.detail &&
        typeof (payload.detail as { message?: unknown }).message === 'string' &&
        (payload.detail as { message: string }).message.trim()
      ) {
        detail = (payload.detail as { message: string }).message;
      } else if (typeof payload.message === 'string' && payload.message.trim()) {
        detail = payload.message;
      }
    } catch {
      // keep status text
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export const externalAgentQueryKeys = {
  list: (scope: string) => ['external-agents', scope] as const,
  sessionsPrefix: (scope: string) => ['external-agent-sessions', scope] as const,
  sessions: (scope: string, agentId: string, workspaceId: string, limit: number) =>
    ['external-agent-sessions', scope, agentId, workspaceId, limit] as const,
  settings: (scope: string, sessionId: string) =>
    ['external-agent-settings', scope, sessionId] as const,
  agentSettingsPrefix: (scope: string) =>
    ['external-agent-settings-by-agent', scope] as const,
  agentSettings: (scope: string, agentId: string) =>
    ['external-agent-settings-by-agent', scope, agentId] as const,
  diff: (scope: string, sessionId: string) =>
    ['external-agent-diff', scope, sessionId] as const,
};

export function selectExternalAgentsForSurface(
  agents: readonly ExternalAgentEntry[] | undefined,
  surface: string,
): ExternalAgentEntry[] {
  if (!agents?.length) return [];
  const target = surface.trim().toLowerCase();
  const matched = agents.filter((entry) =>
    (entry.surfaces ?? []).some((item) => item.trim().toLowerCase() === target),
  );
  const available = matched.filter((entry) => entry.availability.available);
  const unavailable = matched.filter((entry) => !entry.availability.available);
  return [...available, ...unavailable];
}

export function isClioCoder(agent: { id: string; protocol?: string } | null): boolean {
  return agent?.id === 'clio-coder' && agent.protocol === 'acp';
}

export function selectCodeExternalAgents(
  agents: readonly ExternalAgentEntry[] | undefined,
): ExternalAgentEntry[] {
  return selectExternalAgentsForSurface(agents, 'code').filter(
    (entry) => entry.plugin_id === 'coding' && isClioCoder(entry),
  );
}

export function findCodeExternalAgent(
  agents: readonly ExternalAgentEntry[] | undefined,
): ExternalAgentEntry | undefined {
  return selectCodeExternalAgents(agents)[0];
}

export function useExternalAgents(enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: externalAgentQueryKeys.list(scope),
    enabled: enabled && Boolean(settings.endpoint),
    staleTime: 15_000,
    queryFn: async ({ signal }) => {
      const payload = await scheduleBackgroundRead(
        settings.endpoint,
        signal,
        () =>
          externalAgentRequest<{
            agents?: ExternalAgentEntry[];
            external_agents?: ExternalAgentEntry[];
          }>(settings.endpoint, settings.token, '/v1/external-agents', { signal }),
        'normal',
      );
      return payload.agents ?? payload.external_agents ?? [];
    },
  });
}

export interface ExternalAgentSessionSummary {
  id: string;
  title: string;
  workspace_id: string;
  branch?: string;
  metadata?: Record<string, unknown>;
}

export interface ExternalAgentSessionsOptions {
  enabled?: boolean;
  workspaceId?: string;
  limit?: number;
}

interface ExternalAgentSessionsPage {
  sessions: ExternalAgentSessionSummary[];
  next_cursor: string | null;
  has_more: boolean;
}

export function useExternalAgentSessions(
  agentId: string | undefined,
  options: boolean | ExternalAgentSessionsOptions = true,
) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const opts: ExternalAgentSessionsOptions =
    typeof options === 'boolean' ? { enabled: options } : options;
  const enabled = opts.enabled ?? true;
  const workspaceId = opts.workspaceId?.trim() || '';
  const limit = opts.limit ?? 20;

  return useInfiniteQuery({
    queryKey: externalAgentQueryKeys.sessions(scope, agentId ?? '', workspaceId, limit),
    enabled: enabled && Boolean(settings.endpoint && agentId),
    staleTime: 10_000,
    initialPageParam: '',
    queryFn: async ({ pageParam, signal }): Promise<ExternalAgentSessionsPage> => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (workspaceId) params.set('workspace_id', workspaceId);
      if (pageParam) params.set('cursor', pageParam);
      const payload = await externalAgentRequest<{
        sessions?: Array<{
          id?: string;
          title?: string;
          workspace_id?: string;
          metadata?: Record<string, unknown>;
        }>;
        next_cursor?: string | null;
        has_more?: boolean;
      }>(
        settings.endpoint,
        settings.token,
        `/v1/external-agents/${encodeURIComponent(agentId ?? '')}/sessions?${params.toString()}`,
        { signal },
      );
      const matched: ExternalAgentSessionSummary[] = [];
      for (const row of payload.sessions ?? []) {
        const meta = sessionExternalAgentMeta(row.metadata);
        if (!meta || meta.id !== agentId || !row.id) continue;
        matched.push({
          id: row.id,
          title: (row.title && row.title.trim()) || row.id,
          workspace_id: row.workspace_id || 'ws_default',
          branch: meta.branch,
          metadata: row.metadata,
        });
      }
      return {
        sessions: matched,
        next_cursor: payload.next_cursor ?? null,
        has_more: Boolean(payload.has_more && payload.next_cursor),
      };
    },
    getNextPageParam: (lastPage) => (lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined),
    select: (infiniteData): ExternalAgentSessionSummary[] => {
      const seen = new Set<string>();
      const flattened: ExternalAgentSessionSummary[] = [];
      for (const page of infiniteData.pages) {
        for (const row of page.sessions) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          flattened.push(row);
        }
      }
      return flattened;
    },
  });
}

export function useSessionExternalAgentSettings(sessionId: string | undefined, enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: externalAgentQueryKeys.settings(scope, sessionId ?? ''),
    enabled: enabled && Boolean(settings.endpoint && sessionId),
    staleTime: 5_000,
    queryFn: ({ signal }) =>
      externalAgentRequest<ExternalAgentSettingsState>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId ?? '')}/external-agent/settings`,
        { signal },
      ),
  });
}

export function useAgentExternalSettings(agentId: string | undefined, enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: externalAgentQueryKeys.agentSettings(scope, agentId ?? ''),
    enabled: enabled && Boolean(settings.endpoint && agentId),
    staleTime: 5_000,
    queryFn: ({ signal }) =>
      externalAgentRequest<ExternalAgentSettingsState>(
        settings.endpoint,
        settings.token,
        `/v1/external-agents/${encodeURIComponent(agentId ?? '')}/settings`,
        { signal },
      ),
  });
}

export function useSetExternalAgentSetting(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  return useMutation({
    onMutate: () => ({ scope, sessionId }),
    mutationFn: async (input: { settingId: string; value: string | boolean }) => {
      if (!sessionId) throw new Error('No session selected');
      return externalAgentRequest<ExternalAgentSettingsState>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/settings`,
        {
          method: 'POST',
          body: JSON.stringify({
            setting_id: input.settingId,
            value: input.value,
          }),
        },
      );
    },
    onSuccess: (next, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      const targetSessionId = context?.sessionId ?? sessionId;
      if (targetSessionId) {
        queryClient.setQueryData(externalAgentQueryKeys.settings(targetScope, targetSessionId), next);
      }
      if (next.agent_id) {
        void queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.agentSettings(targetScope, next.agent_id),
        });
      }
    },
  });
}

export function useCreateExternalAgentSession() {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  return useMutation({
    onMutate: () => ({ scope }),
    mutationFn: (input: CreateExternalAgentSessionInput) =>
      externalAgentRequest<CreateExternalAgentSessionResponse>(
        settings.endpoint,
        settings.token,
        `/v1/external-agents/${encodeURIComponent(input.agentId)}/sessions`,
        {
          method: 'POST',
          body: JSON.stringify({
            workspace_id: input.workspaceId,
            title: input.title,
            repo_path: input.repoPath,
            base_branch: input.baseBranch,
            provider_id: input.providerId,
            model_id: input.modelId,
          }),
        },
      ),
    onSuccess: (_result, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.sessionsPrefix(targetScope),
      });
    },
  });
}

export function useSessionExternalAgentDiff(sessionId: string | undefined, enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: externalAgentQueryKeys.diff(scope, sessionId ?? ''),
    enabled: enabled && Boolean(settings.endpoint && sessionId),
    staleTime: 4_000,
    queryFn: ({ signal }) =>
      externalAgentRequest<ExternalAgentDiff>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId ?? '')}/external-agent/diff`,
        { signal },
      ),
  });
}

export function useLandExternalAgentBranch(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  return useMutation({
    onMutate: () => ({ scope, sessionId }),
    mutationFn: async (input: {
      strategy: 'squash' | 'merge' | 'ff-only';
      message?: string;
      targetBranch?: string;
    }) => {
      if (!sessionId) throw new Error('No session selected');
      return externalAgentRequest<ExternalAgentLandResult>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/land`,
        {
          method: 'POST',
          body: JSON.stringify({
            strategy: input.strategy,
            message: input.message,
            target_branch: input.targetBranch,
          }),
        },
      );
    },
    onSuccess: (_result, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      const targetSessionId = context?.sessionId ?? sessionId;
      if (!targetSessionId) return;
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.diff(targetScope, targetSessionId),
      });
    },
  });
}
