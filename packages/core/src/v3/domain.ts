import type { ContextSnapshot } from './context-domain.js';
export type { ContextSnapshot, ContextPromptSection } from './context-domain.js';
import type { A2UIActionLifecycle } from './a2ui/lifecycle.js';
import type { InfrastructureDependency } from './infrastructure-domain.js';
import type { MessageBlock } from './message-domain.js';
import type { ProviderState } from './provider-domain.js';
import type { A2UI_VERSION } from './protocol-versions.js';
import type { ToolPresentation } from './tool-presentation-domain.js';
import type { ToolWriting } from './tool-writing.js';
import type { CapabilityNegotiation } from './capability-domain.js';
import type { PendingCompaction } from './compaction-domain.js';
import type { VariantRun } from './variant-domain.js';
import type { UsageSnapshot } from './usage-domain.js';
import type { McpServerPreparation, McpServerStderrLog } from './mcp-preparation-domain.js';
import type { CredentialLocationInfo } from './secret-storage-domain.js';
import type { RunState } from './run-domain.js';
import type { CallingPage } from './plugin-view-contract.js';
export type { RunState } from './run-domain.js';

export type { ToolPresentation, ToolPresentationBlock } from './tool-presentation-domain.js';

export type WireValue<Value extends string> = Value | 'unknown';
export type ConnectionKind = 'local' | 'remote' | 'ssh';
export type ConnectionHealth = 'connecting' | 'healthy' | 'degraded' | 'offline';
export type StreamState = 'connecting' | 'live' | 'reconnecting' | 'gapped' | 'offline';

export interface TransportGap {
  cursor: string;
  event_name: string;
  entity_id?: string;
  code: 'frame_decode_failed' | 'event_name_mismatch' | 'entity_not_resident';
  reason: string;
  received_at: string;
}
export type ToolState = WireValue<
  'pending' | 'running' | 'succeeded' | 'failed' | 'denied' | 'cancelled'
>;
export type A2UIState =
  | 'creating'
  | 'ready'
  | 'updating'
  | 'pending_action'
  | 'failed'
  | 'cancelled'
  | 'disconnected'
  | 'deleted'
  | 'unknown';

export interface Degradation {
  code: string;
  reason: string;
  capability?: string;
  recoverable: boolean;
}

export interface Provenance {
  source: WireValue<'server' | 'provider' | 'connection' | 'unavailable'>;
  observed_at: string;
  stale: boolean;
  reason?: string;
}

export interface Connection {
  id: string;
  name: string;
  endpoint: string;
  kind: ConnectionKind;
  health: ConnectionHealth;
  degradations: Degradation[];
}

export interface Workspace {
  id: string;
  name: string;
  display_name: string;
  path: string;
  connection_id: string;
  pinned: boolean;
  source_folders?: WorkspaceSourceFolder[];
}

export interface WorkspaceSourceFolder {
  path: string;
  name: string;
  primary: boolean;
}

export interface Session {
  id: string;
  workspace_id: string;
  title: string;
  state: RunState;
  created_at: string;
  updated_at: string;
  last_interaction_at?: string;
  message_count?: number;
  /** Cumulative rollup, absent until the session has exchanged a message. */
  tokens_input?: number;
  tokens_output?: number;
  /** Null when no turn ever reported a real cost -- distinct from a
   * provider-confirmed free ($0) turn, and distinct from the field being
   * absent entirely (no turn has run at all). */
  cost_usd?: number | null;
  provider_id?: string;
  model_id?: string;
  effort?: string;
  branch?: string;
  parent_session_id?: string;
  /** Conversation ownership is distinct from provenance parentage. */
  session_kind?: WireValue<'conversation' | 'branch' | 'agent' | 'lookup' | 'page'>;
  agent_id?: string;
  metadata?: Record<string, unknown>;
  mode: WireValue<'plan' | 'edit' | 'architect'>;
  conversation_mode?: WireValue<'science' | 'coding'>;
  edit_mode: WireValue<'diff' | 'whole' | 'patch'>;
  routing_mode: WireValue<'auto' | 'chat' | 'experts' | 'reasoning_only'>;
  approval_mode: WireValue<'ask' | 'auto-edits' | 'bypass' | 'ai-review' | 'spotter-ai'>;
  pinned: boolean;
  archived: boolean;
}

export interface SessionDefaults {
  provider_id: string;
  model_id: string;
  /** Starting thinking level; absent means the selected model's own default. */
  effort?: WireValue<'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'>;
  mode: WireValue<'plan' | 'edit' | 'architect'>;
  conversation_mode?: WireValue<'science' | 'coding'>;
  edit_mode: WireValue<'diff' | 'whole' | 'patch'>;
  routing_mode: WireValue<'auto' | 'chat' | 'experts' | 'reasoning_only'>;
  approval_mode: WireValue<'ask' | 'auto-edits' | 'bypass' | 'ai-review' | 'spotter-ai'>;
  /** The agent new sessions run (`<marketplace>/<id>`); empty means the service default. */
  agent_ref: string;
  /** The agent a new session runs when it names none: `agent_ref` or the service default. */
  default_agent_ref?: string;
}

/** A server-owned instruction that will be submitted to one session at a future time. */
export interface ScheduledTurn {
  id: string;
  session_id: string;
  question: string;
  enabled: boolean;
  created_at: string;
  cron: string;
  timezone: string;
  recurring: boolean;
  run_at: string;
  next_fire_at: string;
  last_fired_at: string;
  fire_count: number;
  max_fires: number;
  until: string;
  overlap_policy: WireValue<'queue' | 'skip'>;
  retry_count: number;
  last_error: string;
  disabled_reason: string;
  session_title?: string;
  workspace_id?: string;
  session_archived?: boolean;
}

export interface ScheduledTurns {
  schedules: ScheduledTurn[];
  timezone: string;
}

export type ScheduleRunOutcome = WireValue<
  'completed' | 'failed' | 'stopped' | 'running' | 'queued'
>;

export interface ScheduleRun {
  id: string;
  schedule_id: string;
  session_id: string;
  turn_id: string;
  message_id: string;
  reply_message_id: string;
  fired_at: string;
  completed_at: string;
  outcome: ScheduleRunOutcome;
  manual: boolean;
  summary: string;
  error: string;
  error_info?: Record<string, unknown>;
}

export interface ScheduleRuns {
  schedule_id: string;
  session_id: string;
  runs: ScheduleRun[];
}

export interface RunScheduleNowResult {
  schedule: ScheduledTurn;
  input_id: string;
  session_id: string;
}

export interface CreateScheduledTurnInput {
  question: string;
  cron?: string;
  run_at?: string;
  delay_s?: number;
  recurring?: boolean;
  timezone?: string;
  max_fires?: number;
  until?: string;
  overlap_policy?: 'queue' | 'skip';
}

export interface Run {
  id: string;
  session_id: string;
  state: RunState;
  started_at?: string;
  completed_at?: string;
  elapsed_ms?: number;
  summary?: string;
}

/** An authoritative attempt to regenerate a response from an earlier assistant turn. */
export interface TurnAttempt {
  id: string;
  session_id: string;
  source_message_id: string;
  status: WireValue<'recorded' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'>;
  created_at: string;
  updated_at: string;
  notes?: string;
  model?: { provider_id?: string; model_id?: string };
  warning?: string;
  metadata?: Record<string, unknown>;
}

/** A reconnectable execution handle projected by the authoritative runs registry. */
export interface OperationalRun {
  progress?: Record<string, unknown>;
  task_kind?: string;
  description?: string;
  cancel_requested?: boolean;
  supported_actions?: string[];
  handle_id: string;
  task_id: string;
  run_label: string;
  live_state: RunState;
  status: string;
  protocol_status?: string;
  status_reason?: string;
  host: string;
  placement: string;
  parent_session_id: string;
  child_session_id?: string;
  created_at: string;
  updated_at: string;
  detached: boolean;
  source: WireValue<'agent_task' | 'mcp_task' | 'relay_job'>;
  ticker: {
    state: RunState;
    updated_at: string;
    path?: string;
  };
}

export interface ToolApprovalWait {
  permission_id: string;
  opened_at: string;
  answered_at: string;
  wait_ms: number;
  grant: string;
  kind?: string;
  host?: string;
}

export interface ToolStartupSpan {
  component: string;
  label?: string;
  started_at?: string;
  completed_at?: string;
  duration_ms: number;
}

export interface ToolInvocation {
  id: string;
  session_id: string;
  run_id?: string;
  name: string;
  title?: string;
  state: ToolState;
  input?: unknown;
  output?: unknown;
  presentation?: ToolPresentation;
  /** Incremental, already-correlated terminal output for a running tool. */
  output_stream?: string;
  /** Latest server-authored progress message for non-terminal tools. */
  progress_message?: string;
  progress?: number;
  progress_total?: number;
  started_at?: string;
  completed_at?: string;
  duration_ms?: number;
  /** Execution time excluding human approval waits. */
  run_duration_ms?: number;
  /** Time spent waiting for human approval (including nested asks). */
  wait_duration_ms?: number;
  /** Individual human approval waits attributed to this call. */
  approval_waits?: ToolApprovalWait[];
  /** Cold-start time included in run_duration_ms (net of approval-wait overlap). */
  startup_duration_ms?: number;
  /** Individual cold-start phases (e.g. Python kernel, Browser) attributed to this call. */
  startups?: ToolStartupSpan[];
  error?: string;
  /** The call this one was made from (a run_code script's tool calls). */
  parent_call_id?: string;
  /** The plugin's page a person made it on, when the agent did not. */
  page?: CallingPage;
  /** The original submission RPC remains inspectable when execution is asynchronous. */
  submission?: {
    state: ToolState;
    output?: unknown;
    error?: string;
    completed_at?: string;
    duration_ms?: number | null;
  };
  execution_task?: {
    handle: string;
    status: string;
    activity: string;
    updated_at: string;
    accepted_at: string;
    terminal_at: string | null;
    cancellation_requested_at: string | null;
    result_sha256: string | null;
  };
  execution_problem?: string;
  /** Set while the model still writes the arguments of the call: it has not started. */
  writing?: ToolWriting;
  /** Reference set when `/messages` omitted a large tool body; read whole from `/tools?ids=...`. */
  body?: { message_id: string; revision?: string };
}

export interface ApprovalRequest {
  id: string;
  session_id: string;
  run_id?: string;
  tool_name: string;
  input?: unknown;
  summary: string;
  reason?: string;
  risk?: WireValue<'low' | 'medium' | 'high'>;
  status: WireValue<'pending' | 'approved' | 'denied' | 'cancelled'>;
  action?: WireValue<'allow' | 'deny' | 'allow_session' | 'allow_workspace' | 'allow_script'>;
  created_at: string;
  resolved_at?: string;
}

export interface UserQuestion {
  task_handle?: string;
  response_mode?: 'blocking' | 'async';
  id: string;
  session_id: string;
  prompt: string;
  status: WireValue<'pending' | 'answered' | 'cancelled' | 'expired'>;
  kind: WireValue<'freeform' | 'choice' | 'confirmation' | 'multi_choice'>;
  options?: Array<{ label: string; value: string; description?: string; recommended?: boolean }>;
  allow_freeform?: boolean;
  answer?: string;
  selected_options?: string[];
  created_at: string;
  updated_at: string;
  expires_at?: string;
  source?: string;
  metadata?: Record<string, unknown>;
}

export interface Task {
  id: string;
  session_id: string;
  title: string;
  state: RunState;
  detail?: string;
}

/** The model a child session runs on and why (the server's `model_choice`). */
export interface ModelChoice {
  asked: string;
  ran: { provider_id?: string; model_id?: string };
  source: string;
  reasons: string[];
  effort: string;
}

export interface SubagentRun {
  id: string;
  session_id: string;
  parent_run_id?: string;
  child_session_id?: string;
  agent_id?: string;
  title: string;
  state: RunState;
  summary?: string;
  task?: string;
  result?: string;
  duration_ms?: number;
  model_choice?: ModelChoice;
  /** Authoritative flow presence from task/process metadata when known. */
  has_flow?: boolean;
  origin?: {
    kind: 'skill';
    name: string;
    mode?: WireValue<'sync' | 'async'>;
  };
}

export type {
  Artifact,
  ArtifactVersion,
  ArtifactRecord,
  SessionArtifactListing,
  SessionArtifactsScope,
  ArtifactDetail,
  ArtifactLineageNode,
  ArtifactLineageEdge,
  ArtifactLineage,
  WorkspaceFileEntry,
  WorkspaceFileListing,
} from './artifact-domain.js';
import type { Artifact } from './artifact-domain.js';
/**
 * One file the agent changed (``fs_write_file`` / ``fs_edit_file``), as the
 * session's change ledger records it. ``status`` is ``applied`` until the
 * person's Undo (``POST /v1/sessions/{sid}/diffs/revert``) makes it ``reverted``.
 * ``undo_unavailable_reason`` names why Undo cannot restore it when
 * ``undo_available`` is false.
 */
export interface SessionDiff {
  id: string;
  path: string;
  status: 'applied' | 'reverted';
  created: boolean;
  unified_diff?: string;
  lines_added?: number;
  lines_removed?: number;
  undo_available: boolean;
  undo_unavailable_reason?: string;
  message_id?: string;
  part_id?: string;
  call_id?: string;
  tool_name?: string;
  recorded_at?: string;
  reverted_at?: string;
}

export interface ContextFile {
  path: string;
  display_path: string;
  workspace_id?: string;
  source?: string;
  mode: 'edit' | 'read' | 'pin';
  size?: number;
  last_modified?: string;
  language?: string;
  added_at?: string;
}

export interface ContextFrameItem {
  kind: string;
  source_id?: string;
  role?: string;
  path?: string;
  display_path?: string;
  included: boolean;
  reason?: string;
  tokens_estimated: number;
  metadata: Record<string, unknown>;
}

export interface ContextFrame {
  id: string;
  session_id: string;
  turn_id?: string;
  user_message_id?: string;
  assistant_message_id?: string;
  created_at: string;
  updated_at: string;
  status: 'assembled' | 'context_error' | 'completed' | 'error' | 'cancelled';
  model: Record<string, string>;
  agent: Record<string, unknown>;
  prompt: Record<string, unknown>;
  items: ContextFrameItem[];
  tokens_estimated: number;
  metadata: Record<string, unknown>;
}

export interface AsyncProcess {
  handle?: string;
  turn?: number | null;
  task_kind?:
    | 'Subagent'
    | 'Session'
    | 'MCP'
    | 'Download'
    | 'Indexing'
    | 'Shell'
    | 'Question'
    | 'Code';
  question_id?: string;
  activity?: string;
  recording?: 'confirmed' | 'unconfirmed';
  result_reference?: Record<string, unknown> | string;
  description?: string;
  description_missing?: boolean;
  effective_status?: string;
  raw_status?: string;
  cancel_requested?: boolean;
  supported_actions?: string[];
  connection_freshness?: string;
  progress?: Record<string, unknown>;
  owner?: { session_id: string; agent?: string };
  kind: 'agent' | 'mcp-task' | 'mcp' | 'question';
  id: string;
  title: string;
  live_state: RunState;
  status: string;
  root_session_id?: string;
  owner_session_id?: string;
  parent_session_id?: string;
  child_session_id?: string;
  parent_turn_id?: string;
  /** Server-confirmed membership in the session's current active transcript branch. */
  in_active_transcript?: boolean;
  task_path?: string[];
  handle_id?: string;
  host?: string;
  placement?: string;
  depth?: number;
  run_index?: number;
  created_at?: string;
  updated_at?: string;
  error_reason?: string;
  /** Set when the task's child conversation runs a flow (a workflow, council, arena...). */
  flow?: {
    id: string;
    status?: string;
    outcome?: { reason?: string; message?: string } | null;
    previous_handle?: string;
    detail?: string;
  };
  /** The model the child conversation runs on and why. */
  model_choice?: ModelChoice;
  result?: {
    answer?: string;
    answer_excerpt?: string;
    message_ref?: string;
    workflow_state?: Record<string, unknown>;
  };
  metadata: Record<string, unknown>;
}

export interface RelayStatus {
  configured: boolean;
  host?: string;
  mcp_url?: string;
  http_url?: string;
  credential_configured?: boolean;
  configuration_scope?: WireValue<'none' | 'server' | 'agent_run'>;
  can_manage?: boolean;
  reachable?: boolean;
  checked_at?: string;
  reason?: string;
  detail?: string;
  credential_location?: CredentialLocationInfo;
  details: Record<string, unknown>;
}

export interface RelayConnectionInput {
  mcp_url: string;
  http_url: string;
  access_token?: string;
}

export interface ToolCatalogItem {
  id: string;
  name: string;
  title?: string;
  description?: string;
  server_id?: string;
  source?: string;
  status?: string;
  enabled?: boolean;
  owner?: string;
  tags: string[];
  visible_to: string[];
  input_schema: Record<string, unknown>;
  output_schema: Record<string, unknown>;
  /**
   * The server's own functional grouping for this tool (#1350) — one of the
   * fixed `ToolDomain` tokens (see `web/src/lib/tool-domain-labels.ts`), or
   * absent for a dynamic gateway row the server declared no domain for. A
   * present value always wins over any client-side name-regex fallback.
   */
  domain?: string;
}

export interface McpServerDefinition {
  id: string;
  name: string;
  status: string;
  reason?: string;
  preparation?: McpServerPreparation;
  transport?: string;
  tools_count: number;
  tools: string[];
  error?: string;
  source?: string;
  enabled?: boolean;
  /** The plugin that declares this server, for servers the session's agent brings. */
  plugin?: string;
  agent_ref?: string;
  session_id?: string;
  spec: Record<string, unknown>;
  stderr_log?: McpServerStderrLog;
  credential_location?: CredentialLocationInfo;
}

export interface McpUserConfiguration {
  name: string;
  configured: boolean;
  scope: 'user';
  status: 'ready' | 'degraded' | 'auth_required' | 'local_fallback';
  transport?: string;
  tools_count: number;
  tools: string[];
  tool_details?: Array<Record<string, unknown>>;
  spec?: Record<string, unknown>;
  error?: string;
  retryable: boolean;
  removed?: boolean;
  stderr_log?: McpServerStderrLog;
}

export interface PermissionPolicy {
  scope: string;
  scope_id?: string;
  action: string;
  priority?: number;
  kind?:
    | 'tool'
    | 'domain'
    | 'fs_root'
    /** A read rule: ``path_pattern`` is a path, a glob, ``*``, ``:stored_secrets`` or ``:clio_folders``. Block wins. */
    | 'fs_read'
    | 'plan_acl'
    | 'hook'
    | 'browser_host'
    | 'browser_certificate';
  tool_name_pattern?: string;
  path_pattern?: string;
  host_pattern?: string;
  /** A ``browser_certificate`` row's SHA-256 SPKI fingerprint: the key the person trusted. */
  fingerprint?: string;
  modes?: string[];
  on?: string[];
  metadata: Record<string, unknown>;
}

export interface HookInspection {
  backend: string;
  enabled: boolean;
  hooks: Array<Record<string, unknown>>;
  recent_invocations: Array<Record<string, unknown>>;
}

export interface RuntimeMetrics {
  uptime_s: number;
  sessions: { total: number; active: number; by_status: Record<string, number> };
  messages: { total: number; by_role: Record<string, number> };
  tokens: {
    input_total: number;
    output_total: number;
    cache_read_total: number;
    cache_write_total: number;
  };
  cost: { total_usd: number; by_provider: Record<string, number> };
  latencies: Record<string, { count: number; p50_ms: number; p95_ms: number; max_ms: number }>;
}

export interface MessageUsage {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface Message {
  id: string;
  session_id: string;
  turn_id?: string;
  run_id?: string;
  role: WireValue<'user' | 'assistant' | 'system'>;
  created_at: string;
  completed_at?: string;
  blocks: MessageBlock[];
  /** The accepted route recorded for this message; absent on older records. */
  model?: { provider_id: string; model_id: string };
  metadata?: Record<string, unknown>;
  usage?: MessageUsage;
  cost_usd?: number;
  stop_reason?: string;
  error_info?: Record<string, unknown>;
  /**
   * Latest whole-answer snapshot from a diffusion model (`message.canvas`).
   * Live only: each frame replaces the last, and the first block, delta or
   * completion for this message clears it. Never persisted.
   */
  canvas?: MessageCanvas;
}

export interface MessageCanvas {
  text: string;
  step: number;
  /**
   * `snapshot`: one diffusion step's whole answer. `append`: the route answered
   * with appended deltas, so `text` is the answer accumulated so far.
   */
  shape: 'snapshot' | 'append';
}

export interface A2UISurface {
  id: string;
  session_id: string;
  run_id?: string;
  message_id?: string;
  part_id?: string;
  catalog_id: string;
  protocol_version: typeof A2UI_VERSION;
  revision: number;
  state: A2UIState;
  messages: unknown[];
  // See `a2uiSurfaceSchema` in `schemas.ts` for the contract.
  message_revisions?: number[];
  error?: string;
  /** The MCP server that produced the surface (HS1); absent for CLIO's own. */
  owner?: A2UISurfaceOwner;
}

/** A plugin's MCP server that owns a surface; its actions go to that server (HS2). */
export interface A2UISurfaceOwner {
  kind: WireValue<'server'>;
  plugin: string;
  /** The plugin's display name, when it declares one; else its id is read as words. */
  plugin_title?: string;
  server: string;
  namespace: string;
}

export interface PermissionLedgerItem {
  id: string;
  session_id: string;
  tool_name: string;
  input?: unknown;
  summary: string;
  risk?: WireValue<'low' | 'medium' | 'high'>;
  reason?: string;
  created_at: string;
  status: string;
  action?: WireValue<'allow' | 'deny' | 'allow_session' | 'allow_workspace' | 'allow_script'>;
  resolved_at?: string;
}

export type A2UISurfaceScope = 'durable' | 'active';

export interface A2UISurfaceListSnapshot {
  surfaces: A2UISurface[];
  /** Present when the server explicitly honored `scope` (`"active"` or `"durable"`). */
  scope?: A2UISurfaceScope;
}

export interface TranscriptSnapshot {
  cursor?: string;
  /** Set on a bounded page when older messages remain: request `before` this id. */
  next_cursor?: string | null;
  /** Present when the server explicitly honored `scope` (`"active"` or `"durable"`). */
  scope?: A2UISurfaceScope;
  messages: Message[];
  tools: ToolInvocation[];
  tasks: Task[];
  subagents: SubagentRun[];
  artifacts: Artifact[];
  surfaces: A2UISurface[];
}

/** One page of the conversation list, newest interaction first. */
export interface SessionPage {
  sessions: Session[];
  /** Pass back as `cursor` for the next page; absent on the last page. */
  next_cursor?: string | null;
  /** How many sessions match the filters in all pages. */
  total?: number | null;
}

/** The newest messages of a conversation, or the ones before `before`. */
export interface TranscriptPageOptions {
  limit?: number;
  before?: string;
  scope?: A2UISurfaceScope;
}

/** An inclusive byte range of a file, or its last `suffix` bytes. */
export type WorkspaceFileRange = { start: number; end: number } | { suffix: number };

export interface EntityState {
  connection?: Connection;
  capabilities?: CapabilityNegotiation;
  stream: StreamState;
  /** How many `stream.gap` frames this stream reported; each one asks for a reconcile. */
  streamGaps?: number;
  cursor?: string;
  workspaces: Record<string, Workspace>;
  sessions: Record<string, Session>;
  runs: Record<string, Run>;
  messages: Record<string, Message>;
  tools: Record<string, ToolInvocation>;
  approvals: Record<string, ApprovalRequest>;
  questions: Record<string, UserQuestion>;
  tasks: Record<string, Task>;
  subagents: Record<string, SubagentRun>;
  artifacts: Record<string, Artifact>;
  providers: Record<string, ProviderState>;
  usage: Record<string, UsageSnapshot>;
  context: Record<string, ContextSnapshot>;
  surfaces: Record<string, A2UISurface>;
  a2ui_action_lifecycles: Record<string, A2UIActionLifecycle>;
  infrastructure: Record<string, InfrastructureDependency>;
  /** Live compactions keyed by `compaction_id` (stream-only; see PendingCompaction). */
  compactions: Record<string, PendingCompaction>;
  /** BestOfN / Refine runs keyed by `variants_id`: the tries' tabs and the selection. */
  variant_runs: Record<string, VariantRun>;
  active_turns: Record<string, string>;
  responded_turns: Record<string, string>;
  revisions: Record<string, number>;
  /** Highest REST transcript cursor confirming `${sessionId}\0${messageId}` is alive. */
  message_snapshot_cursors?: Record<string, number>;
  /** Highest stream deletion cursor confirming `${sessionId}\0${messageId}` was deleted. */
  deleted_message_cursors?: Record<string, number>;
  /** Highest stream clear cursor confirming pre-clear messages of `sessionId` were cleared. */
  cleared_session_cursors?: Record<string, number>;
  /** Highest stream rollback cursor (`session.rewind`/`session.undo`/`message.deleted`) for `sessionId`. */
  rollback_session_cursors?: Record<string, number>;
  /** Stream timeline cursor at which each stream-delivered `artifact.upserted` was applied. */
  artifact_cursors?: Record<string, number>;
  /** Highest authoritative reconcile cursor per session; older queued frames are ignored. */
  reconciled_session_cursors?: Record<string, number>;
  /** Highest consumed or reconciled stream cursor per session so switching sessions never leaks Last-Event-ID. */
  session_cursors?: Record<string, string>;
  processed_cursors: string[];
  /** Frames the reducer could not apply, each carrying its typed reason. */
  gaps: TransportGap[];
}
export type { ActionCardAction, MessageBlock, MessageBlockContext } from './message-domain.js';
export type { CompactionError, CompactionTrigger, PendingCompaction } from './compaction-domain.js';
export type { A2uiAgentCapabilities, CapabilityNegotiation } from './capability-domain.js';
export type {
  CommandDefinition,
  CommandKind,
  CommandResult,
  SummonTargets,
  PromptDefinition,
  PromptProfileDefinition,
  ResolvedPromptDefinition,
} from './prompt-domain.js';
export type {
  LanguageModelConfiguration,
  LanguageModelPreset,
  ProviderDefinition,
  ProviderHandshake,
  ProviderModel,
  ProviderModelCatalog,
  ProviderModelRefreshResult,
  ProviderState,
} from './provider-domain.js';
