import { z } from 'zod';
import { messageBlockGeneratedSchema } from '../generated/clio-schemas/message-block.schema.js';
import type { MessageBlock } from './domain.js';
import { contextReferenceKindSchema } from './composer-schemas.js';
import { forwardCompatibleEnum } from './schema-utils.js';
import { namedBehaviorSchema } from './behavior-domain.js';
import { projectAutomaticMessage } from './automatic-message.js';

function omitGeneratedNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitGeneratedNulls);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, child]) => child !== null)
      .map(([key, child]) => [key, omitGeneratedNulls(child)]),
  );
}

function toMessageBlock(value: unknown): MessageBlock {
  return omitGeneratedNulls(value) as MessageBlock;
}

/**
 * Drops the additive top-level fields the pinned schema does not list, so a
 * known block from a newer backend still decodes as itself: SPEC 3.2 and 8.2
 * require clients to tolerate new optional fields, never to reject the part.
 *
 * Taken per schema rather than closed over one, because a strict object that
 * is not a member of the generated union needs exactly the same tolerance and
 * cannot borrow the union's: a discriminator the union does not carry fails
 * with `invalid_union_discriminator`, which names no additive keys at all.
 */
function omitAdditiveFields(schema: z.ZodTypeAny): (value: unknown) => unknown {
  return (value) => {
    if (typeof value !== 'object' || value === null) return value;
    const parsed = schema.safeParse(value);
    if (parsed.success) return value;
    const additive = new Set(
      parsed.error.issues.flatMap((issue) =>
        issue.code === z.ZodIssueCode.unrecognized_keys && issue.path.length === 0
          ? issue.keys
          : [],
      ),
    );
    if (additive.size === 0) return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !additive.has(key)));
  };
}

/** Wraps a strict object so unknown top-level keys are dropped, not rejected. */
function additivelyTolerant<T extends z.AnyZodObject>(schema: T): z.ZodEffects<T, z.infer<T>> {
  return z.preprocess(omitAdditiveFields(schema), schema) as unknown as z.ZodEffects<T, z.infer<T>>;
}

const knownMessageBlockSchema = messageBlockGeneratedSchema.transform(toMessageBlock);
const additiveKnownMessageBlockSchema = z
  .preprocess(omitAdditiveFields(messageBlockGeneratedSchema), messageBlockGeneratedSchema)
  .transform(toMessageBlock);
// TODO(schema 0.2.4): `ResourceMessageBlock` belongs in clio-schemas beside the
// other block kinds, so `messageBlockGeneratedSchema` carries it and these two
// hand-written schemas can be deleted. The generated contract is the end state;
// this pair is the bridge until the block ships there.
const resourceDeliverySchema = additivelyTolerant(
  z
    .object({
      representation: z.enum([
        'native',
        'bounded_tools',
        'structured_document',
        'sandbox',
        'retrieval',
        'metadata_only',
      ]),
      evidence_source: z.string().optional(),
      reason: z.string().optional(),
    })
    .strict(),
);
const resourceMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('resource'),
      resource_id: z.string(),
      resource_revision: z.string(),
      workspace_id: z.string(),
      name: z.string(),
      media_type: z.string(),
      delivery: resourceDeliverySchema.optional(),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
const contextReferenceMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('context_reference'),
      ref_kind: contextReferenceKindSchema,
      ref_id: z.string(),
      label: z.string(),
      revision: z.string(),
      media_type: z.string(),
      navigation: z.record(z.string(), z.unknown()).default({}),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
const summonMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('summon'),
      target_kind: forwardCompatibleEnum(['subagent', 'workflow', 'flow', 'server', 'plugin']),
      target: z.string(),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
const mcpAppMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('mcp_app'),
      app_instance_id: z.string(),
      resource_uri: z.string(),
      source_server: z.string(),
      tool_name: z.string().default(''),
      data_ref: z.string(),
      mime_type: z.string(),
      height: z.number().int().positive().optional(),
      display_mode: z.enum(['inline', 'fullscreen']).optional(),
      title: z.string().optional(),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
const subagentMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('subagent'),
      subagent_id: z.string(),
      stage: z.string().optional(),
      task: z.string().optional(),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
const agentMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('agent_message'),
      subagent_id: z.string(),
      label: z.string(),
      message: z.string(),
      action: z.string().optional(),
      status: z.string().optional(),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
/**
 * Harness data the agent was given: CLIO's own additions (plan reminder, todos,
 * task results, ...) and notes on a tool call (a path hint, a circuit-breaker
 * warning, an oversize result's file). `text` is exactly what the agent received.
 */
const injectionMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('injection'),
      source: z.string(),
      text: z.string(),
      call_id: z.string().optional(),
      trigger: z.enum(['auto', 'manual']).optional(),
      compaction_id: z.string().optional(),
      // clio-schemas InjectionMetadata: a compaction record's summarized and kept
      // messages, and the system prompt in force.
      metadata: z
        .object({
          compacted_message_ids: z.array(z.string()).optional(),
          derived_from: z.array(z.string()).optional(),
          kept_message_ids: z.array(z.string()).optional(),
          system_prompt: z.string().optional(),
          // Of text that plugins' behaviors gave: who they are, in order.
          behaviors: z.array(namedBehaviorSchema).optional().catch(undefined),
        })
        .passthrough()
        .optional(),
      variants_id: z.string().optional(),
      try_index: z.number().int().nonnegative().optional(),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
/**
 * A service notice recorded in the transcript, e.g. a failed compaction
 * (`source: "compaction_failed"`) with its typed `code`, or what an answer hook
 * did (`source: "answer_hook"`): `metadata.hook` names the hook, and a `revised`
 * notice's `metadata.revises` names the answer part its revision replaces.
 */
const noticeMessageBlockSchema = additivelyTolerant(
  z
    .object({
      id: z.string(),
      type: z.literal('notice'),
      source: z.string(),
      text: z.string(),
      code: z.string().optional(),
      trigger: z.enum(['auto', 'manual']).optional(),
      compaction_id: z.string().optional(),
      metadata: z
        .object({
          hook: z.string().optional(),
          revises: z.string().optional(),
          // Of a `hook_*` notice: the behaviors it is about, by name, and their reason.
          by: z.array(z.string()).optional().catch(undefined),
          reason: z.string().optional().catch(undefined),
        })
        .passthrough()
        .optional(),
      agent_id: z.string().optional(),
      sequence: z.number().int().positive().optional(),
      stream_source: z.string().optional(),
      channel: z.string().optional(),
    })
    .strict(),
);
const unknownMessageBlockSchema = z
  .object({
    id: z.string(),
    type: z.string(),
    agent_id: z.string().optional(),
    sequence: z.number().int().positive().optional(),
    stream_source: z.string().optional(),
    channel: z.string().optional(),
  })
  .passthrough()
  .transform((value) => ({
    id: value.id,
    type: 'unknown' as const,
    original_type: value.type,
    raw: value,
    ...(value.agent_id ? { agent_id: value.agent_id } : {}),
    ...(value.channel ? { channel: value.channel } : {}),
    ...(value.sequence ? { sequence: value.sequence } : {}),
    ...(value.stream_source ? { stream_source: value.stream_source } : {}),
  }));

/**
 * Decodes a block strictly, then tolerantly, then degrades it: a block this
 * version cannot read is contained as a typed `unknown` block carrying its
 * original type and payload, never raised into a failure of its message.
 */
const messageBlockUnionSchema = z.union([
  resourceMessageBlockSchema,
  contextReferenceMessageBlockSchema,
  summonMessageBlockSchema,
  mcpAppMessageBlockSchema,
  subagentMessageBlockSchema,
  agentMessageBlockSchema,
  injectionMessageBlockSchema,
  noticeMessageBlockSchema,
  knownMessageBlockSchema,
  additiveKnownMessageBlockSchema,
  unknownMessageBlockSchema,
]);

/**
 * The hand-written members of the union by their literal `type`. Every other
 * member rejects a block of another type, so trying only the matching one is
 * the same decode; a common block (text, tool call) otherwise fails eight
 * strict schemas twice each before reaching the generated union.
 */
const handWrittenBlockSchemas = new Map<string, z.ZodTypeAny>([
  ['resource', resourceMessageBlockSchema],
  ['context_reference', contextReferenceMessageBlockSchema],
  ['summon', summonMessageBlockSchema],
  ['mcp_app', mcpAppMessageBlockSchema],
  ['subagent', subagentMessageBlockSchema],
  ['agent_message', agentMessageBlockSchema],
  ['injection', injectionMessageBlockSchema],
  ['notice', noticeMessageBlockSchema],
]);
const generalBlockSchemas: readonly z.ZodTypeAny[] = [
  knownMessageBlockSchema,
  additiveKnownMessageBlockSchema,
  unknownMessageBlockSchema,
];

export const messageBlockSchema = z
  .unknown()
  .transform((value, context): z.output<typeof messageBlockUnionSchema> => {
    const type =
      typeof value === 'object' && value !== null ? (value as { type?: unknown }).type : undefined;
    const specific = typeof type === 'string' ? handWrittenBlockSchemas.get(type) : undefined;
    for (const schema of specific ? [specific, ...generalBlockSchemas] : generalBlockSchemas) {
      const result = schema.safeParse(value);
      if (result.success) return result.data as z.output<typeof messageBlockUnionSchema>;
    }
    // Undecodable even as `unknown`: report exactly what the full union reports.
    const result = messageBlockUnionSchema.safeParse(value);
    if (result.success) return result.data;
    for (const issue of result.error.issues) context.addIssue(issue);
    return z.NEVER;
  });

export const messageUsageSchema = z.object({
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  cache_read: z.number().int().nonnegative(),
  cache_write: z.number().int().nonnegative(),
});

export const messageCompletionSchema = z.object({
  message_id: z.string(),
  completed_at: z.string().optional(),
  stop_reason: z.string().optional(),
  tokens: messageUsageSchema.optional(),
  cost_usd: z
    .number()
    .nonnegative()
    .nullish()
    .transform((value) => value ?? undefined),
  error_info: z.record(z.string(), z.unknown()).optional(),
  /** Public metadata the turn settled at its end (e.g. `memory_used`). */
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const messageSchema = z
  .object({
    id: z.string(),
    session_id: z.string(),
    turn_id: z.string().optional(),
    run_id: z.string().optional(),
    role: forwardCompatibleEnum(['user', 'assistant', 'system']),
    created_at: z.string(),
    completed_at: z.string().optional(),
    blocks: z.array(messageBlockSchema),
    model: z.object({ provider_id: z.string().min(1), model_id: z.string().min(1) }).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    usage: messageUsageSchema.optional(),
    cost_usd: z.number().nonnegative().optional(),
    stop_reason: z.string().optional(),
    error_info: z.record(z.string(), z.unknown()).optional(),
  })
  .transform(projectAutomaticMessage);
