import { z } from 'zod';
import {
  connectorCheckFields,
  connectorUnavailableSchema,
  structuredErrorSchema,
} from './connector-domain.js';
import { forwardCompatibleEnum } from './schema-utils.js';

/**
 * Plugins, packs, agents and their resolution.
 *
 * An agent is a flow, an identity and a set of plugins. A pack is a plugin
 * whose content is only membership in other plugins. A user agent is a parent
 * agent plus a delta (plugins added and removed), never a flattened list. A
 * session pins one resolution of its agent; the + menu changes the session's
 * delta, and the server pins the new resolution.
 */

const strings = z.array(z.string()).default([]);

export const pluginDiagnosticSchema = z
  .object({
    severity: forwardCompatibleEnum(['error', 'warning', 'info']).default('error'),
    code: z.string().default(''),
    message: z.string().default(''),
    plugin: z.string().nullish(),
  })
  .passthrough();

export type PluginDiagnostic = z.infer<typeof pluginDiagnosticSchema>;

const diagnostics = z.array(pluginDiagnosticSchema).default([]);

/** One installed plugin or pack, as the + menu lists it (`GET /v1/plugins`). */
/** The connector a plugin row follows, as `GET /v1/plugins` names it. */
export const pluginConnectorSchema = z
  .object({
    id: z.string(),
    name: z.string().default(''),
    logo_url: z
      .string()
      .nullish()
      .transform((value) => value ?? null),
    /** The logo on a dark theme, when it differs (`?theme=dark`); null: `logo_url` on every theme. */
    logo_dark_url: z
      .string()
      .nullish()
      .transform((value) => value ?? null),
    enabled: z.boolean().default(false),
    status: z.string().default('unknown'),
    needs: z.array(z.string()).default([]),
    reason: z
      .string()
      .nullish()
      .transform((value) => value ?? null),
    error: structuredErrorSchema.nullish().transform((value) => value ?? null),
    tool_count: z
      .number()
      .int()
      .nullish()
      .transform((value) => value ?? null),
    /** Set when the followed connector cannot run on this computer. */
    unavailable: connectorUnavailableSchema
      .nullish()
      .catch(undefined)
      .transform((value) => value ?? null),
    ...connectorCheckFields,
  })
  .passthrough();

export type PluginConnector = z.infer<typeof pluginConnectorSchema>;

export const pluginUnavailableSchema = z.object({
  reason: z.string(),
  message: z.string(),
  fix: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type PluginUnavailable = z.infer<typeof pluginUnavailableSchema>;

/** One external agent a plugin brings; `/v1/external-agents` lists the rest of it. */
export const pluginPeerSchema = z
  .object({
    id: z.string(),
    protocol: z.string(),
    title: z.string().default(''),
    unavailable: pluginUnavailableSchema.nullish().transform((value) => value ?? null),
  })
  .passthrough();

export const pluginEntrySchema = z.object({
  id: z.string(),
  ref: z.string(),
  title: z.string().default(''),
  version: z.string().default(''),
  description: z.string().default(''),
  kind: forwardCompatibleEnum(['plugin', 'pack']).default('plugin'),
  format: z.string().default(''),
  marketplace: z.string().default(''),
  platforms: strings,
  requires: strings,
  members: strings,
  tools: strings,
  skills: strings,
  mcp_servers: strings,
  subagents: strings,
  flows: strings,
  hooks: strings,
  commands: strings,
  catalogs: strings,
  fragments: strings,
  trusted: z.boolean().default(false),
  pending_trust: z.boolean().default(false),
  /**
   * Of one of the person's plugin files that runs: its file holds another version. `set_aside`:
   * they said no to it or went back from it, and are not asked again.
   */
  waiting: z
    .object({ version: z.string().default(''), set_aside: z.boolean().default(false) })
    .nullish()
    .transform((value) => value ?? null),
  /**
   * The connector this plugin follows (CN9): a conversation adds it while that
   * connector is on. Empty when it follows none.
   */
  follows: z
    .string()
    .nullish()
    .transform((value) => value ?? ''),
  /** The followed connector as a picker shows it: logo, name, whether it is on, its state. */
  connector: pluginConnectorSchema.nullish().transform((value) => value ?? null),
  /** The external agents (ACP or A2A) it brings, each with why it cannot be used, if so. */
  peers: z.array(pluginPeerSchema).default([]),
  /** Structured platform/runtime unavailability reason surfaced on hover. */
  unavailable: pluginUnavailableSchema.nullish().transform((value) => value ?? null),
  diagnostics,
});

export type PluginEntry = z.infer<typeof pluginEntrySchema>;

/** Read-only source inspection of one exact installed or pending catalog entry. */
export const pluginInspectionSchema = z.object({
  plugin: pluginEntrySchema,
  skill: z.string().default(''),
  files: z.array(
    z.object({
      path: z.string(),
      text: z.string(),
      bytes: z.number(),
      truncated: z.boolean(),
      sha256: z.string(),
      error: z.string(),
    }),
  ),
  incomplete: z.boolean(),
  reason: z.string(),
});
export type PluginInspection = z.infer<typeof pluginInspectionSchema>;

/** Why the default marketplace could not be installed; other marketplaces still work. */
export const marketplaceErrorSchema = z
  .object({ reason: z.string().default(''), source: z.string().default(''), message: z.string() })
  .passthrough();

export const pluginCatalogSchema = z.object({
  plugins: z.array(pluginEntrySchema).default([]),
  default_marketplace_error: marketplaceErrorSchema.nullish().transform((value) => value ?? null),
});

export type PluginCatalog = z.infer<typeof pluginCatalogSchema>;

/** One more boot install of the default marketplace: `ready`, or the same error the catalog carries. */
export const defaultMarketplaceRetrySchema = z.object({
  ready: z.boolean(),
  default_marketplace_error: marketplaceErrorSchema.nullish().transform((value) => value ?? null),
});

export type DefaultMarketplaceRetry = z.infer<typeof defaultMarketplaceRetrySchema>;

/** An installed marketplace: a source of plugins and agents, trusted or awaiting trust. */
export const pluginMarketplaceSchema = z.object({
  name: z.string(),
  source: z.string().default(''),
  ref: z.string().default(''),
  pinned: z.boolean().default(false),
  commit: z.string().default(''),
  floor_commit: z.string().default(''),
  min_clio_version: z.string().default(''),
  format: z.string().default(''),
  trusted: z.boolean().default(false),
  agents_pending_trust: z.boolean().default(false),
  trust_reason: z.string().default(''),
  default: z.boolean().default(false),
  parent: z.string().default(''),
  installed_at: z.string().default(''),
  diagnostics,
});

export type PluginMarketplace = z.infer<typeof pluginMarketplaceSchema>;

/** Per-marketplace result of an async update check (`GET /v1/plugins/marketplaces/updates`). */
export const marketplaceUpdateStatusSchema = z
  .object({
    name: z.string(),
    source: z.string().default(''),
    ref: z.string().default(''),
    pinned: z.boolean().default(false),
    installed_commit: z.string().default(''),
    latest_commit: z.string().default(''),
    remote_commit: z.string().default(''),
    candidate_commit: z.string().default(''),
    status: forwardCompatibleEnum([
      'up_to_date',
      'update_available',
      'incompatible',
      'pinned',
      'local',
      'error',
    ]).default('up_to_date'),
    update_available: z.boolean().default(false),
    min_clio_version: z.string().default(''),
    required_clio_version: z.string().default(''),
    compatible_commit: z.string().default(''),
    reason: z.string().default(''),
    error: z.string().default(''),
    message: z.string().default(''),
  })
  .passthrough();

export type MarketplaceUpdateStatus = z.infer<typeof marketplaceUpdateStatusSchema>;

export const marketplaceUpdatesResponseSchema = z.object({
  clio_version: z.string().default(''),
  checked_at: z.string().default(''),
  updates_available: z.number().int().default(0),
  marketplaces: z.array(marketplaceUpdateStatusSchema).default([]),
});

export type MarketplaceUpdatesResponse = z.infer<typeof marketplaceUpdatesResponseSchema>;

/** What an install, update or trust step applied, and what still waits for trust. */
export const marketplaceSummarySchema = z
  .object({
    marketplace: z.string(),
    format: z.string().default(''),
    trusted: z.boolean().default(false),
    plugins: strings,
    pending_trust: strings,
    agents: strings,
    diagnostics,
    updated: z.boolean().optional(),
    /** The marketplace already matched its source; nothing was applied. */
    up_to_date: z.boolean().optional(),
    /** Pinned to its installed commit; an update reinstalls that same commit. */
    pinned: z.boolean().optional(),
    commit: z.string().optional(),
    remote_commit: z.string().optional(),
    held_reason: z.string().optional(),
    required_clio_version: z.string().optional(),
    clio_version: z.string().optional(),
    message: z.string().optional(),
  })
  .passthrough();

export type MarketplaceSummary = z.infer<typeof marketplaceSummarySchema>;

export const pluginCheckTargetSchema = z.object({
  kind: z.string(),
  id: z.string(),
  ok: z.boolean(),
  diagnostics,
});

/** `plugin check`: the install resolver's verdict on a marketplace or folder. */
export const pluginCheckReportSchema = z.object({
  source: z.string().default(''),
  ok: z.boolean(),
  targets: z.array(pluginCheckTargetSchema).default([]),
  diagnostics,
  text: z.string().default(''),
});

export type PluginCheckReport = z.infer<typeof pluginCheckReportSchema>;

export const agentDeltaSchema = z.object({ add: strings, remove: strings });

export type AgentDelta = z.infer<typeof agentDeltaSchema>;

export const emptyAgentDelta: AgentDelta = { add: [], remove: [] };

const flowSelectionSchema = z
  .object({ id: z.string(), options: z.record(z.string(), z.unknown()).default({}) })
  .passthrough();

/** An installed agent (`GET /v1/agents`); a user agent carries its parent and delta. */
export const agentEntrySchema = z.object({
  ref: z.string(),
  id: z.string(),
  name: z.string().default(''),
  description: z.string().default(''),
  role: z.string().default(''),
  version: z.string().default(''),
  marketplace: z.string().default(''),
  flow: flowSelectionSchema.nullish(),
  plugins: z
    .array(z.object({ ref: z.string(), layer: z.string().default('') }).passthrough())
    .default([]),
  spec_checksum: z.string().default(''),
  kind: forwardCompatibleEnum(['agent', 'user']).default('agent'),
  extends: z.string().optional(),
  delta: agentDeltaSchema.optional(),
});

export type AgentEntry = z.infer<typeof agentEntrySchema>;

/** Host locations and portable definitions of the person's private collection. */
export const localLibrarySchema = z.object({
  root: z.string(),
  agents_directory: z.string(),
  plugins_directory: z.string(),
  agents: z.array(
    z.object({
      ref: z.string(),
      path: z.string(),
      definition: z.object({
        id: z.string(),
        name: z.string(),
        description: z.string(),
        extends: z.string(),
        add: strings,
        remove: strings,
      }),
    }),
  ),
});
export type LocalLibrary = z.infer<typeof localLibrarySchema>;

/** The last publication of the private collection to GitHub. */
export const localPublicationSchema = z.object({
  repository: z.string(),
  url: z.string(),
  branch: z.string(),
  commit: z.string(),
  published_at: z.string(),
  private: z.boolean(),
});
export type LocalPublication = z.infer<typeof localPublicationSchema>;

/** Whether this host can publish to GitHub, and what it published last. */
export const localPublishStatusSchema = z.object({
  github: z.object({
    signed_in: z.boolean(),
    account_name: z.string(),
    account_url: z.string(),
  }),
  last: localPublicationSchema.passthrough().nullable(),
  empty: z.boolean(),
  changed_since: z.boolean(),
});
export type LocalPublishStatus = z.infer<typeof localPublishStatusSchema>;

/** One publication: the commit made, or that the repository already matched. */
export const localPublishResultSchema = localPublicationSchema.extend({
  up_to_date: z.boolean(),
  written: z.array(z.string()),
  removed: z.array(z.string()),
  commit_url: z.string(),
});
export type LocalPublishResult = z.infer<typeof localPublishResultSchema>;

/** One finding from standalone and public-marketplace CI validation. */
export const marketplaceSubmissionIssueSchema = z.object({
  code: z.string(),
  severity: forwardCompatibleEnum(['error', 'warning']).default('error'),
  path: z.string().default(''),
  message: z.string(),
});
export type MarketplaceSubmissionIssue = z.infer<typeof marketplaceSubmissionIssueSchema>;

/** Standalone & public-marketplace validation verdict for a private plugin. */
export const marketplaceValidationSchema = z.object({
  ok: z.boolean(),
  errors: z.array(marketplaceSubmissionIssueSchema).default([]),
  warnings: z.array(marketplaceSubmissionIssueSchema).default([]),
  own_skills: strings,
  declared_requires: strings,
  missing_skills: strings,
});
export type MarketplaceValidation = z.infer<typeof marketplaceValidationSchema>;

/** Persisted pull request record for a public-marketplace submission. */
export const marketplaceSubmissionRecordSchema = z
  .object({
    plugin: z.string(),
    version: z.string().default(''),
    target_repo: z.string(),
    base_branch: z.string(),
    fork_repo: z.string(),
    head_branch: z.string(),
    commit: z.string().default(''),
    pr_number: z.number().int(),
    pr_url: z.string(),
    title: z.string().default(''),
    state: forwardCompatibleEnum(['open', 'closed', 'merged']).default('open'),
    merged: z.boolean().default(false),
    draft: z.boolean().default(false),
    submitted_by: z.string().default(''),
    submitted_at: z.string().default(''),
    refreshed_at: z.string().optional(),
    refresh_error: z.string().optional(),
  })
  .passthrough();
export type MarketplaceSubmissionRecord = z.infer<typeof marketplaceSubmissionRecordSchema>;

/** Readiness, validation, drafted PR and live PR state for submitting a private plugin. */
export const marketplaceSubmissionStatusSchema = z.object({
  plugin: z.object({
    name: z.string(),
    ref: z.string(),
    version: z.string().default(''),
    description: z.string().default(''),
  }),
  target_repo: z.string(),
  target_branch: z.string(),
  github: z.object({
    signed_in: z.boolean(),
    account_name: z.string(),
    account_url: z.string(),
  }),
  validation: marketplaceValidationSchema,
  name_available: z.boolean().nullable(),
  name_check_error: z.string().default(''),
  draft: z.object({
    title: z.string(),
    body: z.string(),
  }),
  submission: marketplaceSubmissionRecordSchema.nullable(),
});
export type MarketplaceSubmissionStatus = z.infer<typeof marketplaceSubmissionStatusSchema>;

/** Result of opening a public-marketplace pull request for a private plugin. */
export const marketplaceSubmissionResultSchema = z.object({
  submission: marketplaceSubmissionRecordSchema,
  validation: marketplaceValidationSchema,
});
export type MarketplaceSubmissionResult = z.infer<typeof marketplaceSubmissionResultSchema>;

/**
 * Where an active plugin came from: `core` (every agent), `agent` (an agent
 * layer such as standard or science, named by `via`), `pack` (a member of the
 * pack named by `via`), `required` (a hard requirement of `via`) or `user`.
 */
export const pluginProvenanceSchema = z.object({
  source: forwardCompatibleEnum(['core', 'agent', 'mode', 'pack', 'required', 'user', 'connector']),
  via: z.string().default(''),
  label: z.string().default(''),
});

export type PluginProvenance = z.infer<typeof pluginProvenanceSchema>;

export const resolvedPluginSchema = z.object({
  id: z.string(),
  title: z.string().default(''),
  version: z.string().default(''),
  kind: forwardCompatibleEnum(['plugin', 'pack']).default('plugin'),
  marketplace: z.string().default(''),
  description: z.string().default(''),
  provenance: pluginProvenanceSchema,
  requires: strings,
  members: strings,
  removable: z.boolean().default(true),
  /** The connector this plugin follows ("" for none) and how a list names it. */
  follows: z
    .string()
    .nullish()
    .transform((value) => value ?? ''),
  connector: z
    .object({
      id: z.string(),
      name: z.string().default(''),
      logo_url: z
        .string()
        .nullish()
        .transform((value) => value ?? null),
      logo_dark_url: z
        .string()
        .nullish()
        .transform((value) => value ?? null),
    })
    .nullish()
    .transform((value) => value ?? null),
});

export type ResolvedPlugin = z.infer<typeof resolvedPluginSchema>;

export const removedPluginSchema = z.object({
  id: z.string(),
  reason: z.string().default(''),
  because: z.string().default(''),
});

export type RemovedPlugin = z.infer<typeof removedPluginSchema>;

const contributionSchema = z
  .object({
    id: z.string(),
    plugin: z.string().default(''),
    description: z.string().default(''),
    /** A flow's railroad as its author drew it; empty for other contributions. */
    shape: z.string().optional(),
  })
  .passthrough();

export const resolvedToolSchema = z
  .object({
    name: z.string(),
    plugin: z.string().default(''),
    description: z.string().default(''),
    /** Declared deferred: named in the prompt, its schema loaded with search_tools. */
    defer: z.boolean().nullable().optional(),
  })
  .passthrough();

export const promptFragmentSchema = z.object({
  id: z.string(),
  plugin: z.string().default(''),
  section: z.string().default(''),
  text: z.string().default(''),
  tokens: z.number().nonnegative().optional(),
});

export type PromptFragment = z.infer<typeof promptFragmentSchema>;

export const promptSectionSchema = z.object({
  section: z.string(),
  fragments: z.array(promptFragmentSchema).default([]),
});

export type PromptSection = z.infer<typeof promptSectionSchema>;

/** The resolution's agent identity (a user agent names its parent in `parent`). */
export const resolvedAgentSchema = z
  .object({
    ref: z.string(),
    id: z.string(),
    name: z.string().default(''),
    role: z.string().default(''),
    description: z.string().default(''),
    version: z.string().default(''),
    marketplace: z.string().default(''),
    parent: z.string().default(''),
    kind: forwardCompatibleEnum(['agent', 'user']).default('agent'),
  })
  .passthrough();

/** Stage 2 of resolution: the plugin set with provenance and the composed main prompt. */
export const agentResolutionSchema = z.object({
  agent: resolvedAgentSchema,
  plugins: z.array(resolvedPluginSchema).default([]),
  removed: z.array(removedPluginSchema).default([]),
  tools: z.array(resolvedToolSchema).default([]),
  skills: z.array(contributionSchema).default([]),
  subagents: z.array(contributionSchema).default([]),
  flows: z.array(contributionSchema).default([]),
  hooks: z.array(contributionSchema).default([]),
  commands: z.array(contributionSchema).default([]),
  catalogs: z.array(contributionSchema).default([]),
  mcp_servers: z
    .record(z.string(), z.object({ plugin: z.string().default('') }).passthrough())
    .default({}),
  prompt: z
    .object({
      text: z.string().optional(),
      sections: z.array(promptSectionSchema).default([]),
      digest: z.string().default(''),
      warnings: strings,
    })
    .default({}),
  delta: agentDeltaSchema.default(emptyAgentDelta),
  diagnostics,
  digest: z.string().default(''),
});

export type AgentResolution = z.infer<typeof agentResolutionSchema>;

/**
 * How a plugin change reaches the model (`PATCH /v1/sessions/{sid}/agent`
 * `apply`). The system prompt and tool list lead the provider's prompt cache,
 * so any change invalidates it:
 *
 * - `now`: the next call carries the new prompt and tools and rebuilds the cache.
 * - `compact`: the session is compacted now and the change goes in with it.
 * - `note`: the prompt keeps what the model already has; each turn carries a
 *   `plugin_change` injection until the next compaction settles it.
 */
export const pluginChangeApplyModes = ['now', 'compact', 'note'] as const;

export type PluginChangeApply = (typeof pluginChangeApplyModes)[number];

/** The injection source of the note that tells the model about a plugin change. */
export const PLUGIN_CHANGE_INJECTION_SOURCE = 'plugin_change';

/**
 * What the model's cached prompt is built from, next to the pinned resolution.
 * `pending` while a change applied as a note has not joined the prompt.
 */
export const promptBasisSchema = z.object({
  digest: z.string().default(''),
  pending: z.boolean().default(false),
  /** Plugins the resolution has and the prompt does not (announced by the note). */
  added: strings,
  /** Plugins the prompt still carries that the resolution dropped. */
  removed: strings,
  skills_now: strings,
  tools_unlisted: strings,
  tools_still_listed: strings,
});

export type PromptBasis = z.infer<typeof promptBasisSchema>;

/** The error envelope a route returns: `{error: {error, message, ...}}`. */
const errorEnvelopeSchema = z
  .object({
    error: z
      .object({ error: z.string().default(''), message: z.string().default('') })
      .passthrough(),
  })
  .passthrough();

/** `apply: "compact"`: the compaction that ran with the change, or why it did not. */
export const pluginChangeCompactionSchema = z
  .object({
    compacted: z.boolean().default(false),
    /** A typed skip (nothing to compact): the change applied at once. */
    reason: z.string().optional(),
    /** One entry per compacted scope. */
    compactions: z.array(z.unknown()).optional(),
    /** The compaction failed: the change stays held as a note. */
    error: errorEnvelopeSchema.optional(),
  })
  .passthrough();

export type PluginChangeCompaction = z.infer<typeof pluginChangeCompactionSchema>;

/** The readable reason a change's compaction failed, from its error envelope. */
export function pluginChangeCompactionError(
  compaction: PluginChangeCompaction | undefined,
): string | undefined {
  const error = compaction?.error?.error;
  if (!error) return undefined;
  return error.message || error.error || 'The service did not report a reason.';
}

/** `GET|PATCH /v1/sessions/{sid}/agent`: the session's pinned resolution and live delta. */
export const sessionAgentSchema = z.object({
  session_id: z.string(),
  delta: agentDeltaSchema.default(emptyAgentDelta),
  subagent: z.boolean().default(false),
  resolution: agentResolutionSchema,
  prompt_basis: promptBasisSchema.default({}),
  /** Only on a `PATCH` with `apply: "compact"`. */
  compaction: pluginChangeCompactionSchema.optional(),
});

export type SessionAgent = z.infer<typeof sessionAgentSchema>;

/** The cascade preview for removing one plugin: everything that leaves with it. */
export const removalPreviewSchema = z.object({
  plugin: z.string(),
  removes: z
    .array(
      z.object({
        id: z.string(),
        reason: z
          .object({ reason: z.string().default(''), because: z.string().default('') })
          .passthrough(),
      }),
    )
    .default([]),
  tools_removed: strings,
});

export type RemovalPreview = z.infer<typeof removalPreviewSchema>;

/** The agent a session runs, from the pin carried in its metadata. */
/**
 * The flow a session runs as its own work (a session a script created with `flow`):
 * its id and options, or `null`. A flow started from another conversation (`run_flow`,
 * a workflow step) carries its input and depth, and shows on the starter's card instead.
 */
export function sessionOwnFlow(
  session: { metadata?: Record<string, unknown> } | undefined,
): { id: string; options: Record<string, unknown> } | null {
  const flow = session?.metadata?.agent_flow;
  if (!flow || typeof flow !== 'object') return null;
  const record = flow as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id || 'input' in record || 'depth' in record)
    return null;
  const options = record.options && typeof record.options === 'object' ? record.options : {};
  return { id: record.id, options: options as Record<string, unknown> };
}

export function sessionAgentRef(session: { metadata?: Record<string, unknown> } | undefined) {
  const value = session?.metadata?.agent_ref;
  return typeof value === 'string' ? value : '';
}

/**
 * Whether the service composes agents from plugins (`x_clio_agent_plugins`):
 * the plugin catalog, agents, user agents and the session agent routes.
 */
export function agentPluginsSupported(capabilities: Record<string, unknown> | undefined): boolean {
  return capabilities?.x_clio_agent_plugins === true;
}

/**
 * The plugin id a delta reference names: `<id>`, `<id>@<range>` or
 * `<marketplace>/<id>[@<range>]` (the `ref` /v1/plugins advertises).
 */
export function pluginReferenceId(reference: string): string {
  const name = reference.split('@', 1)[0]!.trim();
  return name.slice(name.lastIndexOf('/') + 1);
}

/**
 * Apply one + menu change to a delta. References compare by plugin id, as the
 * server applies them. Adding a plugin the delta removed restores it; removing
 * a plugin the delta added drops the addition; adding a plugin again replaces
 * the earlier reference (another marketplace or version range).
 */
export function deltaWith(
  delta: AgentDelta,
  change: { add: string } | { remove: string },
): AgentDelta {
  const same = (id: string) => (reference: string) => pluginReferenceId(reference) === id;
  if ('add' in change) {
    const id = pluginReferenceId(change.add);
    if (delta.remove.some(same(id))) {
      return { add: delta.add, remove: delta.remove.filter((reference) => !same(id)(reference)) };
    }
    return {
      add: [...delta.add.filter((reference) => !same(id)(reference)), change.add],
      remove: delta.remove,
    };
  }
  const id = pluginReferenceId(change.remove);
  if (delta.add.some(same(id))) {
    return { add: delta.add.filter((reference) => !same(id)(reference)), remove: delta.remove };
  }
  return delta.remove.some(same(id))
    ? delta
    : { ...delta, remove: [...delta.remove, change.remove] };
}
