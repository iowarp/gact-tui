import { z } from 'zod';

const codeEngineStatusSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  auth_mode: z.enum(['proxy', 'native']),
  supports_steer: z.boolean(),
  supports_load: z.boolean(),
  supports_images: z.boolean().optional(),
  available: z.boolean(),
  resolved_binary: z.string().nullable(),
  unavailable_reason: z.string(),
});

export const codeEngineCatalogSchema = z.object({
  engines: z.array(codeEngineStatusSchema),
  provider_engines: z.record(z.string().min(1)).optional(),
  default_engine_id: z.string().min(1).optional(),
});

export type CodeEngineCatalog = z.infer<typeof codeEngineCatalogSchema>;
export type CodeEngineStatus = z.infer<typeof codeEngineStatusSchema>;
export type CodeAuthMode = CodeEngineStatus['auth_mode'];
export type CodeSessionMode = 'plan' | 'edit' | 'architect';
export type CodeApprovalMode = 'ask' | 'auto-edits' | 'bypass' | 'ai-review' | 'spotter-ai';

export interface CodeSessionMetadata {
  repo_root?: string;
  worktree_path?: string;
  branch?: string;
  base_commit?: string;
  /** The branch landing merges into; empty when the thread was not started from one. */
  base_branch?: string;
  owns_worktree?: boolean;
  engine_id?: string;
  auth_mode?: CodeAuthMode;
  acp_session_id?: string;
  engine_options?: Record<string, string | boolean>;
  engine_offered?: Array<{
    id: string;
    name: string;
    category?: string;
    type?: string;
    current?: unknown;
    values?: Array<{ value: unknown; name: string }>;
    settable?: boolean;
  }>;
}

export interface CodeSessionModelRef {
  provider_id?: string;
  model_id?: string;
}

export interface CodeSessionRecord {
  id: string;
  workspace_id: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string;
  model: CodeSessionModelRef;
  mode: CodeSessionMode;
  approval_mode: CodeApprovalMode;
  tokens_input: number;
  tokens_output: number;
  cost_usd: number | null;
  session_kind: 'code';
  metadata: {
    session_kind?: 'code';
    code?: CodeSessionMetadata;
    [key: string]: unknown;
  };
}

export interface CodeSessionListResponse {
  sessions: CodeSessionRecord[];
  by_repo: Record<string, CodeSessionRecord[]>;
}

export interface CodeUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  cost_usd: number | null;
}

export interface CodeToolCall {
  id: string;
  title: string;
  kind: string;
  status: string;
  detail?: string;
}

export interface CodeTurnResponse {
  session_id: string;
  acp_session_id: string;
  stop_reason: string;
  text: string;
  tool_calls: CodeToolCall[];
  usage: CodeUsage;
  steered: boolean;
  error: string | null;
  /** The typed cause when the turn ended badly, such as `upstream_unauthorized`. */
  reason?: string | null;
}

export interface CodeSteerResponse {
  accepted: boolean;
  delivery: string;
  detail: string;
}

export interface CodeWorktreeEntry {
  path: string;
  head: string;
  branch: string;
  bare: boolean;
  detached: boolean;
}

export interface CodeRepoInspection {
  repo_root: string;
  head_commit: string;
  branch: string;
  dirty: boolean;
  branches: string[];
  worktrees: CodeWorktreeEntry[];
}

export interface CodeChangedFile {
  path: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  insertions: number;
  deletions: number;
}

export interface CodeGitStatus {
  worktree_path: string;
  head_commit: string;
  branch: string;
  base_commit: string;
  dirty: boolean;
  files: CodeChangedFile[];
}

export interface CodeGitDiff {
  worktree_path: string;
  base_ref: string;
  diff_text: string;
  truncated: boolean;
  total_bytes: number;
  files: CodeChangedFile[];
}

export interface CodeCommitSummary {
  sha: string;
  subject: string;
}

/**
 * `squashed` (the default), `fast_forward` and `merged` moved the base branch; the others
 * left it untouched. After `squashed` the thread branch sits on the landed commit.
 */
export type CodeLandOutcome =
  | 'squashed'
  | 'fast_forward'
  | 'merged'
  | 'up_to_date'
  | 'conflicts'
  | 'not_fast_forward';

/** POST /v1/code/sessions/{sid}/git/land body. `base_branch` defaults to the thread's. */
export interface CodeLandRequest {
  strategy?: 'squash' | 'auto' | 'ff_only';
  message?: string;
  base_branch?: string;
}

export interface CodeLandResult {
  worktree_path: string;
  branch: string;
  base_branch: string;
  outcome: CodeLandOutcome;
  landed: boolean;
  base_before: string;
  base_after: string;
  /** The thread's commits that were (or would be) landed, newest first. */
  commits: CodeCommitSummary[];
  /** Paths that conflict when `outcome` is `conflicts`. */
  conflicts: string[];
  messages: string[];
  /** The checkout of the base branch whose files moved with it, or empty. */
  updated_checkout: string;
}

export interface CodeCommitResult {
  worktree_path: string;
  commit_sha: string;
  branch: string;
  message: string;
  files_changed: string[];
}

export interface CodePushResult {
  worktree_path: string;
  remote: string;
  branch: string;
  output: string;
}

export interface CodePullRequestResult {
  worktree_path: string;
  url: string;
  title: string;
  base: string;
  draft: boolean;
}

/** `details.cause` of a 409 `gh_unavailable` from POST .../git/pr. */
export type CodeGhUnavailableCause = 'not_installed' | 'remote_not_hosted' | 'not_authenticated';

/** DELETE /v1/code/sessions/{sid} query. Removing defaults to true; `discard` to false. */
export interface CodeDeleteOptions {
  remove_worktree?: boolean;
  delete_branch?: boolean;
  /** Delete even when the thread has work that exists nowhere else. */
  discard?: boolean;
}

export interface CodeDeleteResult {
  session_id: string;
  deleted: true;
  worktree_removed: boolean;
  branch_deleted: boolean;
  /** Why the worktree stayed: the thread did not create it, or the request kept it. */
  kept_reason: '' | 'not_owned' | 'kept_by_request' | 'repo_missing' | 'no_worktree';
}

/** `details` of a 409 `unlanded_work` refusal to delete; retry with `discard` to lose it. */
export interface CodeUnlandedWork {
  uncommitted: string[];
  commits: CodeCommitSummary[];
  branch: string;
}

/**
 * The session terminal: one fenced shell per session, in a Code thread's worktree or a
 * conversation's workspace folder. WebSocket /v1/sessions/{sid}/terminal/stream?cols=&rows= with subprotocol
 * `clio.terminal.v1` (plus `clio-bearer.<base64url token>` when the server needs one).
 * GET .../terminal returns CodeTerminalInfo; DELETE .../terminal stops the shell.
 * Binary frames carry output (the scrollback first, then live); text frames carry
 * CodeTerminalServerMessage JSON. Connecting after the shell exited starts a new one.
 * Close codes: 4401 authentication, 4403 origin, 4404 no such session,
 * 4409 session has no folder, 4500 the shell could not start (an `error` precedes it).
 */
export type CodeTerminalProtocol = 'clio.terminal.v1';

export interface CodeTerminalInfo {
  session_id: string;
  cwd: string;
  shell: string;
  pid: number;
  cols: number;
  rows: number;
  running: boolean;
  exit_code: number | null;
  /** Whether the OS write fence confines the shell to the thread's worktree. */
  confined: boolean;
  sandbox_mechanism: string;
  sandbox_reason: string;
  /** Unix seconds. */
  started_at: number;
}

export type CodeTerminalErrorReason =
  | 'terminal_unsupported'
  | 'terminal_cwd_missing'
  | 'terminal_fence_failed'
  | 'terminal_spawn_failed'
  | 'terminal_exited'
  | 'terminal_input_blocked'
  | 'terminal_bad_message'
  | 'viewer_too_slow';

export type CodeTerminalServerMessage =
  | ({ type: 'ready' } & CodeTerminalInfo)
  | { type: 'exit'; exit_code: number | null }
  | { type: 'error'; reason: CodeTerminalErrorReason; message?: string };

export type CodeTerminalClientMessage =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number };

export interface CodePendingPermission {
  id: string;
  session_id: string;
  summary: string;
  tool_name: string;
  status: string;
  locations: string[];
  total_locations: number;
}

export type CodeStreamItem =
  | { id: string; kind: 'user'; text: string; createdAt: string }
  | { id: string; kind: 'assistant'; text: string; createdAt: string }
  | { id: string; kind: 'thought'; text: string; createdAt: string }
  | {
      id: string;
      kind: 'tool';
      toolCallId: string;
      title: string;
      toolKind: string;
      status: string;
    }
  | { id: string; kind: 'steer'; text: string; delivery: string; createdAt: string }
  | { id: string; kind: 'error'; message: string; createdAt: string }
  | { id: string; kind: 'status'; label: string; createdAt: string };
