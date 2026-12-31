/**
 * The rows of Settings > Extensions: installed plugins, marketplaces, your
 * skills and your MCP connections, as one list with one vocabulary for what
 * each row is, where it comes from and what state it is in.
 */
import type {
  Connector,
  MarketplaceUpdateStatus,
  McpServerDefinition,
  PluginEntry,
  PluginMarketplace,
  SavedMcpService,
} from '@clio/core/v3';
import { toast } from 'sonner';
import type { ExtensionAdd } from '@/components/clio/extension-add-dialog';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { copyText } from '@/lib/clipboard';
import {
  bundlingPlugin,
  connectorPluginContents,
  connectorSetupWords,
} from '@/lib/connector-plugin';
import { connectorStatus, connectorText, type ConnectorChange } from '@/lib/connector-presentation';
import { serviceEntryTitle, serviceKind, serviceStatus } from '@/lib/mcp-service-presentation';
import { catalogMatches, catalogRoots } from '@/lib/plugin-catalog-tree';
import { ph, plural, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

export type ExtensionType = 'plugins' | 'mine' | 'marketplaces' | 'mcp' | 'skills';

/** The type tabs, in order. */
export const EXTENSION_TYPE_LABELS: Record<ExtensionType, string> = {
  plugins: t`Plugins`,
  /** The person's own plugin files and a project's; the others are what is installed. */
  mine: t`My plugins`,
  marketplaces: t`Marketplaces`,
  mcp: t`Connectors`,
  skills: t`Skills`,
};

/** Built-in plugins shipped with CLIO, grouped and collapsed under Installed. */
export const BUILTIN_MARKETPLACE = 'clio-builtin';

export function isBuiltinPlugin(plugin: Pick<PluginEntry, 'marketplace'>): boolean {
  return plugin.marketplace === BUILTIN_MARKETPLACE;
}

/** Whether a plugin comes from a marketplace shipped with the product (built-in or default). */
export function isShippedPlugin(
  plugin: Pick<PluginEntry, 'marketplace'>,
  marketplaces: readonly Pick<PluginMarketplace, 'name' | 'default'>[],
): boolean {
  if (isBuiltinPlugin(plugin)) return true;
  return marketplaces.some((row) => row.name === plugin.marketplace && row.default);
}

/** What Add does for the type in view. */
export function defaultAdd(type: ExtensionType): ExtensionAdd {
  if (type === 'mcp') return { kind: 'remote', category: 'mcp' };
  if (type === 'skills') return { kind: 'skill', category: 'skills' };
  if (type === 'plugins' || type === 'mine') return { kind: 'plugin', category: 'plugins' };
  return { kind: 'import' };
}

export const LOCAL_MARKETPLACE = 'private-local';
/** The marketplace name of the plugins the service builds for peers added in Settings. */
export const PEER_MARKETPLACE = 'clio-peers';

/** The private local marketplace before anything is saved to it. */
export const LOCAL_PLACEHOLDER: PluginMarketplace = {
  name: LOCAL_MARKETPLACE,
  source: '',
  ref: '',
  pinned: false,
  commit: '',
  floor_commit: '',
  min_clio_version: '',
  format: '',
  trusted: true,
  agents_pending_trust: false,
  trust_reason: 'local',
  default: false,
  parent: '',
  installed_at: '',
  diagnostics: [],
};

export interface ExtensionMetaPart {
  text: string;
  /** A source address or command, set in the monospace face. */
  mono?: boolean;
}

export interface ExtensionStatus {
  tone: StatusTone;
  label: string;
}

interface EntryBase {
  key: string;
  title: string;
  meta: ExtensionMetaPart[];
  /** What it is, in its own words: one truncated line under the meta (DOCS-D5). */
  description?: string;
  /** What it still needs from the person, a line of its own under the description. */
  needs?: string;
  status?: ExtensionStatus;
}

export type ExtensionEntry =
  | (EntryBase & {
      kind: 'connector';
      connector: Connector;
      /**
       * The plugin it is part of (PL-D1): the row is that plugin, its skills with the
       * connector as its MCP server. Absent for a plain connector.
       */
      plugin?: PluginEntry;
    })
  | (EntryBase & { kind: 'plugin'; plugin: PluginEntry })
  | (EntryBase & { kind: 'skill'; plugin: PluginEntry; skill: string })
  | (EntryBase & {
      kind: 'marketplace';
      marketplace: PluginMarketplace;
      /** Installed plugins or marketplace agents whose update waits for the trust step. */
      pendingUpdates: number;
      /** Detailed pending-trust breakdown (plugins and/or agents). */
      pendingTrust: MarketplacePendingTrust;
    })
  | (EntryBase & {
      kind: 'mcp';
      name: string;
      saved?: SavedMcpService;
      server?: McpServerDefinition;
      remote: boolean;
    });

/** Where a plugin comes from, in the words of the list. */
export function sourceName(marketplace: string): string {
  if (marketplace === PEER_MARKETPLACE) return t`Peers`;
  return marketplace === LOCAL_MARKETPLACE ? t`My plugins` : marketplace;
}

/** A local plugin that is one skill of the same name reads as that skill. */
export function isStandaloneSkill(plugin: PluginEntry): boolean {
  return (
    plugin.marketplace === LOCAL_MARKETPLACE &&
    plugin.kind !== 'pack' &&
    plugin.skills.length === 1 &&
    plugin.skills[0] === plugin.id &&
    !plugin.mcp_servers.length &&
    !plugin.subagents.length &&
    !plugin.hooks.length &&
    !plugin.commands.length
  );
}

/** The two largest things a plugin brings, so the meta line stays one short line. */
export function pluginContents(plugin: PluginEntry): string {
  if (plugin.kind === 'pack')
    return plural(plugin.members.length, { one: '# plugin', other: '# plugins' });
  const parts = (
    [
      [plugin.skills.length, (n: number) => plural(n, { one: '# skill', other: '# skills' })],
      [
        plugin.mcp_servers.length,
        (n: number) => plural(n, { one: '# tool server', other: '# tool servers' }),
      ],
      [plugin.tools.length, (n: number) => plural(n, { one: '# tool', other: '# tools' })],
      [plugin.commands.length, (n: number) => plural(n, { one: '# command', other: '# commands' })],
      [
        plugin.subagents.length,
        (n: number) => plural(n, { one: '# subagent', other: '# subagents' }),
      ],
      [plugin.flows.length, (n: number) => plural(n, { one: '# flow', other: '# flows' })],
      [plugin.hooks.length, (n: number) => plural(n, { one: '# behavior', other: '# behaviors' })],
      [
        plugin.fragments.length,
        (n: number) => plural(n, { one: '# prompt fragment', other: '# prompt fragments' }),
      ],
    ] as const
  )
    .filter(([count]) => count > 0)
    .slice(0, 2)
    .map(([count, label]) => label(count));
  if (parts.length === 0 && plugin.external_agent) {
    const protocol =
      typeof plugin.external_agent.protocol === 'string'
        ? plugin.external_agent.protocol.toUpperCase()
        : '';
    return protocol ? t`${ph({ protocol })} agent` : t`External agent`;
  }
  return parts.join(', ') || t`Nothing of its own`;
}

export function formatName(format: string): string {
  return format === 'claude-code' ? t`Claude Code format` : t`Agent Plugins format`;
}

function problems(diagnostics: readonly { severity: string }[]): number {
  return diagnostics.filter((row) => row.severity === 'error').length;
}

export function pluginStatus(plugin: PluginEntry): ExtensionStatus {
  if (plugin.unavailable) return { tone: 'inactive', label: t`Unavailable` };
  if (!plugin.trusted) return { tone: 'warning', label: t`Not enabled` };
  const errors = problems(plugin.diagnostics);
  if (errors)
    return { tone: 'error', label: plural(errors, { one: '# problem', other: '# problems' }) };
  if (plugin.pending_trust) return { tone: 'warning', label: t`Enabled` };
  if (plugin.waiting && !plugin.waiting.set_aside)
    return { tone: 'warning', label: t`In use, a change waits for you` };
  return { tone: 'success', label: t`Enabled` };
}

export function pluginTrustLabel(plugin: Pick<PluginEntry, 'trusted' | 'pending_trust'>): string {
  if (plugin.pending_trust) return t`Update waits for trust`;
  return plugin.trusted ? t`Trusted` : t`Not trusted`;
}

export function pluginDisplayName(plugin: Pick<PluginEntry, 'id' | 'title' | 'connector'>): string {
  return plugin.title || plugin.connector?.name || plugin.id;
}

export function pluginRow(
  plugin: PluginEntry,
  options?: { showSource?: boolean },
): ExtensionEntry {
  const showSource = options?.showSource ?? false;
  return {
    kind: 'plugin',
    key: `plugin:${plugin.ref}:${plugin.pending_trust}`,
    title: pluginDisplayName(plugin),
    plugin,
    description: plugin.description.trim() || undefined,
    meta: [
      { text: plugin.kind === 'pack' ? t`Pack` : t`Plugin` },
      { text: pluginContents(plugin) },
      { text: pluginTrustLabel(plugin) },
      ...(showSource ? [{ text: sourceName(plugin.marketplace) }] : []),
    ],
    status: pluginStatus(plugin),
  };
}

export function skillRow(
  plugin: PluginEntry,
  skill: string,
  options?: { showSource?: boolean },
): ExtensionEntry {
  const own = isStandaloneSkill(plugin);
  const showSource = options?.showSource ?? false;
  const status = pluginStatus(plugin);
  return {
    kind: 'skill',
    key: `skill:${plugin.ref}:${skill}`,
    title: skill,
    plugin,
    skill,
    meta: own
      ? [{ text: t`Skill` }, { text: t`My plugins` }]
      : [
          { text: t`Skill` },
          { text: pluginDisplayName(plugin) },
          ...(showSource ? [{ text: sourceName(plugin.marketplace) }] : []),
        ],
    // A skill carries its plugin's trust, so every row of the list has a status word.
    status,
  };
}

/** A short, readable source: no scheme, no `.git`. Local folders stay as they are. */
export function shortSource(source: string): string {
  return source
    .replace(/^(?:git\+)?https?:\/\//u, '')
    .replace(/^git@([^:]+):/u, '$1/')
    .replace(/\.git\/?$/u, '')
    .replace(/\/$/u, '');
}

export function marketplaceShipped(marketplace: PluginMarketplace): boolean {
  return (
    marketplace.default ||
    marketplace.trust_reason === 'shipped' ||
    marketplace.trust_reason === 'default_marketplace'
  );
}

export function marketplaceTitle(marketplace: Pick<PluginMarketplace, 'name'>): string {
  return marketplace.name === LOCAL_MARKETPLACE ? t`My plugins` : marketplace.name;
}

const GIT_ADDRESS =
  /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|[\w.-]+@[\w.-]+:|[\w-]+(?:\.[\w-]+)+:)/u;
const GITHUB_SHORTHAND = /^github:[^\s]+$/u;
const OWNER_REPO_SHORTHAND = /^[^./~:\\\s]+\/[^/\\\s]+$/u;

/**
 * Whether a marketplace source is a Git repository address rather than a
 * local folder on the service's host (mirrors clio-agent's `is_local`).
 */
export function isGitMarketplaceSource(source: string): boolean {
  const text = source.trim();
  if (!text) return false;
  if (/^file:\/\//iu.test(text)) return false;
  if (GITHUB_SHORTHAND.test(text)) return true;
  if (GIT_ADDRESS.test(text)) return true;
  return OWNER_REPO_SHORTHAND.test(text);
}

/** Whether a marketplace tracks a Git repository (and therefore has branches to follow). */
export function isGitMarketplace(
  marketplace: Pick<PluginMarketplace, 'name' | 'source'>,
  updateStatus?: Pick<MarketplaceUpdateStatus, 'status'>,
): boolean {
  if (marketplace.name === LOCAL_MARKETPLACE) return false;
  if (updateStatus?.status === 'local') return false;
  return isGitMarketplaceSource(marketplace.source);
}

export interface MarketplacePendingTrust {
  /** Installed plugins from this marketplace whose update waits for trust. */
  plugins: number;
  /** Whether changed marketplace `agents/*.py` blueprints wait for trust. */
  agents: boolean;
  /** Whether any update (plugin or agent) waits for explicit trust. */
  any: boolean;
}

export function marketplacePendingTrust(
  marketplace: Pick<PluginMarketplace, 'name' | 'agents_pending_trust'>,
  plugins: readonly Pick<PluginEntry, 'marketplace' | 'pending_trust'>[],
): MarketplacePendingTrust {
  const pendingPlugins = plugins.filter(
    (plugin) => plugin.pending_trust && plugin.marketplace === marketplace.name,
  ).length;
  const agents = Boolean(marketplace.agents_pending_trust);
  return {
    plugins: pendingPlugins,
    agents,
    any: pendingPlugins > 0 || agents,
  };
}

export function marketplacePendingTrustLabel(pending: MarketplacePendingTrust): string {
  if (pending.agents && pending.plugins === 0) {
    return t`Agents wait for trust`;
  }
  const pendingUpdates = pending.plugins + (pending.agents ? 1 : 0);
  return plural(pendingUpdates, {
    one: '# update waits for trust',
    other: '# updates wait for trust',
  });
}

export function marketplaceRow(
  marketplace: PluginMarketplace,
  plugins: readonly PluginEntry[],
  updateStatus?: MarketplaceUpdateStatus,
): ExtensionEntry {
  const pendingTrust = marketplacePendingTrust(marketplace, plugins);
  const pendingUpdates = pendingTrust.plugins + (pendingTrust.agents ? 1 : 0);
  const gitSource = isGitMarketplace(marketplace, updateStatus);
  const errors = problems(marketplace.diagnostics);
  const status: ExtensionStatus = !marketplace.trusted
    ? { tone: 'warning', label: t`Not trusted` }
    : pendingTrust.any
      ? {
          tone: 'warning',
          label: marketplacePendingTrustLabel(pendingTrust),
        }
      : errors
        ? { tone: 'error', label: plural(errors, { one: '# problem', other: '# problems' }) }
        : updateStatus?.status === 'incompatible'
          ? { tone: 'warning', label: t`Needs newer ${ph({ agent: vocab.agent })}` }
          : updateStatus?.status === 'update_available'
            ? { tone: 'warning', label: t`Update available` }
            : { tone: 'success', label: t`Trusted` };
  const meta: ExtensionMetaPart[] = [{ text: t`Marketplace` }];
  // Your library is a collection, not a source: its format and folder stay in its details.
  if (marketplace.name === LOCAL_MARKETPLACE) meta.push({ text: t`On this host` });
  else {
    meta.push({ text: formatName(marketplace.format) });
    meta.push(
      marketplaceShipped(marketplace)
        ? { text: t`Shipped` }
        : { text: shortSource(marketplace.source), mono: true },
    );
    if (gitSource && !marketplace.pinned && marketplace.ref) {
      meta.push({ text: marketplace.ref, mono: true });
    }
  }
  if (marketplace.parent) meta.push({ text: t`Via ${ph({ parent: marketplace.parent })}` });
  if (errors && status.tone !== 'error')
    meta.push({ text: plural(errors, { one: '# problem', other: '# problems' }) });
  return {
    kind: 'marketplace',
    key: `marketplace:${marketplace.name}`,
    title: marketplaceTitle(marketplace),
    marketplace,
    pendingUpdates,
    pendingTrust,
    meta,
    status,
  };
}

/**
 * A catalog entry as what it is (PL-D1). A connector: "Connector", its MCP server and
 * tool count ("1 MCP server (13 tools)"). A plugin that bundles a connector: "Plugin" and
 * what it brings ("1 skill, 1 MCP server (13 tools)"). Either way, what it still needs
 * and its state in words (CN3); the tool count is in what it brings, so a ready row's
 * state reads "Ready".
 */
export function connectorRow(
  connector: Connector,
  change?: ConnectorChange,
  plugin?: PluginEntry,
  now?: number,
): ExtensionEntry {
  const status = connectorStatus(connector, change, now);
  const setup = connectorSetupWords(connector);
  const label = status.tone === 'success' ? t`Ready` : status.label;
  return {
    kind: 'connector',
    key: `connector:${connector.id}`,
    title: connector.name,
    connector,
    plugin,
    meta: [
      { text: plugin ? t`Plugin` : t`Connector` },
      { text: connectorPluginContents(connector, plugin) },
      ...(connector.source === 'custom' ? [{ text: t`Added by you` }] : []),
    ],
    // A plugin says what it is in its own description; a connector in its catalog entry's.
    description: (plugin?.description || connector.description).trim() || undefined,
    needs: setup || undefined,
    status: { tone: status.tone, label },
  };
}

/** Your MCP connections: every saved service, joined with what the listing reports. */
export function mcpRows(
  saved: readonly SavedMcpService[],
  servers: readonly McpServerDefinition[],
): ExtensionEntry[] {
  const yours = servers.filter((server) => server.source === 'user');
  const rows: ExtensionEntry[] = saved.map((service) => {
    const server = yours.find((row) => row.name === service.name);
    return mcpRow(service.name, service, server);
  });
  for (const server of yours)
    if (!saved.some((service) => service.name === server.name))
      rows.push(mcpRow(server.name, undefined, server));
  return rows;
}

function mcpRow(
  name: string,
  saved: SavedMcpService | undefined,
  server: McpServerDefinition | undefined,
): ExtensionEntry {
  const remote = serviceKind({ saved, server }) === 'remote';
  return {
    kind: 'mcp',
    key: `mcp:${name}`,
    title: serviceEntryTitle({ name, saved, server }),
    name,
    saved,
    server,
    remote,
    meta: [
      { text: t`MCP connection` },
      { text: remote ? t`remote service` : t`local command` },
      // The count is only known once the server has listed its tools.
      ...(server?.status === 'ready' && server.tools_count
        ? [{ text: plural(server.tools_count, { one: '# tool', other: '# tools' }) }]
        : []),
    ],
    status: serviceStatus(server),
  };
}

/** Rows that come from sources you added sort before the ones shipped with the service. */
function shippedLast<T>(rows: readonly T[], shipped: (row: T) => boolean): T[] {
  return [...rows.filter((row) => !shipped(row)), ...rows.filter(shipped)];
}

export function entryText(entry: ExtensionEntry): string {
  if (entry.kind === 'connector')
    return [
      connectorText(entry.connector),
      ...entry.meta.map((part) => part.text),
      entry.description ?? '',
      entry.needs ?? '',
      ...(entry.plugin ? [entry.plugin.description, ...entry.plugin.skills] : []),
    ]
      .join(' ')
      .toLocaleLowerCase();
  const extra =
    entry.kind === 'plugin' || entry.kind === 'skill'
      ? [entry.plugin.description, entry.plugin.ref]
      : entry.kind === 'marketplace'
        ? [entry.marketplace.name, entry.marketplace.source]
        : [entry.name];
  return [entry.title, ...entry.meta.map((part) => part.text), ...extra]
    .join(' ')
    .toLocaleLowerCase();
}

/** Every row of one type, in list order, matching the search. */
export function extensionEntries({
  type,
  plugins,
  marketplaces,
  saved,
  servers,
  connectors = [],
  changes,
  marketplaceUpdates,
  now,
  term = '',
}: {
  type: ExtensionType;
  plugins: readonly PluginEntry[];
  marketplaces: readonly PluginMarketplace[];
  saved: readonly SavedMcpService[];
  servers: readonly McpServerDefinition[];
  connectors?: readonly Connector[];
  /** Connectors with an Enable or Turn off still running (CN3). */
  changes?: ReadonlyMap<string, ConnectorChange>;
  /** Background update check status per marketplace name. */
  marketplaceUpdates?: ReadonlyMap<string, MarketplaceUpdateStatus>;
  /** The time a check in flight is counted to (the shared clock while one runs). */
  now?: number;
  term?: string;
}): ExtensionEntry[] {
  const query = term.trim().toLocaleLowerCase();
  const shipped = new Set(marketplaces.filter(marketplaceShipped).map((row) => row.name));
  const rows: ExtensionEntry[] = [];
  // Catalog entries come first, above plugins and skills (CN12). Each is what it is
  // (PL-D1): a connector under Connectors, a plugin that bundles one under Plugins.
  if (type === 'mcp' || type === 'plugins')
    rows.push(
      ...connectors
        .map((row) => connectorRow(row, changes?.get(row.id), bundlingPlugin(row, plugins), now))
        .filter((row) => (type === 'plugins') === (row.kind === 'connector' && Boolean(row.plugin)))
        .filter((row) => !query || entryText(row).includes(query)),
    );
  if (type === 'plugins') {
    const roots = shippedLast(
      // A plugin that follows a connector is shown with its connector, never on its own.
      catalogRoots(plugins).filter((plugin) => !isStandaloneSkill(plugin) && !plugin.follows),
      (plugin) => shipped.has(plugin.marketplace),
    );
    rows.push(
      ...roots
        .filter((plugin) => catalogMatches(plugins, plugin, query))
        .map((plugin) =>
          pluginRow(plugin, { showSource: !isShippedPlugin(plugin, marketplaces) }),
        ),
    );
  }
  if (type === 'marketplaces') {
    const listed = shippedLast(marketplaces, marketplaceShipped).map((row) =>
      marketplaceRow(row, plugins, marketplaceUpdates?.get(row.name)),
    );
    rows.push(...listed.filter((row) => !query || entryText(row).includes(query)));
  }
  if (type === 'skills') {
    const skills = shippedLast(plugins, (plugin) => shipped.has(plugin.marketplace)).flatMap(
      (plugin) =>
        plugin.skills.map((skill) =>
          skillRow(plugin, skill, { showSource: !isShippedPlugin(plugin, marketplaces) }),
        ),
    );
    rows.push(...skills.filter((row) => !query || entryText(row).includes(query)));
  }
  if (type === 'mcp') {
    // A connection a connector owns is that connector's row (its id is the connection name).
    const owned = new Set(connectors.map((connector) => connector.id));
    rows.push(
      ...mcpRows(saved, servers).filter(
        (row) =>
          row.kind === 'mcp' && !owned.has(row.name) && (!query || entryText(row).includes(query)),
      ),
    );
  }
  return rows;
}

export function copyReference(reference: string) {
  void copyText(reference).then(
    () => toast.success(t`Reference copied`, { description: reference }),
    (error: unknown) =>
      toast.error(t`Could not copy the reference`, {
        description: error instanceof Error ? error.message : reference,
      }),
  );
}

/**
 * What a skill or command file says it does: its front matter `description:`,
 * else its first line of prose after the headings.
 */
function plainOneLine(raw: string): string {
  const cleaned = raw.replace(/\s+/gu, ' ').trim();
  if (!cleaned) return '';
  const sentence = cleaned.match(/^.+?[.!?](?=\s|$)/u)?.[0] ?? cleaned;
  return sentence.length > 140 ? `${sentence.slice(0, 139).trimEnd()}…` : sentence;
}

export function markdownSummary(text: string | undefined): string {
  if (!text) return '';
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u);
  const line = front?.[1]?.match(/^description:\s*(.+)$/mu)?.[1]?.trim();
  // A block scalar (`description: >` or `|`) holds its text on the indented lines below.
  if (line && /^[>|][+-]?\d*$/u.test(line)) {
    const block = front![1]!.match(
      /^description:[^\n]*\n((?:[ \t]+[^\n]*(?:\n|$)|[ \t]*(?:\n|$))+)/mu,
    )?.[1];
    const folded = (block ?? '')
      .split(/\r?\n/u)
      .map((row) => row.trim())
      .filter(Boolean)
      .join(' ');
    if (folded) return plainOneLine(folded);
  } else if (line) return plainOneLine(line.replace(/^(['"])(.*)\1$/u, '$2'));
  const body = front ? text.slice(front[0].length) : text;
  const first =
    body
      .split(/\r?\n/u)
      .map((row) => row.trim())
      .find((row) => row && !row.startsWith('#') && !row.startsWith('```')) ?? '';
  return plainOneLine(first);
}

export function copyAddress(address: string) {
  void copyText(address).then(
    () => toast.success(t`Copied`, { description: address }),
    (error: unknown) =>
      toast.error(t`Could not copy`, {
        description: error instanceof Error ? error.message : address,
      }),
  );
}
