import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session, Workspace } from '@clio/core/v3';

import { connectionScope } from '@/lib/connection-scope';
import {
  ExternalAgentRequestError,
  externalAgentQueryKeys,
  externalAgentRequest,
  sessionExternalAgentMeta,
  type ExternalAgentSessionSummary,
} from '@/lib/external-agents';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

export const CODE_WORKTREE_PREFIX = 'session:';
const CODE_WORKTREE_ALIAS_PREFIX = 'code:';
const LAST_CODE_SESSION_STORAGE_KEY = 'clio.code.last-session-id.v1';

export function codeWorktreeWorkspaceId(sessionId: string): string {
  return `${CODE_WORKTREE_PREFIX}${sessionId}`;
}

export function isCodeWorktreeWorkspaceId(workspaceId: string | undefined | null): boolean {
  if (!workspaceId) return false;
  return (
    workspaceId.startsWith(CODE_WORKTREE_PREFIX) ||
    workspaceId.startsWith(CODE_WORKTREE_ALIAS_PREFIX)
  );
}

export function codeSessionIdFromWorktreeWorkspaceId(
  workspaceId: string | undefined | null,
): string | undefined {
  if (!workspaceId) return undefined;
  if (workspaceId.startsWith(CODE_WORKTREE_PREFIX)) {
    const id = workspaceId.slice(CODE_WORKTREE_PREFIX.length).trim();
    return id || undefined;
  }
  if (workspaceId.startsWith(CODE_WORKTREE_ALIAS_PREFIX)) {
    const id = workspaceId.slice(CODE_WORKTREE_ALIAS_PREFIX.length).trim();
    return id || undefined;
  }
  return undefined;
}

export function codeSessionRoute(sessionId: string): string {
  return `/code/${encodeURIComponent(sessionId)}`;
}

export function isCodeWorktreeMissingError(error: unknown): boolean {
  return (
    error instanceof ExternalAgentRequestError &&
    error.code === 'code_worktree_missing'
  );
}

export function isCodeRewindRecoveryError(error: unknown): boolean {
  return (
    error instanceof ExternalAgentRequestError &&
    error.code === 'rewind_recovery_required'
  );
}

/**
 * Resolves the isolated worktree cwd for new Code terminal launches.
 * Returns `undefined` when the worktree is missing or the thread is in rewind
 * recovery (via either session metadata or Git status 409), even if a stale
 * cached Git status still holds the old path.
 */
export function resolveCodeTerminalCwd(options: {
  externalMeta: ReturnType<typeof sessionExternalAgentMeta>;
  gitStatusData?: Pick<CodeGitStatus, 'worktree_path'>;
  gitStatusError?: unknown;
}): string | undefined {
  if (
    isCodeWorktreeMissingError(options.gitStatusError) ||
    isCodeRewindRecoveryError(options.gitStatusError) ||
    options.externalMeta?.pendingRewind
  ) {
    return undefined;
  }
  return (
    options.externalMeta?.worktree_path?.trim() ||
    options.gitStatusData?.worktree_path?.trim() ||
    undefined
  );
}

function lastCodeSessionKey(scope: string): string {
  return `${LAST_CODE_SESSION_STORAGE_KEY}:${encodeURIComponent(scope)}`;
}

export function readLastCodeSessionId(scope: string): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const key = lastCodeSessionKey(scope);
    const value =
      window.localStorage.getItem(key)?.trim() || window.sessionStorage.getItem(key)?.trim();
    return value || undefined;
  } catch {
    return undefined;
  }
}

export function rememberLastCodeSessionId(
  scope: string,
  sessionId: string | null | undefined,
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = lastCodeSessionKey(scope);
    if (sessionId && sessionId.trim()) {
      const normalized = sessionId.trim();
      window.localStorage.setItem(key, normalized);
      window.sessionStorage.removeItem(key);
    } else {
      window.localStorage.removeItem(key);
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage failures in private browsing contexts.
  }
}

export interface CodeGitRemote {
  name: string;
  url: string;
  host?: string;
  hosted?: boolean;
}

export interface CodeGitWorktree {
  path: string;
  head?: string;
  branch?: string;
  bare?: boolean;
  detached?: boolean;
}

export interface CodeRepoInfo {
  is_git_repo: boolean;
  path: string;
  repo_root: string;
  head_commit: string;
  branch: string;
  detached: boolean;
  dirty: boolean;
  branches: string[];
  remotes: CodeGitRemote[];
  worktrees: CodeGitWorktree[];
  reason: string;
}

export interface CodeGitChangedFile {
  path: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  insertions: number;
  deletions: number;
}

export interface CodeGitCommitEntry {
  sha: string;
  short_sha: string;
  subject: string;
  author: string;
  authored_at: string;
}

export interface CodeGitStatus {
  is_git_repo: boolean;
  reason?: string;
  worktree_path: string;
  repo_root: string;
  branch: string;
  detached: boolean;
  head_commit: string;
  base_commit: string;
  base_branch: string;
  dirty: boolean;
  staged_count: number;
  unstaged_count: number;
  untracked_count: number;
  ahead: number;
  behind: number;
  remotes: CodeGitRemote[];
  files: CodeGitChangedFile[];
  commits: CodeGitCommitEntry[];
  commits_truncated: boolean;
}

export interface CodeGitDiffFile {
  path: string;
  status: string;
  insertions: number;
  deletions: number;
}

export interface CodeGitDiff {
  worktree_path: string;
  repo_root?: string;
  branch: string;
  head_commit?: string;
  base_commit?: string;
  base_ref?: string;
  base_branch: string;
  dirty: boolean;
  patch: string;
  diff_text?: string;
  unified_diff?: string;
  truncated: boolean;
  total_bytes?: number;
  files: CodeGitDiffFile[];
}

export interface CodeGitCommitInput {
  message: string;
  paths?: string[] | null;
  stage_all?: boolean;
}

export interface CodeGitCommitResult {
  worktree_path: string;
  commit_sha: string;
  branch: string;
  message: string;
  files_changed: number;
  summary?: string;
}

export interface CodeGitRevertInput {
  paths?: string[] | null;
  confirmed: true;
  include_untracked?: boolean;
}

export interface CodeGitRevertResult {
  worktree_path: string;
  reverted_files: string[];
}

export interface CodeGitPushInput {
  remote?: string;
  branch?: string | null;
  set_upstream?: boolean;
}

export interface CodeGitPushResult {
  worktree_path: string;
  remote: string;
  branch: string;
  output: string;
  pushed?: boolean;
}

export interface CodeGitCreatePrInput {
  title: string;
  body?: string;
  base?: string | null;
  draft?: boolean;
  remote?: string;
}

export interface CodeGitCreatePrResult {
  worktree_path: string;
  url: string;
  number?: number | null;
  title: string;
  base: string;
  draft: boolean;
}

export type CodeGitLandStrategy = 'squash' | 'auto' | 'ff_only';

export type CodeGitLandOutcome =
  | 'squashed'
  | 'fast_forward'
  | 'merged'
  | 'up_to_date'
  | 'conflicts'
  | 'not_fast_forward';

export interface CodeGitLandInput {
  strategy?: CodeGitLandStrategy;
  message?: string | null;
  base_branch?: string | null;
  title?: string | null;
}

export interface CodeGitLandResult {
  landed: boolean;
  outcome?: CodeGitLandOutcome | (string & {});
  strategy?: CodeGitLandStrategy | (string & {});
  source_branch?: string;
  target_branch?: string;
  commit_sha?: string | null;
  conflicts?: string[];
  message?: string;
}

export interface CodeSessionGroup {
  key: string;
  label: string;
  workspaceName?: string;
  repoPath?: string;
  workspaceId?: string;
  sessions: ExternalAgentSessionSummary[];
}

function pathBasename(path: string): string {
  const normalized = path.replace(/[\\/]+$/u, '');
  const parts = normalized.split(/[\\/]/u).filter(Boolean);
  return parts[parts.length - 1] || normalized;
}

function normalizePathKey(path: string): string {
  return path.replace(/[\\/]+$/u, '').toLowerCase();
}

export function groupCodeSessions(
  sessions: ExternalAgentSessionSummary[],
  workspaces: readonly Workspace[],
  sessionLookup?: Map<string, Session>,
): CodeSessionGroup[] {
  const workspaceById = new Map(workspaces.map((ws) => [ws.id, ws]));
  const groups = new Map<string, CodeSessionGroup>();

  for (const session of sessions) {
    const meta = sessionExternalAgentMeta(session.metadata);
    const workspace = workspaceById.get(session.workspace_id);
    const repoPath = meta?.repo_root || workspace?.path || meta?.worktree_path || undefined;
    const key = repoPath
      ? `path:${normalizePathKey(repoPath)}`
      : `ws:${session.workspace_id || 'default'}`;

    let group = groups.get(key);
    if (!group) {
      const repoRootDistinct =
        Boolean(meta?.repo_root) &&
        (!workspace?.path || normalizePathKey(meta!.repo_root!) !== normalizePathKey(workspace.path));
      const label = repoRootDistinct
        ? pathBasename(meta!.repo_root!)
        : workspace?.name?.trim() ||
          (repoPath ? pathBasename(repoPath) : session.workspace_id || 'Workspace');
      group = {
        key,
        label,
        workspaceName: workspace?.name?.trim() || undefined,
        repoPath,
        workspaceId: workspace?.id ?? session.workspace_id,
        sessions: [],
      };
      groups.set(key, group);
    }

    const hydrated = sessionLookup?.get(session.id);
    group.sessions.push(
      hydrated
        ? {
            ...session,
            title: hydrated.title?.trim() || session.title,
            state: hydrated.state || session.state,
            updated_at: hydrated.updated_at || session.updated_at,
            created_at: hydrated.created_at || session.created_at,
          }
        : session,
    );
  }

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      sessions: [...group.sessions].sort((left, right) => {
        const leftTime = left.updated_at || left.created_at || '';
        const rightTime = right.updated_at || right.created_at || '';
        return rightTime.localeCompare(leftTime);
      }),
    }))
    .sort((left, right) => {
      const leftHead = left.sessions[0]?.updated_at || left.sessions[0]?.created_at || '';
      const rightHead = right.sessions[0]?.updated_at || right.sessions[0]?.created_at || '';
      if (leftHead !== rightHead) return rightHead.localeCompare(leftHead);
      return left.label.localeCompare(right.label);
    });
}

function invalidateWorktreeFiles(
  queryClient: ReturnType<typeof useQueryClient>,
  endpoint: string,
  sessionId: string,
): void {
  const worktreeWid = codeWorktreeWorkspaceId(sessionId);
  void queryClient.invalidateQueries({
    queryKey: queryKeys.key('workspace-files', endpoint, worktreeWid),
  });
  void queryClient.invalidateQueries({
    queryKey: queryKeys.key('workspace-file', endpoint, worktreeWid),
  });
  void queryClient.invalidateQueries({
    queryKey: queryKeys.key('workspace-file-bytes', endpoint, worktreeWid),
  });
}

export function useCodeRepoInfo(
  agentId: string | undefined,
  target: { path?: string; workspaceId?: string },
  enabled = true,
) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const path = target.path?.trim() || '';
  const workspaceId = target.workspaceId?.trim() || '';
  const hasTarget = Boolean(path || workspaceId);

  return useQuery({
    queryKey: queryKeys.key('code-repo', scope, agentId ?? '', path || workspaceId),
    enabled: enabled && Boolean(settings.endpoint && agentId && hasTarget),
    staleTime: 10_000,
    retry: false,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (path) {
        params.set('path', path);
      } else if (workspaceId) {
        params.set('workspace_id', workspaceId);
      }
      return externalAgentRequest<CodeRepoInfo>(
        settings.endpoint,
        settings.token,
        `/v1/external-agents/${encodeURIComponent(agentId ?? '')}/repo?${params.toString()}`,
        { signal },
      );
    },
  });
}

export function useCodeSessionRepoInfo(sessionId: string | undefined, enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: [...externalAgentQueryKeys.diff(scope, sessionId ?? ''), 'repo'] as const,
    enabled: enabled && Boolean(settings.endpoint && sessionId),
    staleTime: 15_000,
    retry: false,
    queryFn: ({ signal }) =>
      externalAgentRequest<CodeRepoInfo>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId ?? '')}/external-agent/repo`,
        { signal },
      ),
  });
}

export function useCodeGitStatus(
  sessionId: string | undefined,
  options?: { enabled?: boolean; limit?: number },
) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const enabled = options?.enabled ?? true;
  const limit = options?.limit ?? 50;

  return useQuery({
    queryKey: [...externalAgentQueryKeys.diff(scope, sessionId ?? ''), 'status', limit] as const,
    enabled: enabled && Boolean(settings.endpoint && sessionId),
    staleTime: 4_000,
    retry: false,
    queryFn: ({ signal }) =>
      externalAgentRequest<CodeGitStatus>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId ?? '')}/external-agent/git/status?limit=${limit}`,
        { signal },
      ),
  });
}

export function useCodeGitDiff(
  sessionId: string | undefined,
  options?: {
    enabled?: boolean;
    path?: string;
    againstBase?: boolean;
    includeUntracked?: boolean;
    maxBytes?: number;
  },
) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const enabled = options?.enabled ?? true;
  const path = options?.path ?? '';
  const againstBase = options?.againstBase ?? true;
  const includeUntracked = options?.includeUntracked ?? true;
  const maxBytes = options?.maxBytes;

  return useQuery({
    queryKey: [
      ...externalAgentQueryKeys.diff(scope, sessionId ?? ''),
      'patch',
      path,
      againstBase,
      includeUntracked,
      maxBytes ?? null,
    ] as const,
    enabled: enabled && Boolean(settings.endpoint && sessionId),
    staleTime: 4_000,
    retry: false,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({
        against_base: String(againstBase),
        include_untracked: String(includeUntracked),
      });
      if (path) params.set('path', path);
      if (maxBytes !== undefined) params.set('max_bytes', String(maxBytes));
      return externalAgentRequest<CodeGitDiff>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId ?? '')}/external-agent/diff?${params.toString()}`,
        { signal },
      );
    },
  });
}

export function useCodeGitCommit(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();

  return useMutation({
    onMutate: () => ({ scope, endpoint: settings.endpoint, sessionId }),
    mutationFn: async (input: CodeGitCommitInput) => {
      if (!sessionId) throw new Error('No code session selected');
      return externalAgentRequest<CodeGitCommitResult>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/git/commit`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: input.message,
            paths: input.paths ?? undefined,
            stage_all: input.stage_all ?? true,
          }),
        },
      );
    },
    onSuccess: (_result, _variables, context) => {
      const sid = context?.sessionId ?? sessionId;
      if (!sid) return;
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.diff(context?.scope ?? scope, sid),
      });
      invalidateWorktreeFiles(queryClient, context?.endpoint ?? settings.endpoint, sid);
    },
  });
}

export function useCodeGitRevert(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();

  return useMutation({
    onMutate: () => ({ scope, endpoint: settings.endpoint, sessionId }),
    mutationFn: async (input: CodeGitRevertInput) => {
      if (!sessionId) throw new Error('No code session selected');
      return externalAgentRequest<CodeGitRevertResult>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/git/revert`,
        {
          method: 'POST',
          body: JSON.stringify({
            paths: input.paths ?? undefined,
            confirmed: true,
            include_untracked: input.include_untracked ?? false,
          }),
        },
      );
    },
    onSuccess: (_result, _variables, context) => {
      const sid = context?.sessionId ?? sessionId;
      if (!sid) return;
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.diff(context?.scope ?? scope, sid),
      });
      invalidateWorktreeFiles(queryClient, context?.endpoint ?? settings.endpoint, sid);
    },
  });
}

export function useCodeGitPush(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();

  return useMutation({
    onMutate: () => ({ scope, sessionId }),
    mutationFn: async (input: CodeGitPushInput) => {
      if (!sessionId) throw new Error('No code session selected');
      return externalAgentRequest<CodeGitPushResult>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/git/push`,
        {
          method: 'POST',
          body: JSON.stringify({
            remote: input.remote || 'origin',
            branch: input.branch ?? undefined,
            set_upstream: input.set_upstream ?? true,
          }),
        },
      );
    },
    onSuccess: (_result, _variables, context) => {
      const sid = context?.sessionId ?? sessionId;
      if (!sid) return;
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.diff(context?.scope ?? scope, sid),
      });
    },
  });
}

export function useCodeGitCreatePr(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();

  return useMutation({
    onMutate: () => ({ scope, sessionId }),
    mutationFn: async (input: CodeGitCreatePrInput) => {
      if (!sessionId) throw new Error('No code session selected');
      return externalAgentRequest<CodeGitCreatePrResult>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/git/pr`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: input.title,
            body: input.body ?? '',
            base: input.base ?? undefined,
            draft: input.draft ?? false,
            remote: input.remote || 'origin',
          }),
        },
      );
    },
    onSuccess: (_result, _variables, context) => {
      const sid = context?.sessionId ?? sessionId;
      if (!sid) return;
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.diff(context?.scope ?? scope, sid),
      });
    },
  });
}

export function useCodeGitLand(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();

  return useMutation({
    onMutate: () => ({ scope, endpoint: settings.endpoint, sessionId }),
    mutationFn: async (input: CodeGitLandInput) => {
      if (!sessionId) throw new Error('No code session selected');
      return externalAgentRequest<CodeGitLandResult>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/land`,
        {
          method: 'POST',
          body: JSON.stringify({
            strategy: input.strategy ?? 'squash',
            message: input.message || undefined,
            base_branch: input.base_branch || undefined,
            title: input.title || undefined,
          }),
        },
      );
    },
    onSuccess: (_result, _variables, context) => {
      const sid = context?.sessionId ?? sessionId;
      const targetScope = context?.scope ?? scope;
      if (sid) {
        void queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.diff(targetScope, sid),
        });
        invalidateWorktreeFiles(queryClient, context?.endpoint ?? settings.endpoint, sid);
      }
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.sessionsPrefix(targetScope),
      });
    },
  });
}
