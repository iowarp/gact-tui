import { z } from 'zod';
import { behaviorQuestionSchema, replacedBySchema } from './behavior-question-contract.js';
import { callingPageSchema } from './plugin-view-contract.js';
import { forwardCompatibleEnum } from './schema-utils.js';

const pendingInteractionFieldSchema = z
  .object({
    name: z.string(),
    type: forwardCompatibleEnum(['string', 'number', 'integer', 'boolean', 'array']),
    title: z.string().optional(),
    label: z.string().optional(),
    description: z.string().optional(),
    required: z.boolean().optional(),
    default: z.unknown().optional(),
    enum: z
      .array(z.unknown())
      .nullish()
      .transform((value) => value ?? undefined),
    enum_names: z
      .array(z.string())
      .nullish()
      .transform((value) => value ?? undefined),
    enum_descriptions: z
      .array(z.string())
      .nullish()
      .transform((value) => value ?? undefined),
    recommended: z.unknown().optional(),
    multi: z.boolean().optional(),
    item_type: forwardCompatibleEnum(['string', 'number', 'integer', 'boolean']).optional(),
    min_items: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((value) => value ?? undefined),
    max_items: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((value) => value ?? undefined),
    min_length: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((value) => value ?? undefined),
    max_length: z
      .number()
      .int()
      .nonnegative()
      .nullish()
      .transform((value) => value ?? undefined),
  })
  .passthrough()
  .transform((field) => ({
    ...field,
    title: field.title?.trim() || field.label?.trim() || field.name,
  }));

export const pendingInteractionSchema = z.object({
  id: z.string(),
  kind: forwardCompatibleEnum([
    'question',
    'permission',
    'a2ui',
    'mcp_task_input',
    'connector_setup',
  ]),
  owner_session_id: z.string(),
  attended_session_id: z.string(),
  task_id: z.string().optional(),
  status: forwardCompatibleEnum(['pending', 'answered', 'denied', 'cancelled', 'expired']),
  title: z.string(),
  prompt: z.string().optional(),
  requires_human_response: z.boolean().optional(),
  audience: forwardCompatibleEnum(['human', 'agent']).optional(),
  routing_state: forwardCompatibleEnum([
    'elicitation_routed_to_agent',
    'agent_elicitation_fallback_to_human',
  ]).optional(),
  fallback_detail: z.string().optional(),
  answered_by: forwardCompatibleEnum(['human', 'agent', 'unattended']).optional(),
  source: z.object({
    protocol: forwardCompatibleEnum(['native', 'mcp']),
    tool_name: z.string().optional(),
    invocation_id: z.string().optional(),
    surface_id: z.string().optional(),
  }),
  created_at: z.string(),
  payload: z
    .object({
      response_mode: z.enum(['blocking', 'async']).optional(),
      question_id: z.string().optional(),
      question_kind: forwardCompatibleEnum([
        'freeform',
        'choice',
        'confirmation',
        'multi_choice',
      ]).optional(),
      options: z
        .array(
          z.object({
            label: z.string(),
            value: z.string().default(''),
            description: z.string().optional(),
            recommended: z.boolean().optional(),
          }),
        )
        .optional(),
      allow_freeform: z.boolean().optional(),
      answer_metadata: z.record(z.string(), z.unknown()).optional(),
      agent_answer_task: z
        .object({
          task_id: z.string().optional(),
          child_session_id: z.string().optional(),
          status: forwardCompatibleEnum([
            'queued',
            'running',
            'completed',
            'failed',
            'cancelled',
          ]).optional(),
          live_state: z.string().optional(),
          created_at: z.string().optional(),
          updated_at: z.string().optional(),
          run_label: z.string().optional(),
          error_reason: z.string().optional(),
        })
        .passthrough()
        .optional(),
      request_index: z.number().int().positive().optional(),
      request_count: z.number().int().positive().optional(),
      mode: forwardCompatibleEnum(['form', 'url']).optional(),
      fields: z.array(pendingInteractionFieldSchema).optional(),
      additional_properties: z.boolean().optional(),
      url: z.string().optional(),
      container: z.string().optional(),
      punycode_warning: z.boolean().optional(),
      punycode_host: z.string().optional(),
      punycode_host_raw: z.string().optional(),
      /** HS5: the URL's origin and why CLIO accepted it. */
      origin: z.string().optional(),
      origin_trust: forwardCompatibleEnum([
        'configured',
        'plugin_origin',
        'plugin_loopback',
      ]).optional(),
      plugin: z.string().optional(),
      /** The plugin's display name, when it declares one. */
      plugin_title: z.string().optional(),
      server: z.string().optional(),
      expires_at: z.string().optional(),
      input_key: z.string().optional(),
      permission_id: z.string().optional(),
      execution: z.object({ computer: z.string(), cwd: z.string() }).optional(),
      access: z
        .object({
          folders: z.array(z.string()),
          computer: z.string(),
          workspace_id: z.string(),
          operation: z.string(),
          command: z.string(),
          paths: z.array(z.string()),
          cwd: z.string(),
          reason: z.string(),
          access: z.enum(['read', 'read_write']),
          scope: z.literal('workspace'),
        })
        .optional(),
      tool_call: z
        .object({
          tool_name: z.string().optional(),
          input: z.unknown().optional(),
        })
        .optional(),
      /** The run_code script a nested call's question was asked from. */
      script: z.object({ call_id: z.string(), code: z.string() }).optional(),
      /** One question for a server's view-only tools while a person acts on its surface. */
      consent: z
        .object({
          scope: z.string(),
          place: z.string().optional(),
          place_title: z.string().optional(),
          server_title: z.string().optional(),
        })
        .passthrough()
        .optional(),
      /** Why it is asked, as a code, where that is not the call itself. */
      reason: z.string().optional(),
      /** What plugins' behaviors ask about the call, and what they changed of it. */
      hook: behaviorQuestionSchema.optional(),
      replaced_by: replacedBySchema.optional(),
      /** How many other conversations show the same question; one answer is for all of them. */
      also_asked: z.number().int().positive().optional(),
      asked_by: callingPageSchema.optional(),
      revision: z.number().int().nonnegative().optional(),
      server_id: z.string().optional(),
      awaiting_question: z.boolean().optional(),
      plan_exit: z
        .object({
          artifact_ref: z
            .object({
              artifact_id: z.string().optional(),
              saved: z.boolean().optional(),
              workspace_id: z.string().optional(),
              version: z.number().int().positive().optional(),
              sha256: z.string().optional(),
            })
            .passthrough()
            .optional(),
          summary: z.string().optional(),
          recommended_mode: z.string().optional(),
          default_option: z.string().optional(),
          risk_notes: z.string().optional(),
          plan_file: z.string().optional(),
          plan_content: z.string().optional(),
          plan_content_status: forwardCompatibleEnum([
            'complete',
            'truncated',
            'unavailable',
          ]).optional(),
          plan_content_error: z.string().optional(),
          plan_content_chars: z.number().int().nonnegative().optional(),
          plan_content_included_chars: z.number().int().nonnegative().optional(),
        })
        .passthrough()
        .optional(),
    })
    .passthrough()
    .optional(),
  actions: z.array(z.string()).optional(),
});

/**
 * A pending-interaction record this client cannot fully decode is contained
 * per item — mirroring the transcript path's unknown-block pattern
 * (message-schemas.ts) — rather than one malformed row failing the whole
 * interactions array. Still surfaced as `pending`: an interaction the reader
 * cannot see is one they were never told is blocking their agent.
 */
const unknownPendingInteractionSchema = z
  .object({
    id: z.string(),
    kind: z.string().optional(),
    owner_session_id: z.string().optional(),
    attended_session_id: z.string().optional(),
    created_at: z.string().optional(),
  })
  .passthrough()
  .transform((value) => ({
    id: value.id,
    kind: 'unknown' as const,
    raw_kind: value.kind?.trim() || undefined,
    owner_session_id: value.owner_session_id ?? value.id,
    attended_session_id: value.attended_session_id ?? value.owner_session_id ?? value.id,
    status: 'pending' as const,
    title: 'This response could not be read.',
    source: { protocol: 'unknown' as const },
    created_at: value.created_at ?? new Date(0).toISOString(),
    actions: [],
  }));

/** Decodes a pending interaction strictly, then degrades a row this version cannot read. */
export const pendingInteractionOrDegradedSchema = z.union([
  pendingInteractionSchema,
  unknownPendingInteractionSchema,
]);
