import { t } from '@lingui/core/macro';

/**
 * Every health row's name in plain words, shared by Settings › Health, Report a
 * problem and Infrastructure so the same component reads the same everywhere.
 * Names come from the agent's /v1/health `integrations[].name`.
 */
function knownTitles(): Record<string, string> {
  return {
    agent: t`Agent setup`,
    api: t`Workspace service`,
    arc: t`Conversation memory`,
    arc_store_format: t`Conversation data format`,
    browser: t`Web browser`,
    child_parentage: t`Background process ownership`,
    child_processes: t`Background processes`,
    child_reaper: t`Process cleanup`,
    clio_core: t`Memory storage`,
    clio_core_attach: t`Memory service attachment`,
    clio_core_config_adoption: t`Memory service configuration`,
    clio_core_daemon_log_flood: t`Memory service log`,
    clio_core_daemon_memory: t`Memory service process`,
    clio_core_daemon_replaced: t`Memory service restart`,
    clio_core_liveness: t`Memory service connection`,
    clio_core_metadata_restore: t`Memory recovery`,
    clio_core_ram_cap: t`Memory working limit`,
    clio_core_search: t`Memory search`,
    clio_core_write: t`Memory saving`,
    compaction_prompt: t`Conversation summary prompt`,
    cte_cold_tier_disk: t`Stored memory capacity`,
    cte_metadata_log: t`Memory metadata log`,
    cte_store_location: t`Memory store location`,
    default_marketplace: t`Default agents`,
    doctor: t`Health checks`,
    fence_ssh: t`Protected SSH`,
    certificates: t`Website certificates`,
    file_policy: t`Workspace file access`,
    gateway: t`Tool gateway`,
    lm_provider: t`Language model provider`,
    managed_packages: t`Document tools`,
    mcp_launchers: t`Tool server launchers`,
    managed_policy: t`Managed policy`,
    ripgrep: t`File search`,
    sandbox: t`Protected execution`,
    sandbox_conformance: t`Execution protection coverage`,
    secret_store: t`Credential storage`,
    store_migrations: t`Data upgrades`,
    unreadable_files: t`Unreadable files`,
  };
}

export function healthIntegrationTitle(name: string): string {
  const known = knownTitles()[name];
  if (known) return known;
  // Rows the agent names per tool server: "mcp:<server>", "mcp_launcher:<command>", "mcp_yaml:<file>".
  const [kind, ...rest] = name.split(':');
  const subject = rest.join(':').trim();
  if (subject) {
    if (kind === 'mcp') return t`Tool server ${subject}`;
    if (kind === 'mcp_launcher') return t`Tool server launcher ${subject}`;
    if (kind === 'mcp_yaml') return t`Tool server settings ${subject}`;
  }
  // An unknown row still reads as words: internal component names become what they are.
  const words = name
    .replaceAll('_', ' ')
    .replace(/\bclio core\b/giu, 'memory service')
    .replace(/\bcte\b/giu, 'memory store')
    .replace(/\barc\b/giu, 'conversation memory');
  return words.replace(/^./u, (value) => value.toUpperCase());
}
