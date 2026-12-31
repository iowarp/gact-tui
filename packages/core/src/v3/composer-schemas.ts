import type { CommentAttachment } from './comment-domain.js';
import { acceptedParameterGeneratedSchema } from '../generated/clio-schemas/accepted-parameter.schema.js';
import { modelCapabilityTagsGeneratedSchema } from '../generated/clio-schemas/model-capability-tags.schema.js';
import { modelFactsGeneratedSchema } from '../generated/clio-schemas/model-facts.schema.js';
import { z } from 'zod';
import { forwardCompatibleEnum, optionalWireString } from './schema-utils.js';
import { providerClientFactSchema } from './provider-components.js';
import { contextControlsSchema } from './context-sizing-contract.js';

export const contextReferenceKindSchema = z.enum([
  'workspace_file',
  'artifact',
  'session',
  'agent_run',
  'evidence_source',
  'context_frame',
  'diff',
  'plan',
  'plugin_item',
]);

export const composerModelRefSchema = z.object({
  provider_id: z.string(),
  model_id: z.string(),
});

/** Every thinking level the message contract defines, in ascending order. */
export const REASONING_EFFORTS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;

export const messageBehaviorSchema = z.object({
  // Unset is `null` (or absent) on the wire: the configured level governs.
  reasoning_effort: z
    .enum(REASONING_EFFORTS)
    .nullish()
    .transform((value) => value ?? undefined),
  execution_mode: z.enum(['execute', 'plan', 'deep_research']),
  confirmation_policy: z.enum(['ask', 'auto-edits', 'bypass', 'ai-review', 'spotter-ai']),
});

export const composerMessagePartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({
    type: z.literal('comment_session'),
    metadata: z.object({
      comment_session: z.custom<CommentAttachment>(
        (value) => typeof value === 'object' && value !== null,
      ),
    }),
  }),
  z.object({
    type: z.literal('context_ref'),
    ref_kind: contextReferenceKindSchema,
    ref_id: z.string(),
    label: z.string(),
    revision: z.string().optional(),
  }),
  z.object({
    type: z.literal('resource_ref'),
    resource_id: z.string(),
    resource_revision: z.string(),
    name: z.string(),
    delivery_preference: z.string().optional(),
  }),
  z.object({
    type: z.literal('summon'),
    target_kind: z.enum(['subagent', 'workflow', 'flow', 'server', 'plugin']),
    target: z.string(),
  }),
]);

export const workspaceReferenceSchema = z.object({
  // A workspace the service has taught new kinds of context about must still
  // list the kinds this build knows. An unrecognised kind decodes as `unknown`
  // and is reported to the person rather than taking the whole listing down.
  kind: forwardCompatibleEnum([
    'workspace_file',
    'resource',
    'artifact',
    'session',
    'agent_run',
    'evidence_source',
    'context_frame',
    'diff',
    'plan',
    'plugin_item',
  ]),
  id: z.string(),
  label: z.string(),
  detail: z.string(),
  media_type: z.string(),
  revision: z.string(),
  navigation: z.record(z.string(), z.unknown()),
});

/** What a plugin adds to what `@` can name (clio-agent `gact/mentions.py`). */
export const pluginMentionSchema = z.object({
  id: z.string(),
  plugin: z.string(),
  plugin_title: z.string(),
  title: z.string(),
  icon: z.string().default(''),
  files: z.array(z.string()).default([]),
});

/** Why a plugin gave no list. */
export const mentionProblemSchema = z.object({
  reason: z.string(),
  plugin_title: z.string(),
  detail: z.string(),
});

export const messageAcceptanceSchema = z.object({
  message_id: z.string(),
  accepted_at: z.string(),
  delivery: z.enum(['start', 'steer', 'auto']),
  state: z.enum(['started', 'pending_steer', 'queued']),
  effective_model: composerModelRefSchema,
  behavior: messageBehaviorSchema,
  idempotent_replay: z.boolean(),
});

/**
 * A steer the service accepted but has not delivered yet.
 *
 * Every field the service declares a default for is defaulted here too, per
 * SPEC §4.5.0: a reader treats a missing key exactly as it treats that field's
 * default, so a ledger written before a field existed still decodes. The three
 * lifecycle stamps are empty strings until their transition happens — the wire
 * carries `""`, never `null` and never an absent key, so they are strings with
 * an empty default rather than optionals.
 */
export const pendingSteerSchema = z.object({
  message_id: z.string(),
  session_id: z.string(),
  parts: z.array(composerMessagePartSchema).default([]),
  text: z.string().default(''),
  metadata: z.record(z.string(), z.unknown()).default({}),
  accepted_at: z.string(),
  behavior: messageBehaviorSchema,
  model: composerModelRefSchema,
  state: z.enum(['pending', 'claimed', 'consumed', 'cancelled']).default('pending'),
  claimed_at: z.string().default(''),
  consumed_at: z.string().default(''),
  cancelled_at: z.string().default(''),
});

/**
 * A durable future message. `revision` starts at 1 and `position` at 0 on the
 * wire, which is why one is positive and the other merely non-negative.
 */
export const queuedMessageSchema = z.object({
  promotion_error: z
    .object({ status_code: z.number().int(), detail: z.unknown() })
    .nullable()
    .optional(),
  delivery: z.enum(['eligible', 'queued', 'held']).optional(),
  id: z.string(),
  session_id: z.string(),
  revision: z.number().int().positive().default(1),
  position: z.number().int().nonnegative().default(0),
  parts: z.array(composerMessagePartSchema).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
  client_message_id: z.string().default(''),
  idempotency_key: z.string().default(''),
  behavior: messageBehaviorSchema,
  model: composerModelRefSchema,
  created_at: z.string(),
  updated_at: z.string(),
});

export const pendingSteerCancellationSchema = z.object({
  message_id: z.string(),
  session_id: z.string(),
});

export const queuedMessagePromotionSchema = z.object({
  queued_message_id: z.string(),
  acceptance: messageAcceptanceSchema,
  status_code: z.number().int().optional(),
});

export const workspaceResourceProcessingEventSchema = z.object({
  sequence: z.number().int().nonnegative(),
  created_at: z.string(),
  level: forwardCompatibleEnum(['info', 'warning', 'error']).default('info'),
  progress: z.number().int().min(0).max(100).default(0),
  progress_kind: z.enum(['unknown', 'stage', 'measured']).default('unknown'),
  stage: z.string().default(''),
  message: z.string(),
});

export const workspaceResourceProcessingSchema = z.object({
  workspace_id: z.string(),
  resource_id: z.string(),
  resource_revision: z.number().int().positive(),
  source_sha256: z.string().default(''),
  processor: z.string().default(''),
  processor_url: z.string().default(''),
  job_id: z.string().default(''),
  query_tool: z.string().default('workspace_resource_inspect'),
  state: z
    .enum(['not_started', 'submitted', 'processing', 'complete', 'failed', 'cancelled'])
    .default('not_started'),
  progress: z.number().int().min(0).max(100).default(0),
  progress_kind: z.enum(['unknown', 'stage', 'measured']).default('unknown'),
  stage: z.string().default(''),
  message: z.string().default(''),
  events: z.array(workspaceResourceProcessingEventSchema).default([]),
  derivatives_available: z.boolean().default(false),
  failure: z.record(z.string(), z.unknown()).default({}),
  cancellation: z.record(z.string(), z.unknown()).default({}),
  created_at: z.string(),
  updated_at: z.string(),
});

/**
 * The outcome of copying a ready resource into the workspace's file tree
 * (`.clio/inputs/...`) so filesystem tools can see it as a real file.
 * Independent of `state`/`processing`: a resource can be fully `ready` in
 * immutable custody (readable by the model natively or via the bounded
 * workspace-resource tools) while this is `failed` — the working copy on
 * disk is what did not materialize, not the resource itself. Absent on a
 * server that predates this field, defaulting to `pending` (never observed
 * as `failed`, so an older server never appears to have a broken copy it
 * never tracked in the first place).
 */
export const resourceMaterializationSchema = z.object({
  state: z.enum(['pending', 'ready', 'failed']).default('pending'),
  reason: z.string().default(''),
});

/**
 * One immutable resource revision. A resource that is still `uploading` carries
 * every detection and completion field at its empty default rather than
 * omitting it, so those are defaulted strings, not optionals — a reader must
 * not take `detected_mime === ''` for "the type was never detected" without
 * also reading `state`.
 */
export const workspaceResourceSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  client_upload_id: z.string().default(''),
  revision: z.number().int().positive().default(1),
  name: z.string(),
  claimed_mime: z.string().default(''),
  detected_mime: z.string().default(''),
  detection_source: z.string().default(''),
  declared_size: z.number().int().nonnegative(),
  received_size: z.number().int().nonnegative().default(0),
  sha256: z.string().default(''),
  state: z.enum(['uploading', 'ready', 'quarantined', 'failed']).default('uploading'),
  failure: z.string().default(''),
  created_at: z.string(),
  updated_at: z.string(),
  completed_at: z.string().default(''),
  workspace_path: z.string().default(''),
  connected_source: z.record(z.string()).nullable().optional(),
  mime_mismatch: z.boolean().default(false),
  materialization: resourceMaterializationSchema.optional(),
  processing: workspaceResourceProcessingSchema.optional(),
  idempotent_replay: z.boolean().optional(),
  upload_url: z.string().optional(),
});

export const workspaceResourceDerivativeSchema = z
  .object({
    id: z.string(),
    name: z.string().default(''),
    media_type: z.string().default('application/octet-stream'),
    kind: z.string().default('derived'),
    size: z.number().int().nonnegative().optional(),
    content_url: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export const workspaceResourceDerivativesSchema = z.object({
  resource_id: z.string(),
  revision: z.number().int().positive(),
  derivatives: z.array(workspaceResourceDerivativeSchema),
  processor: workspaceResourceProcessingSchema,
});

export const workspaceResourceStructureSchema = z.object({
  resource_id: z.string(),
  revision: z.number().int().positive(),
  collections: z.record(z.string(), z.number().int().nonnegative()),
});

export const workspaceResourceStructureNodeSchema = z
  .object({
    collection: z.string(),
    index: z.number().int().nonnegative(),
    node: z.unknown(),
  })
  .transform((value) => ({
    collection: value.collection,
    index: value.index,
    node: value.node,
  }));

/** Search hits. `line` is the service's own 1-based line number. */
export const workspaceResourceSearchResultSchema = z.object({
  resource_id: z.string(),
  query: z.string(),
  matches: z.array(z.object({ line: z.number().int().positive(), text: z.string() })).default([]),
  truncated: z.boolean().default(false),
});

export const resourceDeliveryRecordSchema = z
  .object({
    id: z.string(),
    workspace_id: z.string(),
    resource_id: z.string(),
    resource_revision: z.number().int().positive(),
    resource_sha256: z.string(),
    message_id: z.string(),
    provider_id: z.string(),
    model_id: z.string(),
    representation: z.enum([
      'native',
      'bounded_tools',
      'structured_document',
      'sandbox',
      'retrieval',
      'metadata_only',
    ]),
    evidence_source: z.string(),
    evidence_generated_at: z.string(),
    reason: z.string(),
    delivered_at: z.string(),
  })
  .passthrough();

export const providerCatalogSchema = z.object({
  authoritative: z.string(),
  providers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.string(),
      endpoint: z.string(),
      configuration_url: z.string(),
      // The sign-in method and service ("oauth", "Globus Auth"): detail for the
      // sign-in affordance, never part of `name`.
      auth_method: optionalWireString(),
      auth_label: optionalWireString(),
      connectivity: z.string(),
      auth: z.string(),
      health: z.string(),
      freshness: z.object({
        generated_at: z.string(),
        source: z.string(),
        // Typed staleness: a last-good list served because the live probe was
        // empty (`last_good_catalog_served`), or an aged discovery overlay.
        staleness: z
          .record(z.string(), z.unknown())
          .nullish()
          .transform((value) => value ?? undefined),
      }),
      failure: z.string(),
      // A background probe is running for this provider right now (a
      // per-response overlay, never part of the cached record).
      checking: z.boolean().default(false),
      models: z.array(
        z.object({
          provider_id: z.string(),
          provider_kind: z.string(),
          endpoint: z.string(),
          deployment: z.string(),
          model_id: z.string(),
          revision: z.string(),
          aliases: z.array(z.string()).default([]),
          modalities: z.array(z.string()),
          // False only for a model KNOWN to be another type than chat.
          chat_selectable: z
            .boolean()
            .nullish()
            .transform((value) => value ?? undefined),
          // The shared clio-schemas ModelCapabilityTags record: every tag with
          // its evidence. Optional: older services do not report tags.
          capability_tags: modelCapabilityTagsGeneratedSchema
            .nullish()
            .transform((value) => value ?? undefined),
          // The shared clio-schemas ModelFacts record: description, release
          // date (and whether it is recent), pricing and size, each with its
          // evidence. Optional: older services do not report facts.
          model_facts: modelFactsGeneratedSchema.nullish().transform((value) => value ?? undefined),
          // The shared clio-schemas AcceptedParameter records: only the
          // response settings this model accepts. Optional: older services.
          accepted_parameters: z
            .array(acceptedParameterGeneratedSchema)
            .nullish()
            .transform((value) => value ?? undefined),
          reasoning: z.object({
            supported: z.boolean(),
            parameter: z.string(),
            levels: z.array(z.string()).default([]),
            default: optionalWireString(),
            // "clio_shipped": CLIO's per-model default, not the model's own.
            default_source: optionalWireString(),
            source: optionalWireString(),
          }),
          native_tool_calling: z.boolean(),
          // How the model streams (`snapshot`: a diffusion model). Optional:
          // older services do not report it; an unknown shape reads as absent.
          stream_shape: z
            .enum(['append', 'snapshot'])
            .nullish()
            .catch(undefined)
            .transform((value) => value ?? undefined),
          context_window: z
            .number()
            .nullish()
            .transform((value) => value ?? undefined),
          loaded_context_window: z
            .number()
            .nullish()
            .transform((value) => value ?? undefined),
          native_context_window: z
            .number()
            .nullish()
            .transform((value) => value ?? undefined),
          context_basis: z
            .enum(['served', 'configured', 'native'])
            .nullish()
            .transform((value) => value ?? undefined),
          output_limit: z
            .number()
            .nullish()
            .transform((value) => value ?? undefined),
          // The working-context control (number / Max) for this model.
          // Optional: older services do not report it.
          context_controls: contextControlsSchema
            .nullish()
            .catch(undefined)
            .transform((value) => value ?? undefined),
          availability: z.string(),
          evidence: z.object({
            source: z.string(),
            generated_at: z.string(),
            live: z.boolean(),
            context_source: z.string(),
          }),
          failure: z.string(),
          // Where each effective capability value came from (the service's
          // `capabilities_provenance`, keyed by capability field). Optional:
          // older services do not report it.
          capabilities_provenance: z
            .record(
              z.string(),
              z.object({
                source: z.string().catch(''),
                decided_by: z.string().catch(''),
              }),
            )
            .nullish()
            .transform((value) => value ?? undefined),
        }),
      ),
      // The CLI the Claude Code SDK runs (installed vs bundled, with its
      // version). Absent for every other provider and on older services.
      client: providerClientFactSchema.nullish().transform((value) => value ?? undefined),
    }),
  ),
});
