import type { BehaviorQuestion } from './behavior-question-contract.js';
import type { WireValue } from './domain.js';
import type { CallingPage } from './plugin-view-contract.js';

export type PendingInteractionKind = WireValue<
  'question' | 'permission' | 'a2ui' | 'mcp_task_input' | 'connector_setup'
>;

export interface PendingInteractionSource {
  protocol: WireValue<'native' | 'mcp'>;
  tool_name?: string;
  invocation_id?: string;
  surface_id?: string;
}

export interface PendingInteractionField {
  name: string;
  type: WireValue<'string' | 'number' | 'integer' | 'boolean' | 'array'>;
  title: string;
  description?: string;
  required?: boolean;
  default?: unknown;
  enum?: unknown[];
  enum_names?: string[];
  /** What each option means, aligned with `enum` (from titled `oneOf` descriptions). */
  enum_descriptions?: string[];
  /** The option the asker recommends. It is marked, never preselected or sent for the person. */
  recommended?: unknown;
  multi?: boolean;
  item_type?: WireValue<'string' | 'number' | 'integer' | 'boolean'>;
  min_items?: number;
  max_items?: number;
  min_length?: number;
  max_length?: number;
}

export interface PendingInteractionPayload {
  question_id?: string;
  question_kind?: WireValue<'freeform' | 'choice' | 'confirmation' | 'multi_choice'>;
  options?: Array<{ label: string; value: string; description?: string; recommended?: boolean }>;
  allow_freeform?: boolean;
  answer_metadata?: Record<string, unknown>;
  agent_answer_task?: {
    task_id?: string;
    child_session_id?: string;
    status?: WireValue<'queued' | 'running' | 'completed' | 'failed' | 'cancelled'>;
    live_state?: string;
    created_at?: string;
    updated_at?: string;
    run_label?: string;
    error_reason?: string;
  };
  request_index?: number;
  request_count?: number;
  mode?: WireValue<'form' | 'url'>;
  fields?: PendingInteractionField[];
  additional_properties?: boolean;
  url?: string;
  container?: string;
  punycode_warning?: boolean;
  punycode_host?: string;
  punycode_host_raw?: string;
  /** HS5: the URL's origin and why CLIO accepted it. */
  origin?: string;
  origin_trust?: WireValue<'configured' | 'plugin_origin' | 'plugin_loopback'>;
  plugin?: string;
  /** The plugin's display name, when it declares one. */
  plugin_title?: string;
  server?: string;
  expires_at?: string;
  input_key?: string;
  permission_id?: string;
  execution?: { computer: string; cwd: string };
  access?: {
    folders: string[];
    computer: string;
    workspace_id: string;
    operation: string;
    command: string;
    paths: string[];
    cwd: string;
    reason: string;
    access: 'read' | 'read_write';
    scope: 'workspace';
  };
  tool_call?: { tool_name?: string; input?: unknown };
  /** The run_code script a nested call's question was asked from. */
  script?: { call_id: string; code: string };
  /**
   * One question for a server's view-only tools while a person acts on its surface; or,
   * with `lasting`, a question whose allow is kept beyond the call (worded Allow, not once).
   */
  consent?: {
    scope: string;
    lasting?: boolean;
    place?: string;
    place_title?: string;
    server_title?: string;
    /** For a plugin's own access: no `sandbox` holds its code, or only the `network` is open. */
    lacks?: string;
    [key: string]: unknown;
  };
  /** Why it is asked, as a code, where that is not the call itself. */
  reason?: string;
  /** What plugins' behaviors ask about the call, and what they changed of it. */
  hook?: BehaviorQuestion;
  /** The plugin's tool that runs under the name of another. */
  replaced_by?: { plugin: string; tool: string };
  /** How many other conversations show the same question; one answer is for all of them. */
  also_asked?: number;
  /** The plugin's page the person used, when that made the call. */
  asked_by?: CallingPage;
  revision?: number;
  server_id?: string;
  awaiting_question?: boolean;
  plan_exit?: {
    artifact_ref?: {
      artifact_id?: string;
      saved?: boolean;
      workspace_id?: string;
      version?: number;
      sha256?: string;
    };
    summary?: string;
    /** The agent's posture hint (auto, interactive, exit_only); shown, never preselected. */
    recommended_mode?: string;
    /** The approve option the card preselects: the session's approval mode before planning. */
    default_option?: string;
    risk_notes?: string;
    plan_file?: string;
    plan_content?: string;
    plan_content_status?: WireValue<'complete' | 'truncated' | 'unavailable'>;
    plan_content_error?: string;
    plan_content_chars?: number;
    plan_content_included_chars?: number;
  };
  [key: string]: unknown;
}

/** One server-projected interaction awaiting a response from an attended session. */
export interface PendingInteraction {
  id: string;
  kind: PendingInteractionKind;
  owner_session_id: string;
  attended_session_id: string;
  task_id?: string;
  status: WireValue<'pending' | 'answered' | 'denied' | 'cancelled' | 'expired'>;
  title: string;
  prompt?: string;
  requires_human_response?: boolean;
  audience?: WireValue<'human' | 'agent'>;
  routing_state?: WireValue<'elicitation_routed_to_agent' | 'agent_elicitation_fallback_to_human'>;
  fallback_detail?: string;
  answered_by?: WireValue<'human' | 'agent' | 'unattended'>;
  source: PendingInteractionSource;
  created_at: string;
  payload?: PendingInteractionPayload;
  actions?: string[];
}

/** The A2UI message identity a response is answering, for the server's own correlation. */
export interface PendingInteractionCorrelation {
  run_id?: string;
  message_id?: string;
  part_id?: string;
}

/** Forward-compatible body accepted by the unified interaction response route. */
export interface PendingInteractionResponse {
  action?: string;
  answer?: string;
  selected_options?: string[];
  /**
   * A `connector_setup` card's rows (CN5); a secret is sent once and never echoed. The
   * agent-load card (`agent_needs`) sends them by connector id: `{id: {key: value}}`.
   */
  values?: Record<string, string | null> | Record<string, Record<string, string | null>>;
  metadata?: Record<string, unknown>;
  message?: unknown;
  correlation?: PendingInteractionCorrelation;
}
