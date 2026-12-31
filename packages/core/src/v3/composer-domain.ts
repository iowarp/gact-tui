import type { CommentAttachment } from './comment-domain.js';
import type { ProviderClientFact } from './provider-components.js';
import type { ContextControls } from './context-sizing-contract.js';
import type {
  AcceptedParameter,
  ModelCapabilityTags,
  ModelFacts,
} from '../generated/clio-schemas/_models.js';
export type {
  AcceptedParameter,
  ModelCapabilityTags,
  ModelFacts,
  TagEvidence,
} from '../generated/clio-schemas/_models.js';
import type { WireValue } from './domain.js';

export type MessageDelivery = 'start' | 'steer' | 'auto';

export type ResourceDeliveryRepresentation =
  | 'native'
  | 'bounded_tools'
  | 'structured_document'
  | 'sandbox'
  | 'retrieval'
  | 'metadata_only';

export interface ResourceDeliveryDecision {
  representation: ResourceDeliveryRepresentation;
  evidence_source?: string;
  reason?: string;
}

export interface ComposerModelRef {
  provider_id: string;
  model_id: string;
}

/** A thinking level the message contract can carry, in ascending order of depth. */
export type ReasoningEffort =
  | 'off'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'
  | 'ultra';

export interface MessageBehavior {
  /**
   * The message's own thinking level. Absent means "use the configured level";
   * clients send only a level the selected model reports.
   */
  reasoning_effort?: ReasoningEffort;
  execution_mode: 'execute' | 'plan' | 'deep_research';
  confirmation_policy: 'ask' | 'auto-edits' | 'bypass' | 'ai-review' | 'spotter-ai';
}

export type ContextReferenceKind =
  | 'workspace_file'
  | 'artifact'
  | 'session'
  | 'agent_run'
  | 'evidence_source'
  | 'context_frame'
  | 'diff'
  | 'plan'
  | 'plugin_item';
/**
 * What a workspace reference can be about.
 *
 * `unknown` is the forward-compatible reading of a kind a newer service serves
 * and this build has no handling for. It is a real value a surface has to
 * account for, not a placeholder: such a reference can be counted and named,
 * but never opened and never sent.
 */
export type WorkspaceReferenceKind =
  | ContextReferenceKind
  | 'resource'
  | SummonTargetKind
  | 'unknown';

/** What a person can name with `@` to handle a message: a subagent, a declared workflow, a flow, an MCP server or a plugin to add. */
export type SummonTargetKind = 'subagent' | 'workflow' | 'flow' | 'server' | 'plugin';

/**
 * The person named what handles this message. The service acts only on these parts,
 * never on an `@` typed in prose that the person did not pick.
 */
export interface SummonPart {
  type: 'summon';
  target_kind: SummonTargetKind;
  target: string;
}

export interface ContextReferencePart {
  type: 'context_ref';
  ref_kind: ContextReferenceKind;
  ref_id: string;
  label: string;
  revision?: string;
}

export interface WorkspaceReference {
  kind: WorkspaceReferenceKind;
  id: string;
  label: string;
  detail: string;
  media_type: string;
  revision: string;
  navigation: Record<string, unknown>;
}

/** What a plugin adds to `@`: a group of the menu, or with `files` places inside such files. */
export interface PluginMention {
  /** `<plugin>/<mention>`. */
  id: string;
  plugin: string;
  plugin_title: string;
  /** In the person's language. */
  title: string;
  icon: string;
  /** Patterns over a file's name; empty for a kind of its own. */
  files: string[];
}

/** What a plugin listed for the typed text, or why it listed nothing. */
export interface MentionRows {
  rows: WorkspaceReference[];
  problem?: { reason: string; plugin_title: string; detail: string };
}

/** One attached comment session: marks on an answer, an A2UI surface or a browser page. */
export interface CommentSessionPart {
  type: 'comment_session';
  metadata: { comment_session: CommentAttachment };
}

export type ComposerMessagePart =
  | { type: 'text'; text: string }
  | ContextReferencePart
  | CommentSessionPart
  | SummonPart
  | {
      type: 'resource_ref';
      resource_id: string;
      resource_revision: string;
      name: string;
      delivery_preference?: string;
    };

export interface MessageSubmissionInput {
  parts: ComposerMessagePart[];
  client_message_id: string;
  idempotency_key: string;
  delivery: MessageDelivery;
  behavior: MessageBehavior;
  /** Absent uses the session's configured model on the owning service. */
  model?: ComposerModelRef;
  metadata?: Record<string, unknown>;
}

export interface MessageAcceptance {
  message_id: string;
  accepted_at: string;
  delivery: MessageDelivery;
  state: 'started' | 'pending_steer' | 'queued';
  effective_model: ComposerModelRef;
  behavior: MessageBehavior;
  idempotent_replay: boolean;
}

export interface PendingSteer {
  message_id: string;
  session_id: string;
  parts: ComposerMessagePart[];
  text: string;
  metadata: Record<string, unknown>;
  accepted_at: string;
  behavior: MessageBehavior;
  model: ComposerModelRef;
  state: 'pending' | 'claimed' | 'consumed' | 'cancelled';
  claimed_at: string;
  consumed_at: string;
  cancelled_at: string;
}

/** The service's confirmation that one accepted-but-undelivered steer is gone. */
export interface PendingSteerCancellation {
  message_id: string;
  session_id: string;
}

/** The service's answer to promoting a queued message into the live turn. */
export interface QueuedMessagePromotion {
  queued_message_id: string;
  acceptance: MessageAcceptance;
  /** The status the underlying message submission answered with. */
  status_code?: number;
}

export interface QueuedMessage {
  promotion_error?: { status_code: number; detail?: unknown } | null;
  delivery?: 'eligible' | 'queued' | 'held';
  id: string;
  session_id: string;
  revision: number;
  position: number;
  parts: ComposerMessagePart[];
  metadata: Record<string, unknown>;
  client_message_id: string;
  idempotency_key: string;
  behavior: MessageBehavior;
  model: ComposerModelRef;
  created_at: string;
  updated_at: string;
}

/**
 * The outcome of copying a ready resource into the workspace's file tree —
 * see `resourceMaterializationSchema` (composer-schemas.ts) for why this is
 * independent of `WorkspaceResource.state`.
 */
export interface WorkspaceResourceMaterialization {
  state: 'pending' | 'ready' | 'failed';
  reason: string;
}

export interface WorkspaceResource {
  id: string;
  workspace_id: string;
  client_upload_id: string;
  revision: number;
  name: string;
  claimed_mime: string;
  detected_mime: string;
  detection_source: string;
  declared_size: number;
  received_size: number;
  sha256: string;
  state: 'uploading' | 'ready' | 'quarantined' | 'failed';
  failure: string;
  created_at: string;
  updated_at: string;
  completed_at: string;
  workspace_path?: string;
  connected_source?: Record<string, string> | null;
  mime_mismatch: boolean;
  materialization?: WorkspaceResourceMaterialization;
  processing?: WorkspaceResourceProcessing;
  idempotent_replay?: boolean;
  upload_url?: string;
}

export interface WorkspaceResourceProcessing {
  workspace_id: string;
  resource_id: string;
  resource_revision: number;
  source_sha256: string;
  processor: string;
  processor_url: string;
  job_id: string;
  query_tool?: string;
  state: 'not_started' | 'submitted' | 'processing' | 'complete' | 'failed' | 'cancelled';
  progress: number;
  progress_kind?: 'unknown' | 'stage' | 'measured';
  stage?: string;
  message?: string;
  events?: WorkspaceResourceProcessingEvent[];
  derivatives_available?: boolean;
  failure: Record<string, unknown>;
  cancellation: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceResourceProcessingEvent {
  sequence: number;
  created_at: string;
  level: WireValue<'info' | 'warning' | 'error'>;
  progress: number;
  progress_kind: 'unknown' | 'stage' | 'measured';
  stage: string;
  message: string;
}

export interface WorkspaceResourceDerivative {
  id: string;
  name: string;
  media_type: string;
  kind: string;
  size?: number;
  content_url?: string;
  metadata?: Record<string, unknown>;
}

export interface WorkspaceResourceDerivatives {
  resource_id: string;
  revision: number;
  derivatives: WorkspaceResourceDerivative[];
  processor: WorkspaceResourceProcessing;
}

export interface WorkspaceResourceStructure {
  resource_id: string;
  revision: number;
  collections: Record<string, number>;
}

export interface WorkspaceResourceStructureNode {
  collection: string;
  index: number;
  node: unknown;
}

export interface WorkspaceResourceSearchResult {
  resource_id: string;
  query: string;
  matches: Array<{ line: number; text: string }>;
  truncated: boolean;
}

export interface ResourceDeliveryRecord {
  id: string;
  workspace_id: string;
  resource_id: string;
  resource_revision: number;
  resource_sha256: string;
  message_id: string;
  provider_id: string;
  model_id: string;
  representation: ResourceDeliveryRepresentation;
  evidence_source: string;
  evidence_generated_at: string;
  reason: string;
  delivered_at: string;
}

export interface ProviderCatalogModel {
  provider_id: string;
  provider_kind: string;
  endpoint: string;
  deployment: string;
  model_id: string;
  revision: string;
  /** CLI values that also select this model (e.g. claude_code's "sonnet"). */
  aliases?: string[];
  modalities: string[];
  /** False only for a model known to be another type than chat. */
  chat_selectable?: boolean;
  /**
   * Every tag the picker renders and filters on (modalities, capabilities,
   * model type and role, Hub tasks, domains, free, router), each with the
   * evidence that states it -- the shared `ModelCapabilityTags` record. An
   * absent tag means no source stated it. Absent when an older service does
   * not report tags.
   */
  capability_tags?: ModelCapabilityTags;
  /**
   * What the model is and what it costs: description, release date (and
   * whether that is recent), pricing per 1M tokens and parameter count, each
   * with its evidence -- the shared `ModelFacts` record. A null fact means no
   * source stated it. Absent when an older service does not report facts.
   */
  model_facts?: ModelFacts;
  /**
   * ONLY the response settings this model and its endpoint accept (temperature,
   * top_p, penalties, seed, longest reply, a local server's context size, ...),
   * each with its kind, range, group, the default the service sends when it is
   * left empty (`null`: the provider's own) and its evidence -- the shared
   * `AcceptedParameter` record. Empty means the model takes no response
   * settings. Absent when an older service does not report them.
   */
  accepted_parameters?: AcceptedParameter[];
  /**
   * What this model can do about thinking, from provider truth: `levels` are the
   * levels a person can choose (empty means no selector), `default` the model's
   * own level when the provider names one.
   */
  reasoning: {
    supported: boolean;
    parameter: string;
    levels: string[];
    default?: string;
    /** `clio_shipped` when the default is CLIO's shipped level, not the model's own. */
    default_source?: string;
    source?: string;
  };
  native_tool_calling: boolean;
  /**
   * How the model streams: `append` (deltas) or `snapshot` (a diffusion model's
   * whole current text per step). Absent when no source states it.
   */
  stream_shape?: 'append' | 'snapshot';
  context_window?: number;
  loaded_context_window?: number;
  /** The model's own context ceiling, whatever the server serves. */
  native_context_window?: number;
  /**
   * What `context_window` rests on: `served` (the server serves it now),
   * `configured` (nothing loaded yet; it applies when the model loads) or
   * `native` (only the model's own ceiling is known).
   */
  context_basis?: 'served' | 'configured' | 'native';
  output_limit?: number;
  /**
   * The working-context control (number / Max; Fit to GPU only when the
   * service offers it): what CLIO budgets this model against. Absent from
   * older services.
   */
  context_controls?: ContextControls;
  /**
   * What the service reports about this model's usability — `available`,
   * `candidate`, or `unavailable` today. Deliberately an open string: the wire
   * field is one, a union ending in `| string` collapses to `string` anyway,
   * and the raw token is what an honest "unknown" presentation needs to show.
   * Read it through a label map, never straight into user-facing copy.
   */
  availability: string;
  evidence: {
    source: string;
    generated_at: string;
    live: boolean;
    context_source: string;
  };
  failure: string;
  /** Where each effective capability value came from, keyed by capability
   * field (`modalities`, `native_tool_calling`, `context_window`,
   * `reasoning`, ...): the evidence source and the rule that decided it. */
  capabilities_provenance?: Record<string, { source: string; decided_by: string }>;
}

export interface ProviderCatalogEntry {
  id: string;
  name: string;
  kind: string;
  endpoint: string;
  configuration_url: string;
  auth_method?: string;
  auth_label?: string;
  connectivity: string;
  auth: string;
  health: string;
  freshness: { generated_at: string; source: string; staleness?: Record<string, unknown> };
  failure: string;
  /** A background probe is running for this provider right now. */
  checking?: boolean;
  models: ProviderCatalogModel[];
  /** The CLI the Claude Code SDK runs (installed vs bundled). */
  client?: ProviderClientFact;
}

export interface ProviderCatalog {
  providers: ProviderCatalogEntry[];
  authoritative: string;
}
