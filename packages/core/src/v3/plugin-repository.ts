import { z } from 'zod';
import {
  agentEntrySchema,
  localLibrarySchema,
  localPublishResultSchema,
  localPublishStatusSchema,
  marketplaceSubmissionResultSchema,
  marketplaceSubmissionStatusSchema,
  type LocalLibrary,
  type LocalPublishResult,
  type LocalPublishStatus,
  type MarketplaceSubmissionResult,
  type MarketplaceSubmissionStatus,
  agentResolutionSchema,
  defaultMarketplaceRetrySchema,
  type DefaultMarketplaceRetry,
  marketplaceSummarySchema,
  marketplaceUpdatesResponseSchema,
  pluginCatalogSchema,
  pluginInspectionSchema,
  pluginCheckReportSchema,
  pluginMarketplaceSchema,
  removalPreviewSchema,
  sessionAgentSchema,
  type AgentDelta,
  type AgentEntry,
  type AgentResolution,
  type MarketplaceSummary,
  type MarketplaceUpdatesResponse,
  type PluginCatalog,
  type PluginInspection,
  type PluginCheckReport,
  type PluginMarketplace,
  type RemovalPreview,
  type PluginChangeApply,
  type SessionAgent,
} from './plugin-domain.js';
import {
  pluginApprovalsSchema,
  pluginSignInsSchema,
  type PluginApprovals,
  type PluginSignIns,
} from './plugin-card-contract.js';
import {
  openPluginQuestionSchema,
  pluginConversationsSchema,
  pluginFileSchema,
  pluginFileChangesSchema,
  pluginFilesSchema,
  pluginReviewStartedSchema,
  type OpenPluginQuestion,
  type PluginConversation,
  type PluginFile,
  type PluginScopeChange,
  type PluginFileChanges,
  type PluginQuestionReview,
} from './plugin-question-contract.js';
import type { ViewEngine } from './plugin-view-contract.js';
import { pluginReviewSchema, type PluginReview } from './plugin-review-schemas.js';
import {
  newSessionSettingsSchema,
  sessionSettingsSchema,
  type NewSessionSettings,
  type SessionSettings,
  type SessionSettingsPatch,
} from './session-settings-domain.js';
import { SessionObservabilityRepository } from './session-observability-repository.js';
import {
  toolSettingsSchema,
  type ToolRule,
  type ToolSettings,
  type ToolSettingsUpdate,
} from './tool-settings-schemas.js';

const PLUGIN_REVIEW_PATH = /^\/v1\/plugins\/[^/?#]+\/review$/u;

const signInsPath = (marketplace: string, plugin: string) =>
  `/v1/plugins/${encodeURIComponent(marketplace)}/${encodeURIComponent(plugin)}/sign-ins`;

const PLUGIN_CHANGES_PATH = /^\/v1\/plugins\/mine\/changes\?ref=[^#]+$/u;

const questionPath = (questionId: string) =>
  `/v1/plugins/questions/${encodeURIComponent(questionId)}`;

/** One plugin file; `workspace_id` for one of a project. */
export interface PluginFileAddress {
  ref: string;
  workspace_id?: string;
}

const engineQuery = ({ name, version }: ViewEngine, more: Record<string, string> = {}) =>
  new URLSearchParams({ engine: name, engine_version: version, ...more });

const registrySchema = z.object({
  servers: z.array(
    z.object({
      server: z.object({
        name: z.string(),
        title: z.string().optional(),
        description: z.string(),
        version: z.string(),
        repository: z.object({ url: z.string() }).optional(),
        remotes: z.array(z.object({ type: z.string(), url: z.string() })).default([]),
        packages: z
          .array(
            z.object({
              registryType: z.string(),
              identifier: z.string(),
              version: z.string().optional(),
            }),
          )
          .default([]),
      }),
    }),
  ),
  next_cursor: z.string(),
});
export type McpRegistryPage = z.infer<typeof registrySchema>;
export interface LocalExtensionInput {
  name: string;
  description?: string;
  skill?: string;
  requires?: string[];
  connections?: Record<string, string>;
  files?: Record<string, string>;
}

/** Plugins, marketplaces, agents, user agents and the session's pinned agent. */
export class PluginRepository extends SessionObservabilityRepository {
  /** Read local source locations without installing or publishing a marketplace. */
  public localLibrary(signal?: AbortSignal): Promise<LocalLibrary> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/plugins/local',
      signal,
      decode: (value) => localLibrarySchema.parse(value),
    });
  }
  public discoverMcp(search: string, cursor = '', signal?: AbortSignal): Promise<McpRegistryPage> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/extensions/mcp-registry?${new URLSearchParams({ search, cursor })}`,
      signal,
      decode: (value) => registrySchema.parse(value),
    });
  }
  public createLocalExtension(body: LocalExtensionInput): Promise<MarketplaceSummary> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/plugins/local',
      body,
      decode: (value) => marketplaceSummarySchema.parse(value),
    });
  }
  public exportLocalMarketplace(signal?: AbortSignal): Promise<Uint8Array> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/plugins/local/export',
      responseType: 'bytes',
      signal,
      decode: (value) => {
        if (!(value instanceof Uint8Array)) throw new Error('Invalid marketplace archive');
        return value;
      },
    });
  }
  /** Whether this host is signed in to GitHub and what it published last. */
  public localPublishStatus(signal?: AbortSignal): Promise<LocalPublishStatus> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/plugins/local/publish',
      signal,
      decode: (value) => localPublishStatusSchema.parse(value),
    });
  }
  /** Publish the private collection to a GitHub repository in one commit. */
  public publishLocalMarketplace(
    repository: string,
    allowPublic = false,
  ): Promise<LocalPublishResult> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/plugins/local/publish',
      body: { repository, allow_public: allowPublic },
      decode: (value) => localPublishResultSchema.parse(value),
    });
  }
  /** Validate a private plugin, draft its public-marketplace PR, and read live PR state. */
  public marketplaceSubmissionStatus(
    name: string,
    options?: { refresh?: boolean },
    signal?: AbortSignal,
  ): Promise<MarketplaceSubmissionStatus> {
    const query = options?.refresh ? '?refresh=1' : '';
    return this.transport.request({
      method: 'GET',
      path: `/v1/plugins/local/${encodeURIComponent(name)}/marketplace-submission${query}`,
      signal,
      decode: (value) => marketplaceSubmissionStatusSchema.parse(value),
    });
  }
  /** Submit a private plugin to the public marketplace as a pull request from the user's GitHub account. */
  public submitPluginToMarketplace(
    name: string,
    input: { title: string; body: string; approved: boolean },
  ): Promise<MarketplaceSubmissionResult> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/plugins/local/${encodeURIComponent(name)}/marketplace-submission`,
      body: input,
      decode: (value) => marketplaceSubmissionResultSchema.parse(value),
    });
  }
  public uploadExtension(
    name: string,
    archive: string,
    kind?: 'skill' | 'plugin',
  ): Promise<MarketplaceSummary> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/plugins/upload?${new URLSearchParams({ name, ...(kind ? { kind } : {}) })}`,
      body: { archive },
      decode: (value) => marketplaceSummarySchema.parse(value),
    });
  }
  /** One plugin's tools with their permission and I/O settings (the tools page). */
  public toolSettings(
    ref: string,
    signal?: AbortSignal,
    options?: { refresh?: boolean },
  ): Promise<ToolSettings> {
    const params = new URLSearchParams({ ref });
    if (options?.refresh) params.set('refresh', '1');
    return this.transport.request({
      method: 'GET',
      path: `/v1/settings/tools?${params}`,
      signal,
      decode: (value) => toolSettingsSchema.parse(value),
    });
  }
  /** The same page for one MCP server by name, for a server no plugin brings. */
  public serverToolSettings(
    server: string,
    signal?: AbortSignal,
    options?: { refresh?: boolean },
  ): Promise<ToolSettings> {
    const params = new URLSearchParams({ server });
    if (options?.refresh) params.set('refresh', '1');
    return this.transport.request({
      method: 'GET',
      path: `/v1/settings/tools?${params}`,
      signal,
      decode: (value) => toolSettingsSchema.parse(value),
    });
  }
  /** Save the person's permission rule and/or I/O choice for some tools. */
  public updateToolSettings(body: ToolSettingsUpdate): Promise<{ tools: string[] }> {
    return this.transport.request({
      method: 'PUT',
      path: '/v1/settings/tools',
      body,
      decode: (value) => z.object({ tools: z.array(z.string()) }).parse(value),
    });
  }
  /** Remove one of the person's saved rules for a tool. */
  public removeToolRule(tool: string, rule: ToolRule): Promise<{ removed: number }> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/settings/tools/rules/remove',
      body: {
        tool,
        scope: rule.scope,
        scope_id: rule.scope_id,
        action: rule.action,
        path_pattern: rule.path_pattern,
      },
      decode: (value) => z.object({ removed: z.number() }).parse(value),
    });
  }
  /** Inspect one exact catalog reference without executing source or changing trust. */
  public inspectPlugin(
    ref: string,
    pending = false,
    signal?: AbortSignal,
    skill?: string,
  ): Promise<PluginInspection> {
    const params = new URLSearchParams({ ref, pending: String(pending) });
    if (skill) params.set('skill', skill);
    return this.transport.request({
      method: 'GET',
      path: `/v1/plugins/inspect?${params}`,
      decode: (value) => pluginInspectionSchema.parse(value),
      signal,
    });
  }

  /** Installed plugins and packs, plus plugins whose update waits for the trust step. */
  public plugins(signal?: AbortSignal): Promise<PluginCatalog> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/plugins',
      decode: (value) => pluginCatalogSchema.parse(value),
      signal,
    });
  }

  /**
   * What a person reviews before trusting a plugin, read from its files
   * without running them. `reviewUrl` is the `review_url` a flow's trust
   * permission names (`/v1/plugins/{name}/review`); any other address is
   * refused rather than fetched.
   */
  public pluginReview(
    reviewUrl: string,
    signal?: AbortSignal,
    /** The engine this app shows pages in, and one plugin when only its card is wanted. */
    cards?: { engine: ViewEngine; plugin?: string },
  ): Promise<PluginReview> {
    if (!PLUGIN_REVIEW_PATH.test(reviewUrl)) {
      return Promise.reject(new Error(`Not a plugin review address: ${reviewUrl}`));
    }
    return this.transport.request({
      method: 'GET',
      // The service answers how well this engine keeps the pages of its plugins in.
      path: cards
        ? `${reviewUrl}?${engineQuery(cards.engine, cards.plugin ? { plugin: cards.plugin } : {})}`
        : reviewUrl,
      decode: (value) => pluginReviewSchema.parse(value),
      signal,
    });
  }

  /** An open question about a plugin as it is now, for the engine this app shows pages in. */
  public pluginQuestion(
    questionId: string,
    engine: ViewEngine,
    signal?: AbortSignal,
  ): Promise<OpenPluginQuestion> {
    return this.transport.request({
      method: 'GET',
      path: `${questionPath(questionId)}?${engineQuery(engine)}`,
      decode: (value) => openPluginQuestionSchema.parse(value),
      signal,
    });
  }

  /** Have the agent read the plugin's code and say what it does. The question stays open. */
  public reviewPluginQuestion(questionId: string): Promise<PluginQuestionReview> {
    return this.transport.request({
      method: 'POST',
      path: `${questionPath(questionId)}/review`,
      decode: (value) => pluginReviewStartedSchema.parse(value).review,
    });
  }

  /** The text of what a waiting version changes, from the `changes_url` of its question. */
  public pluginFileChanges(changesUrl: string, signal?: AbortSignal): Promise<PluginFileChanges> {
    if (!PLUGIN_CHANGES_PATH.test(changesUrl)) {
      return Promise.reject(new Error(`Not an address of a plugin's changes: ${changesUrl}`));
    }
    return this.transport.request({
      method: 'GET',
      path: changesUrl,
      decode: (value) => pluginFileChangesSchema.parse(value),
      signal,
    });
  }

  /** The person's plugin files, with what runs and what waits of each; a workspace adds its own. */
  public pluginFiles(signal?: AbortSignal, workspaceId = ''): Promise<PluginFile[]> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/plugins/mine${workspaceId ? `?${new URLSearchParams({ workspace_id: workspaceId })}` : ''}`,
      decode: (value) => pluginFilesSchema.parse(value).plugins,
      signal,
    });
  }

  /** The conversations a plugin file was added to, the newest first. */
  public pluginConversations(ref: string, signal?: AbortSignal): Promise<PluginConversation[]> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/plugins/mine/conversations?${new URLSearchParams({ ref })}`,
      decode: (value) => pluginConversationsSchema.parse(value).conversations,
      signal,
    });
  }

  /** Change where a plugin file is used. Its reference is another once its file moved. */
  public changePluginScope(change: PluginScopeChange): Promise<PluginFile> {
    return this.transport.request({
      method: 'PATCH',
      path: '/v1/plugins/mine',
      body: change,
      decode: (value) => pluginFileSchema.parse(value),
    });
  }

  /** Have the version of a plugin file that was accepted before run again. */
  public async undoPluginFile(file: PluginFileAddress): Promise<void> {
    await this.transport.request({
      method: 'POST',
      path: '/v1/plugins/mine/undo',
      body: file,
      decode: () => undefined,
    });
  }

  /** Look for newer packages of a plugin file: they wait to be accepted, like any change. */
  public async updatePluginPackages(file: PluginFileAddress): Promise<void> {
    await this.transport.request({
      method: 'POST',
      path: '/v1/plugins/mine/update-packages',
      body: file,
      decode: () => undefined,
    });
  }

  /** Take back that a plugin may reach a host. Answers the hosts that are left. */
  public withdrawPluginHost(ref: string, host: string): Promise<string[]> {
    return this.transport.request({
      method: 'DELETE',
      path: `/v1/plugins/approved-hosts?${new URLSearchParams({ ref, host })}`,
      decode: (value) =>
        z.object({ approved_hosts: z.array(z.string()) }).parse(value).approved_hosts,
    });
  }

  /**
   * Take back a host, or with `method` or `sign_in` only that at the host. Answers what the
   * plugin may still do of what the person allowed it.
   */
  public withdrawPluginApproval(
    ref: string,
    { host, method, sign_in }: { host: string; method?: string; sign_in?: string },
  ): Promise<PluginApprovals> {
    const about = { ref, host, ...(method ? { method } : {}), ...(sign_in ? { sign_in } : {}) };
    return this.transport.request({
      method: 'DELETE',
      path: `/v1/plugins/approved-hosts?${new URLSearchParams(about)}`,
      decode: (value) => pluginApprovalsSchema.parse(value),
    });
  }

  /** A plugin's sign-ins, each with its hosts and what it lacks. */
  public pluginSignIns(
    marketplace: string,
    plugin: string,
    signal?: AbortSignal,
  ): Promise<PluginSignIns> {
    return this.transport.request({
      method: 'GET',
      path: signInsPath(marketplace, plugin),
      decode: (value) => pluginSignInsSchema.parse(value),
      signal,
    });
  }

  /** Give a plugin a secret of its own; `null` makes the service forget it. */
  public setPluginSecret(
    marketplace: string,
    plugin: string,
    name: string,
    secret: string | null,
  ): Promise<PluginSignIns> {
    return this.transport.request({
      method: secret === null ? 'DELETE' : 'PUT',
      path: `${signInsPath(marketplace, plugin)}/${encodeURIComponent(name)}`,
      ...(secret === null ? {} : { body: { secret } }),
      decode: (value) => pluginSignInsSchema.parse(value),
    });
  }

  public async pluginMarketplaces(signal?: AbortSignal): Promise<PluginMarketplace[]> {
    const result = await this.transport.request({
      method: 'GET',
      path: '/v1/plugins/marketplaces',
      decode: (value) =>
        z.object({ marketplaces: z.array(pluginMarketplaceSchema).default([]) }).parse(value),
      signal,
    });
    return result.marketplaces;
  }

  /** Check git-backed marketplaces for newer commits without blocking startup. */
  public checkPluginMarketplaceUpdates(
    name?: string,
    signal?: AbortSignal,
  ): Promise<MarketplaceUpdatesResponse> {
    const query = name ? `?${new URLSearchParams({ name })}` : '';
    return this.transport.request({
      method: 'GET',
      path: `/v1/plugins/marketplaces/updates${query}`,
      decode: (value) => marketplaceUpdatesResponseSchema.parse(value),
      signal,
    });
  }

  /** Configure a marketplace's followed branch or pin lock. */
  public async configurePluginMarketplace(
    name: string,
    input: { ref?: string; pinned?: boolean },
    signal?: AbortSignal,
  ): Promise<PluginMarketplace> {
    const result = await this.transport.request({
      method: 'PATCH',
      path: `/v1/plugins/marketplaces/${encodeURIComponent(name)}`,
      body: {
        ...(input.ref !== undefined ? { ref: input.ref } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      },
      decode: (value) => z.object({ marketplace: pluginMarketplaceSchema }).parse(value),
      signal,
    });
    return result.marketplace;
  }

  /** Install a marketplace from a git URL or folder. Untrusted sources wait for {@link trustPluginMarketplace}. */
  public installPluginMarketplace(
    input: { source: string; ref?: string; commit?: string; name?: string },
    signal?: AbortSignal,
  ): Promise<MarketplaceSummary> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/plugins/marketplaces',
      body: {
        source: input.source,
        ...(input.ref ? { ref: input.ref } : {}),
        ...(input.commit ? { commit: input.commit } : {}),
        ...(input.name ? { name: input.name } : {}),
      },
      decode: (value) => marketplaceSummarySchema.parse(value),
      signal,
    });
  }

  /** The explicit trust step for a marketplace's current executable parts. */
  public trustPluginMarketplace(name: string, signal?: AbortSignal): Promise<MarketplaceSummary> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/plugins/marketplaces/${encodeURIComponent(name)}/trust`,
      decode: (value) => marketplaceSummarySchema.parse(value),
      signal,
    });
  }

  /** Run the boot install of CLIO's default marketplace again; blocks until it settles. */
  public retryDefaultMarketplace(signal?: AbortSignal): Promise<DefaultMarketplaceRetry> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/plugins/marketplaces/default/retry',
      decode: (value) => defaultMarketplaceRetrySchema.parse(value),
      signal,
    });
  }

  public updatePluginMarketplace(name: string, signal?: AbortSignal): Promise<MarketplaceSummary> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/plugins/marketplaces/${encodeURIComponent(name)}/update`,
      decode: (value) => marketplaceSummarySchema.parse(value),
      signal,
    });
  }

  public async uninstallPluginMarketplace(name: string, signal?: AbortSignal): Promise<void> {
    await this.transport.request({
      method: 'DELETE',
      path: `/v1/plugins/marketplaces/${encodeURIComponent(name)}`,
      decode: (value) => z.object({ uninstalled: z.string() }).parse(value),
      signal,
    });
  }

  /** Run the install resolver over an installed marketplace without changing anything. */
  public checkPlugins(
    input: { installed: string } | { path: string },
    signal?: AbortSignal,
  ): Promise<PluginCheckReport> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/plugins/check',
      body: input,
      decode: (value) => pluginCheckReportSchema.parse(value),
      signal,
    });
  }

  /** Installed agents and the user's saved agents. */
  public async agents(signal?: AbortSignal): Promise<AgentEntry[]> {
    const result = await this.transport.request({
      method: 'GET',
      path: '/v1/agents',
      decode: (value) => z.object({ agents: z.array(agentEntrySchema).default([]) }).parse(value),
      signal,
    });
    return result.agents;
  }

  /** Preview an agent with a delta: provenance, removals and the composed prompt. Pins nothing. */
  public resolveAgent(
    ref: string,
    delta: AgentDelta = { add: [], remove: [] },
    signal?: AbortSignal,
  ): Promise<AgentResolution> {
    const query = new URLSearchParams({ ref });
    for (const id of delta.add) query.append('add', id);
    for (const id of delta.remove) query.append('remove', id);
    return this.transport.request({
      method: 'GET',
      path: `/v1/agents/resolve?${query}`,
      decode: (value) => agentResolutionSchema.parse(value),
      signal,
    });
  }

  /** Which plugins leave with `plugin`: its dependents through hard requirements. */
  public previewPluginRemoval(
    input: { ref: string; plugin: string; delta: AgentDelta },
    signal?: AbortSignal,
  ): Promise<RemovalPreview> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/agents/preview-removal',
      body: input,
      decode: (value) => removalPreviewSchema.parse(value),
      signal,
    });
  }

  /** Save a composition as a user agent: its parent plus a delta (`user/<id>`). */
  public saveUserAgent(
    input: {
      id: string;
      extends: string;
      add: string[];
      remove: string[];
      name?: string;
      description?: string;
      create_only?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<AgentEntry> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/agents/user',
      body: input,
      decode: (value) => agentEntrySchema.parse(value),
      signal,
    });
  }

  public async deleteUserAgent(id: string, signal?: AbortSignal): Promise<void> {
    await this.transport.request({
      method: 'DELETE',
      path: `/v1/agents/user/${encodeURIComponent(id)}`,
      decode: (value) => z.object({ deleted: z.string() }).parse(value),
      signal,
    });
  }

  /** The session's pinned resolution and its live delta. */
  public sessionAgent(sessionId: string, signal?: AbortSignal): Promise<SessionAgent> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/agent`,
      decode: (value) => sessionAgentSchema.parse(value),
      signal,
    });
  }

  /**
   * Change the session's agent or its delta and pin the new resolution. The
   * delta replaces the session's whole delta; it is not merged. `apply` says
   * how the change reaches the model; the service defaults to `now`.
   */
  public updateSessionAgent(
    sessionId: string,
    input: { ref?: string; delta?: AgentDelta; apply?: PluginChangeApply },
    signal?: AbortSignal,
  ): Promise<SessionAgent> {
    return this.transport.request({
      method: 'PATCH',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/agent`,
      body: {
        ...(input.ref ? { ref: input.ref } : {}),
        ...(input.delta ? { add: input.delta.add, remove: input.delta.remove } : {}),
        ...(input.apply ? { apply: input.apply } : {}),
      },
      decode: (value) => sessionAgentSchema.parse(value),
      signal,
    });
  }

  /** The conversation's settings, each with its value and where it comes from. */
  public sessionSettings(sessionId: string, signal?: AbortSignal): Promise<SessionSettings> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/settings`,
      decode: (value) => sessionSettingsSchema.parse(value),
      signal,
    });
  }

  /** The settings a new conversation starts with. */
  public newSessionSettings(signal?: AbortSignal): Promise<NewSessionSettings> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/session-settings',
      decode: (value) => newSessionSettingsSchema.parse(value),
      signal,
    });
  }

  /** Change some of the conversation's settings; a key not named keeps its value. */
  public updateSessionSettings(
    sessionId: string,
    changes: SessionSettingsPatch,
    signal?: AbortSignal,
  ): Promise<SessionSettings> {
    return this.transport.request({
      method: 'PATCH',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/settings`,
      body: changes,
      decode: (value) => sessionSettingsSchema.parse(value),
      signal,
    });
  }
}
