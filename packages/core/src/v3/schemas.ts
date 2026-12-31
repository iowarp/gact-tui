import { z } from 'zod';
import { A2UI_VERSION, PROTOCOL_VERSION } from './protocol-versions.js';
import { callingPageSchema } from './plugin-view-contract.js';
import { forwardCompatibleEnum } from './schema-utils.js';
import { toolPresentationSchema } from './presentation-schemas.js';
import { toolExecutionTaskSchema, toolSubmissionSchema } from './tool-execution.js';
import { CommandResultType } from './prompt-domain.js';
import { optionalCredentialLocationSchema } from './secret-storage-domain.js';

export * from './message-schemas.js';
export * from './presentation-schemas.js';
export * from './capability-schemas.js';
export * from './provider-schemas.js';

export const permissionLedgerItemSchema = z
  .object({
    id: z.string(),
    session_id: z.string(),
    tool_call: z.object({
      tool_name: z.string(),
      input: z.unknown().optional(),
    }),
    summary: z.string().default('Protected action'),
    risk: forwardCompatibleEnum(['low', 'medium', 'high']).optional(),
    reason: z.string().optional(),
    created_at: z.string(),
    status: z.string(),
    action: forwardCompatibleEnum([
      'allow',
      'deny',
      'allow_session',
      'allow_workspace',
      'allow_script',
    ]).optional(),
    resolved_at: z.string().optional(),
  })
  .transform((value) => ({
    id: value.id,
    session_id: value.session_id,
    tool_name: value.tool_call.tool_name,
    input: value.tool_call.input,
    summary: value.summary,
    risk: value.risk,
    reason: value.reason,
    created_at: value.created_at,
    status: value.status,
    action: value.action,
    resolved_at: value.resolved_at,
  }));

export const userQuestionSchema = z.object({
  task_handle: z.string().optional(),
  response_mode: z.enum(['blocking', 'async']).optional(),
  id: z.string(),
  session_id: z.string(),
  prompt: z.string(),
  status: forwardCompatibleEnum(['pending', 'answered', 'cancelled', 'expired']),
  kind: forwardCompatibleEnum(['freeform', 'choice', 'confirmation', 'multi_choice']).default(
    'freeform',
  ),
  options: z
    .array(
      z.object({
        label: z.string(),
        value: z.string().default(''),
        description: z.string().optional(),
        recommended: z.boolean().optional(),
      }),
    )
    .default([]),
  allow_freeform: z.boolean().default(false),
  answer: z.string().optional(),
  selected_options: z.array(z.string()).default([]),
  created_at: z.string(),
  updated_at: z.string(),
  expires_at: z.string().optional(),
  source: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export * from './pending-interaction-schemas.js';

export const approvalRequestSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  run_id: z.string().optional(),
  tool_name: z.string(),
  input: z.unknown().optional(),
  summary: z.string(),
  reason: z.string().optional(),
  risk: forwardCompatibleEnum(['low', 'medium', 'high']).optional(),
  status: forwardCompatibleEnum(['pending', 'approved', 'denied', 'cancelled']),
  action: forwardCompatibleEnum([
    'allow',
    'deny',
    'allow_session',
    'allow_workspace',
    'allow_script',
  ]).optional(),
  created_at: z.string(),
  resolved_at: z.string().optional(),
});

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string().optional(),
  display_name: z.string(),
  path: z.string(),
  connection_id: z.string(),
  pinned: z.boolean().default(false),
  source_folders: z
    .array(
      z.object({
        path: z.string(),
        name: z.string(),
        primary: z.boolean(),
      }),
    )
    .default([]),
});

export const runStateSchema = forwardCompatibleEnum([
  'queued',
  'running',
  'stopping',
  'stopped',
  'cancellation_requested',
  'task_state_uncertain',
  'pause_requested',
  'paused',
  'yielded',
  'recovery_required',
  'recovering',
  'waiting_permission',
  'waiting_user',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

/** Maps SEP-2663 operational states onto run states; anything unrecognized stays typed `unknown`. */
export const operationalRunStateSchema = z
  .string()
  .transform((value): z.infer<typeof runStateSchema> => {
    if (
      value === 'working' ||
      value === 'executing' ||
      value === 'active' ||
      value === 'busy' ||
      value === 'waiting'
    )
      return 'running';
    if (value === 'accepted' || value === 'submitting') return 'queued';
    if (value === 'idle') return 'yielded';
    if (value === 'cancelling') return 'cancellation_requested';
    if (value === 'input_required' || value === 'waiting_for_input') return 'waiting_user';
    return runStateSchema.parse(value);
  });

export const operationalRunSchema = z.object({
  progress: z.record(z.string(), z.unknown()).optional(),
  task_kind: z.string().optional(),
  description: z.string().optional(),
  cancel_requested: z.boolean().optional(),
  supported_actions: z.array(z.string()).optional(),
  handle_id: z.string(),
  task_id: z.string(),
  run_label: z.string(),
  live_state: operationalRunStateSchema,
  status: z.string(),
  protocol_status: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  status_reason: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  host: z.string(),
  placement: z.string(),
  parent_session_id: z.string(),
  child_session_id: z
    .string()
    .nullish()
    .transform((value) => value || undefined),
  created_at: z.string(),
  updated_at: z.string(),
  detached: z.boolean(),
  source: forwardCompatibleEnum(['agent_task', 'mcp_task', 'relay_job']),
  ticker: z.object({
    state: operationalRunStateSchema,
    updated_at: z.string(),
    path: z.string().optional(),
  }),
});

export const conversationModeSchema = forwardCompatibleEnum(['science', 'coding']);

export type ConversationMode = z.infer<typeof conversationModeSchema>;

export const sessionSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  title: z.string(),
  state: runStateSchema,
  created_at: z.string(),
  updated_at: z.string(),
  last_interaction_at: z.string().optional(),
  message_count: z.number().int().nonnegative().optional(),
  // Absent until the session has exchanged a message; once present,
  // cost_usd is null (not 0) when no turn ever reported a real cost (#775
  // no silent fallback -- distinct from a provider-confirmed free turn).
  tokens_input: z.number().int().nonnegative().optional(),
  tokens_output: z.number().int().nonnegative().optional(),
  cost_usd: z.number().nullish(),
  provider_id: z.string().optional(),
  model_id: z.string().optional(),
  effort: z.string().optional(),
  branch: z.string().optional(),
  parent_session_id: z.string().optional(),
  session_kind: forwardCompatibleEnum([
    'conversation',
    'branch',
    'agent',
    'lookup',
    'page',
  ]).optional(),
  agent_id: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  mode: forwardCompatibleEnum(['plan', 'edit', 'architect']).default('edit'),
  conversation_mode: conversationModeSchema.default('science'),
  edit_mode: forwardCompatibleEnum(['diff', 'whole', 'patch']).default('diff'),
  routing_mode: forwardCompatibleEnum(['auto', 'chat', 'experts', 'reasoning_only']).default(
    'auto',
  ),
  approval_mode: forwardCompatibleEnum([
    'ask',
    'auto-edits',
    'bypass',
    'ai-review',
    'spotter-ai',
  ]).default('ask'),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
});
export const sessionDefaultsSchema = z.object({
  provider_id: z.string().default(''),
  model_id: z.string().default(''),
  // `null` is the service's "use the selected model's own default".
  effort: forwardCompatibleEnum([
    'off',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
    'ultra',
  ])
    .nullish()
    .transform((value) => value ?? undefined),
  mode: forwardCompatibleEnum(['plan', 'edit', 'architect']).default('edit'),
  conversation_mode: conversationModeSchema.default('science'),
  edit_mode: forwardCompatibleEnum(['diff', 'whole', 'patch']).default('diff'),
  routing_mode: forwardCompatibleEnum(['auto', 'chat', 'experts', 'reasoning_only']).default(
    'auto',
  ),
  approval_mode: forwardCompatibleEnum([
    'ask',
    'auto-edits',
    'bypass',
    'ai-review',
    'spotter-ai',
  ]).default('ask'),
  agent_ref: z.string().default(''),
  /** The agent a new session runs when it names none (`agent_ref` or the service default). */
  default_agent_ref: z.string().default(''),
});

export const scheduledTurnSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  question: z.string(),
  enabled: z.boolean().default(true),
  created_at: z.string().default(''),
  cron: z.string().default(''),
  timezone: z.string().default('UTC'),
  recurring: z.boolean().default(true),
  run_at: z.string().default(''),
  next_fire_at: z.string().default(''),
  last_fired_at: z.string().default(''),
  fire_count: z.number().int().nonnegative().default(0),
  max_fires: z.number().int().nonnegative().default(0),
  until: z.string().default(''),
  overlap_policy: forwardCompatibleEnum(['queue', 'skip']).default('queue'),
  retry_count: z.number().int().nonnegative().default(0),
  last_error: z.string().default(''),
  disabled_reason: z.string().default(''),
  session_title: z.string().optional(),
  workspace_id: z.string().optional(),
  session_archived: z.boolean().optional(),
});

export const scheduledTurnsSchema = z.object({
  schedules: z.array(scheduledTurnSchema).default([]),
  cron_timezone: z.string().default('UTC'),
});

export const scheduleRunSchema = z.object({
  id: z.string(),
  schedule_id: z.string(),
  session_id: z.string(),
  turn_id: z.string().default(''),
  message_id: z.string().default(''),
  reply_message_id: z.string().default(''),
  fired_at: z.string().default(''),
  completed_at: z.string().default(''),
  outcome: forwardCompatibleEnum(['completed', 'failed', 'stopped', 'running', 'queued']).default(
    'completed',
  ),
  manual: z.boolean().default(false),
  summary: z.string().default(''),
  error: z.string().default(''),
  error_info: z.record(z.string(), z.unknown()).optional(),
});

export const scheduleRunsSchema = z.object({
  schedule_id: z.string(),
  session_id: z.string(),
  runs: z.array(scheduleRunSchema).default([]),
});

export const runScheduleNowSchema = z.object({
  schedule: scheduledTurnSchema,
  input_id: z.string(),
  session_id: z.string(),
});

export const runSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  state: runStateSchema,
  started_at: z.string().optional(),
  completed_at: z.string().optional(),
  elapsed_ms: z.number().nonnegative().optional(),
  summary: z.string().optional(),
});

export const turnAttemptSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  source_message_id: z.string(),
  status: forwardCompatibleEnum([
    'recorded',
    'queued',
    'running',
    'completed',
    'failed',
    'cancelled',
  ]),
  created_at: z.string(),
  updated_at: z.string(),
  notes: z.string().optional(),
  model: z
    .object({
      provider_id: z.string().optional(),
      model_id: z.string().optional(),
    })
    .optional(),
  warning: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const workspaceFileEntrySchema = z.object({
  path: z.string(),
  display_path: z.string().optional(),
  type: forwardCompatibleEnum(['file', 'dir']),
  internal: z.boolean().default(false),
  media_type: z.string().optional(),
  source: forwardCompatibleEnum(['workspace', 'managed_input']).optional(),
  resource_id: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
  modified: z.string().optional(),
  // A typed reason (e.g. "sandbox_child_cache") the server never walked this
  // directory's contents — the folder itself is still listed, just empty.
  redacted: z.string().optional(),
});

export const relayStatusSchema = z.object({
  configured: z.boolean(),
  mcp_url: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  http_url: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  credential_configured: z.boolean().optional(),
  configuration_scope: forwardCompatibleEnum(['none', 'server', 'agent_run']).optional(),
  can_manage: z.boolean().optional(),
  host: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  reachable: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  checked_at: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  reason: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  detail: z.string().optional(),
  credential_location: optionalCredentialLocationSchema,
  details: z.record(z.string(), z.unknown()).default({}),
});

export const toolCatalogItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  server_id: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  source: z.string().optional(),
  status: z.string().optional(),
  enabled: z.boolean().optional(),
  owner: z.string().optional(),
  tags: z.array(z.string()).default([]),
  visible_to: z.array(z.string()).default([]),
  input_schema: z.record(z.string(), z.unknown()).default({}),
  output_schema: z.record(z.string(), z.unknown()).default({}),
  // #1350: the server's own functional grouping for the desktop Tools view
  // (one of the fixed `ToolDomain` tokens, or absent for a dynamic gateway
  // row). Nullish rather than defaulted — an absent domain is a real "this
  // tool declared none" answer the client's own name-regex fallback must be
  // free to fill in, never a value this schema should invent.
  domain: z.string().nullish(),
});

/**
 * One MCP server's preparation, as the agent reports it while the server is made ready
 * for a conversation: building its environment (`provision`), starting it and listing
 * its tools (`launch`), or connecting it (`connect`). A failure carries a typed reason.
 */
export const mcpServerPreparationSchema = z.object({
  state: forwardCompatibleEnum(['preparing', 'ready', 'failed']),
  phase: forwardCompatibleEnum(['provision', 'launch', 'connect']),
  reason: z.string().optional(),
  detail: z.string().optional(),
  provision: z.string().optional(),
  attempt: z.number().int().positive().optional(),
  tool_count: z.number().int().nonnegative().optional(),
  elapsed_s: z.number().nonnegative().optional(),
});

/** A stdio server's run log (`McpServerStderrLog`); absent until this agent has started it. */
export const mcpServerLogRunSchema = z.object({
  run_id: z.string(),
  bytes: z.number().nonnegative().default(0),
  started_at: z.string().default(''),
  modified_at: z.string().default(''),
  current: z.boolean().default(false),
});

export const mcpServerLogRunsSchema = z.object({
  server: z.string(),
  current_run_id: z.string().default(''),
  runs: z.array(mcpServerLogRunSchema).default([]),
});

export const mcpServerStderrLogSchema = z.object({
  path: z.string(),
  tail: z.string().default(''),
  bytes: z.number().nonnegative().default(0),
  truncated: z.boolean().default(false),
  run_id: z.string().optional().catch(undefined),
  runs: z.array(mcpServerLogRunSchema).optional().catch(undefined),
});

export const mcpServerDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  reason: z.string().optional(),
  preparation: mcpServerPreparationSchema.optional(),
  transport: z.string().optional(),
  tools_count: z.number().int().nonnegative().default(0),
  tools: z
    .array(z.union([z.string(), z.object({ name: z.string() }).transform((row) => row.name)]))
    .default([]),
  error: z.string().optional(),
  source: z.string().optional(),
  enabled: z.boolean().optional(),
  plugin: z.string().optional(),
  agent_ref: z.string().optional(),
  session_id: z.string().optional(),
  spec: z.record(z.string(), z.unknown()).default({}),
  stderr_log: mcpServerStderrLogSchema.optional().catch(undefined),
  credential_location: optionalCredentialLocationSchema,
});

export const promptProfileDefinitionSchema = z.object({
  name: z.string(),
  text: z.string(),
  scope: z.string().default('unknown'),
  source_path: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  checksum: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const promptDefinitionSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  default_profile: z.string().optional(),
  profiles: z.record(z.string(), promptProfileDefinitionSchema).default({}),
  scope: z.string().default('unknown'),
  source_path: z.string().optional(),
  enabled: z.boolean().default(false),
  validation_errors: z.array(z.string()).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const resolvedPromptDefinitionSchema = z.object({
  id: z.string(),
  profile: z.string(),
  text: z.string(),
  title: z.string().default(''),
  description: z.string().optional(),
  scope: z.string().default('unknown'),
  source_path: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  checksum: z.string().optional(),
  fallback_profile: z.string().optional(),
  validation_errors: z.array(z.string()).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const commandDefinitionSchema = z
  .object({
    id: z.string(),
    kind: forwardCompatibleEnum(['builtin', 'command', 'skill', 'mcp_prompt']).default('command'),
    name: z.string().optional(),
    qualified_id: z.string().optional(),
    title: z.string(),
    description: z.string().optional(),
    source: z.string().default('unknown'),
    plugin: z.string().default(''),
    label: z.string().default(''),
    status: z.string().default('unknown'),
    enabled: z.boolean().default(false),
    disabled_reason: z.string().optional(),
    disabled_detail: z.string().optional(),
    shadowed_by: z.string().optional(),
    ambiguous: z.boolean().optional(),
    unsupported_fields: z.array(z.string()).default([]),
    aliases: z.array(z.string()).default([]),
    agent: z.string().optional(),
    argument_hint: z.string().optional(),
    arguments: z.array(z.unknown()).default([]),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .transform((row) => ({
    ...row,
    name: row.name ?? row.id,
    qualified_id: row.qualified_id ?? row.id,
  }));

export const commandResultSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal(CommandResultType.draft), text: z.string() }),
  z.object({ type: z.literal(CommandResultType.systemMessage), text: z.string() }),
  z.object({ type: z.literal(CommandResultType.turn) }),
  z.object({
    type: z.literal(CommandResultType.refused),
    reason: z.string(),
    message: z.string().default(''),
    /** The behavior that stopped it, by the name a person knows. */
    behavior: z.string().default(''),
  }),
  z.object({ type: z.literal(CommandResultType.done) }),
]);

export const summonTargetsSchema = z.object({
  subagents: z
    .array(
      z.object({
        id: z.string(),
        plugin: z.string().default(''),
        description: z.string().default(''),
      }),
    )
    .default([]),
  servers: z
    .array(
      z.object({
        name: z.string(),
        plugin: z.string().default(''),
        description: z.string().default(''),
        deferred: z.boolean().default(false),
        tools: z.number().int().nonnegative().nullable().default(null),
      }),
    )
    .default([]),
  workflows: z
    .array(
      z.object({
        id: z.string(),
        plugin: z.string().default(''),
        description: z.string().default(''),
        inputs: z
          .array(
            z.object({
              name: z.string(),
              description: z.string().default(''),
              required: z.boolean().default(true),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
  flows: z
    .array(
      z.object({
        id: z.string(),
        plugin: z.string().default(''),
        description: z.string().default(''),
      }),
    )
    .default([]),
  /** Plugins and connectors the person has that this conversation does not carry yet. */
  plugins: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().default(''),
        kind: z.string().default(''),
        description: z.string().default(''),
      }),
    )
    .default([]),
  /** What exists but nothing in this conversation can start, with the server's own words on why. */
  unavailable: z
    .array(
      z.object({
        target_kind: z.string(),
        targets: z.array(z.string()).default([]),
        reason: z.string().default(''),
        message: z.string(),
        tool: z.string().default(''),
        plugins: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});

export const contextStateSchema = z.object({
  session_id: z.string(),
  scope: z.string(),
  window_tokens: z.number().int().nonnegative(),
  live_tokens: z.number().int().nonnegative(),
  used_tokens: z.number().int().nonnegative().nullish(),
  used_tokens_source: z.enum(['provider', 'estimated']).nullish(),
  usage_model: z.string().nullish(),
  cache_read_tokens: z.number().int().nonnegative().default(0),
  cache_write_tokens: z.number().int().nonnegative().default(0),
  cache_tokens_measured: z.boolean().default(false),
  autocompact_enabled: z.boolean().default(true),
  autocompact_pct: z.number().nonnegative().nullish(),
  live_block_count: z.number().int().nonnegative(),
  tokens_by_kind: z.record(z.string(), z.number().int().nonnegative()).default({}),
  categories: z.record(z.string(), z.number().int().nonnegative()).default({}),
  prompt_breakdown: z
    .object({
      method: z.literal('characters_div_4'),
      tokens_estimated: z.number().int().nonnegative(),
      media_items: z.number().int().nonnegative().default(0),
      sections: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          tokens_estimated: z.number().int().nonnegative(),
          count: z.number().int().nonnegative(),
          items: z.array(
            z.object({ label: z.string(), tokens_estimated: z.number().int().nonnegative() }),
          ),
        }),
      ),
    })
    .nullish(),
  usage_recorded_at: z.string().nullish(),
  segments: z.array(z.record(z.string(), z.unknown())).default([]),
  render_text: z.string().default(''),
  messages: z
    .array(z.object({ role: z.string(), parts: z.array(z.record(z.string(), z.unknown())) }))
    .default([]),
});

export const toolApprovalWaitSchema = z.object({
  permission_id: z.string(),
  opened_at: z.string(),
  answered_at: z.string(),
  wait_ms: z.number(),
  grant: z.string(),
  kind: z.string().optional(),
  host: z.string().optional(),
});

export const toolStartupSpanSchema = z.object({
  component: z.string(),
  label: z.string().optional(),
  started_at: z.string().optional(),
  completed_at: z.string().optional(),
  duration_ms: z.number(),
});

export const toolInvocationSchema = z.object({
  submission: toolSubmissionSchema.optional(),
  execution_task: toolExecutionTaskSchema.optional(),
  execution_problem: z.string().optional(),
  id: z.string(),
  session_id: z.string(),
  run_id: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  name: z.string(),
  title: z.string().optional(),
  state: forwardCompatibleEnum([
    'pending',
    'running',
    'succeeded',
    'failed',
    'denied',
    'cancelled',
  ]),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  presentation: toolPresentationSchema.nullish().transform((value) => value ?? undefined),
  output_stream: z.string().optional(),
  progress_message: z.string().optional(),
  progress: z.number().optional(),
  progress_total: z.number().optional(),
  started_at: z.string().optional(),
  completed_at: z.string().optional(),
  duration_ms: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  run_duration_ms: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  wait_duration_ms: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  approval_waits: z.array(toolApprovalWaitSchema).optional(),
  startup_duration_ms: z.number().optional(),
  startups: z.array(toolStartupSpanSchema).optional(),
  error: z.string().optional(),
  /** The call this one was made from (a run_code script's tool calls). */
  parent_call_id: z.string().optional(),
  /** The plugin's page a person made it on. */
  page: callingPageSchema.optional(),
  /** Set when `/messages` omitted a large tool body; hydrated from `GET /v1/sessions/{sid}/tools`. */
  body: z
    .object({
      message_id: z.string(),
      revision: z.string().optional(),
    })
    .nullish()
    .transform((value) => value ?? undefined),
});

export const taskSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  title: z.string(),
  state: runStateSchema,
  detail: z.string().optional(),
});

export const modelChoiceSchema = z.object({
  asked: z.string().default(''),
  ran: z
    .object({ provider_id: z.string().optional(), model_id: z.string().optional() })
    .default({}),
  source: z.string().default(''),
  reasons: z.array(z.string()).default([]),
  effort: z.string().default(''),
});

export const subagentSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  parent_run_id: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  child_session_id: z.string().optional(),
  agent_id: z.string().optional(),
  title: z.string(),
  state: runStateSchema,
  summary: z.string().optional(),
  task: z.string().optional(),
  result: z.string().optional(),
  duration_ms: z.number().optional(),
  model_choice: modelChoiceSchema.optional(),
});

export const artifactSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  workspace_id: z.string().optional(),
  name: z.string(),
  media_type: z.string(),
  uri: z.string(),
  fetch_path: z.string().optional(),
  custody: z.string().optional(),
  sha256: z.string().optional(),
  size: z.number().optional(),
  version: z.number().int().positive().optional(),
  created_at: z.string().optional(),
  producer: z.record(z.string(), z.unknown()).optional(),
});

export const a2uiSurfaceSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  run_id: z.string().optional(),
  message_id: z.string().optional(),
  part_id: z.string().optional(),
  catalog_id: z.string(),
  protocol_version: z.literal(A2UI_VERSION),
  revision: z.number().int().nonnegative(),
  state: forwardCompatibleEnum([
    'creating',
    'ready',
    'updating',
    'pending_action',
    'failed',
    'cancelled',
    'disconnected',
    'deleted',
  ]),
  messages: z.array(z.unknown()),
  // Coordinator design (2026-10-01, iowarp/clio-agent#1553): parallel to
  // `messages` (same length/order) -- the revision that produced each
  // slot's CURRENT content. `processor-store.ts` applies by comparing this
  // to its own `appliedRevision`, never by re-hashing a slot's content.
  // Optional/absent (or length-mismatched) on an older server that predates
  // this field -- `processor-store.ts` falls back to a full rebuild on each
  // revision then, with a visible, typed degradation, never silently.
  message_revisions: z.array(z.number().int().nonnegative()).optional(),
  error: z.string().optional(),
  // Host semantics HS1: fixed at createSurface; absent means CLIO's own surface.
  owner: z
    .object({
      kind: forwardCompatibleEnum(['server']),
      plugin: z.string(),
      /** The plugin's display name, when it declares one. */
      plugin_title: z.string().optional(),
      server: z.string(),
      namespace: z.string(),
    })
    .optional(),
});

export { a2uiActionLifecycleSchema } from './a2ui/lifecycle.js';

export const infrastructureDependencySchema = z.object({
  id: z.string(),
  session_id: z.string(),
  category: z.string(),
  namespace: z.string(),
  title: z.string(),
  phase: forwardCompatibleEnum(['provision', 'launch', 'connect', 'retry']),
  state: forwardCompatibleEnum(['running', 'retrying', 'ready', 'failed']),
  attempt: z.number().int().positive(),
  max_attempts: z.number().int().positive(),
  reason: z.string().optional(),
  retry_in_ms: z.number().int().nonnegative().optional(),
  tool_count: z.number().int().nonnegative().optional(),
  background: z.boolean().optional(),
});

export const scopeSchema = z.object({
  connection_id: z.string(),
  workspace_id: z.string().optional(),
  session_id: z.string().optional(),
  run_id: z.string().optional(),
});

export const eventEnvelopeSchema = z.object({
  protocol_version: z.literal(PROTOCOL_VERSION),
  type: z.string(),
  occurred_at: z.string(),
  scope: scopeSchema,
  entity_id: z.string().optional(),
  entity_revision: z.number().int().nonnegative().optional(),
  payload: z.unknown(),
});

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

export function decodeEventEnvelope(data: unknown): EventEnvelope {
  return eventEnvelopeSchema.parse(data);
}
