export interface PromptDefinition {
  id: string;
  title: string;
  description?: string;
  default_profile?: string;
  profiles: Record<string, PromptProfileDefinition>;
  scope: string;
  source_path?: string;
  enabled: boolean;
  validation_errors: string[];
  metadata: Record<string, unknown>;
}

export interface PromptProfileDefinition {
  name: string;
  text: string;
  scope: string;
  source_path?: string;
  provider?: string;
  model?: string;
  checksum?: string;
  metadata: Record<string, unknown>;
}

export interface ResolvedPromptDefinition {
  id: string;
  profile: string;
  text: string;
  title: string;
  description?: string;
  scope: string;
  source_path?: string;
  provider?: string;
  model?: string;
  checksum?: string;
  fallback_profile?: string;
  validation_errors: string[];
  metadata: Record<string, unknown>;
}

/** What a command row runs: a core handler, a command file, a skill or an MCP prompt. */
export type CommandKind = 'builtin' | 'command' | 'skill' | 'mcp_prompt' | 'unknown';

/**
 * One row of a session's command table. `id` is the name to type: the bare name,
 * or the qualified one when the bare name is ambiguous. `disabled_reason` is a
 * typed code (`command_shadowed`, `command_name_reserved`, ...) and
 * `disabled_detail` its sentence.
 */
export interface CommandDefinition {
  id: string;
  kind: CommandKind;
  name: string;
  qualified_id: string;
  title: string;
  description?: string;
  source: string;
  plugin: string;
  /** The subfolder a command file sits in, or the MCP server of a prompt. */
  label: string;
  status: string;
  enabled: boolean;
  disabled_reason?: string;
  disabled_detail?: string;
  shadowed_by?: string;
  ambiguous?: boolean;
  unsupported_fields: string[];
  aliases: string[];
  /** The subagent a command file summons. */
  agent?: string;
  /** The declared workflow a command file summons. */
  workflow?: string;
  argument_hint?: string;
  arguments: unknown[];
  metadata: Record<string, unknown>;
}

/** What a command answered, by its `type` on the wire. */
export const CommandResultType = {
  /** Text for the message box, kept nowhere else. */
  draft: 'draft',
  /** Text shown as a message of the conversation, which the service also keeps. */
  systemMessage: 'system_message',
  /** It started a turn: the person's message is in the conversation. */
  turn: 'turn',
  /** A plugin's behavior refused the message it would have sent. */
  refused: 'refused',
  /** It ran and has nothing to say. */
  done: 'done',
} as const;

export type CommandResult =
  | { type: typeof CommandResultType.draft; text: string }
  | { type: typeof CommandResultType.systemMessage; text: string }
  | { type: typeof CommandResultType.turn }
  | { type: typeof CommandResultType.refused; reason: string; message: string; behavior: string }
  | { type: typeof CommandResultType.done };

/** What a person can `@`-summon in a conversation. */
export interface SummonTargets {
  subagents: { id: string; plugin: string; description: string }[];
  servers: {
    name: string;
    plugin: string;
    description: string;
    deferred: boolean;
    tools: number | null;
  }[];
  /** Declared workflows (`ai.iowarp.clio/workflows/*.json`) and the inputs they take. */
  workflows?: {
    id: string;
    plugin: string;
    description: string;
    inputs: { name: string; description: string; required: boolean }[];
  }[];
  flows?: { id: string; plugin: string; description: string }[];
  /** Plugins and connectors the person has that this conversation does not carry yet. */
  plugins?: { id: string; name: string; kind: string; description: string }[];
  /** Names that exist but cannot be summoned here; they are in none of the lists above. */
  unavailable?: UnavailableSummonTargets[];
}

/** One kind's names that this conversation cannot summon, and why. */
export interface UnavailableSummonTargets {
  target_kind: string;
  targets: string[];
  /** Typed: `tool_not_in_conversation`, `conversation_with_peer`, … */
  reason: string;
  /** The server's sentence for the person: why, and what to do about it. */
  message: string;
  /** The call that is missing, and the installed plugins that bring it. */
  tool: string;
  plugins: string[];
}
