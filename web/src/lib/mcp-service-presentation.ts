/**
 * How an MCP server is named, described, statused and grouped for a reader.
 *
 * One owner for both surfaces that list services — the Infrastructure page and
 * the navigation rail — so a service cannot be called one thing in the rail and
 * another on the page it links to.
 *
 * The governing rule is that the service describes itself. Anything the client
 * adds is a fallback for a service that said nothing, never an override: a
 * client-side table keyed on server names is a guess that goes stale the moment
 * a deployment names a server something else, and it silently relabels a
 * service the reader may be relying on the page to identify honestly.
 */
import type {
  Connector,
  McpServerDefinition,
  SavedMcpService,
  StructuredError,
  ToolCatalogItem,
} from '@clio/core/v3';
import { humanizeToolName } from '@/components/clio/tool-presentation';
import type { StatusTone } from '@clio/view-kit/react/status-indicator';
import { truncate } from '@clio/view-kit/react/format';
import { mcpServerPreparation } from '@/lib/mcp-preparation';
import { SUMMARY_TRUNCATE_CHARS } from '@/lib/runtime-limits';
import { t, ph } from '@lingui/core/macro';

/**
 * The services every deployment has. Evaluated at call time so locale switches
 * update their labels immediately.
 */
function builtinTitle(name: string | undefined): string | undefined {
  switch (name) {
    case 'fs':
    case 'filesystem':
    case 'workspace':
      return t`Workspace files`;
    case 'shell':
      return t`Local commands`;
    case 'literature':
      return t`Literature`;
    case 'web':
      return t`Web`;
    default:
      return undefined;
  }
}

function specString(server: McpServerDefinition, key: string): string | undefined {
  const value = server.spec[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/**
 * What a settings list calls one service entry: the service's own title, a
 * builtin's name, then the saved label, then the name it was registered under.
 * Names a person typed (`home-assistant`) stay exactly as typed.
 */
export function serviceEntryTitle(entry: {
  name: string;
  server?: McpServerDefinition;
  saved?: SavedMcpService;
}): string {
  const server = entry.server;
  if (server) {
    const own = specString(server, 'title') ?? specString(server, 'display_name');
    if (own) return own;
    if (server.transport === 'in_process')
      return (
        builtinTitle(server.name) ?? builtinTitle(server.id) ?? humanizeToolName(server.name)
      );
    const builtin = builtinTitle(server.name) ?? builtinTitle(server.id);
    if (builtin && !entry.saved) return builtin;
  }
  return entry.saved?.label?.trim() || entry.name || server?.id || t`MCP server`;
}

/** How a service runs, which picks its glyph: files, commands, a plugin's server, a URL. */
export type McpServiceKind = 'files' | 'commands' | 'plugin' | 'remote' | 'local';

function remoteTransport(transport: string | undefined): boolean {
  return transport === 'http' || transport === 'streamable-http' || transport === 'sse';
}

export function serviceKind(entry: {
  server?: McpServerDefinition;
  saved?: SavedMcpService;
}): McpServiceKind {
  const server = entry.server;
  if (server?.transport === 'in_process')
    return server.name === 'shell' ? 'commands' : server.name === 'fs' ? 'files' : 'plugin';
  if (server?.source === 'plugin') return 'plugin';
  const transport = entry.saved?.transport ?? server?.transport;
  if (remoteTransport(transport) || typeof (server?.spec ?? entry.saved?.spec)?.url === 'string')
    return 'remote';
  return 'local';
}

/** Where the service came from, in words: built in, a plugin's, or the person's own. */
export function serviceOrigin(entry: {
  server?: McpServerDefinition;
  saved?: SavedMcpService;
}): string {
  const server = entry.server;
  if (server?.transport === 'in_process') return t`Built in`;
  if (server?.source === 'plugin')
    return server.plugin ? t`From plugin ${ph({ plugin: server.plugin })}` : t`From a plugin`;
  const remote = serviceKind(entry) === 'remote';
  if (entry.saved) return remote ? t`Yours, remote service` : t`Yours, local command`;
  return remote ? t`Remote service` : t`Local command`;
}

/**
 * What the service connects to, short enough for one meta line: the host of a
 * remote service, or the command line of a local one. Built-in and plugin
 * services say nothing here; the plugin owns how its server starts.
 */
export function serviceTarget(entry: {
  server?: McpServerDefinition;
  saved?: SavedMcpService;
}): { short: string; full: string; kind: 'url' | 'command' } | undefined {
  const server = entry.server;
  if (server?.transport === 'in_process' || server?.source === 'plugin') return undefined;
  return specTarget(entry.saved?.spec ?? server?.spec);
}

/** A server spec's target: a URL's host, or a command's runner and package. */
export function specTarget(
  spec: Record<string, unknown> | undefined,
): { short: string; full: string; kind: 'url' | 'command' } | undefined {
  if (!spec) return undefined;
  if (typeof spec.url === 'string' && spec.url.trim()) {
    const full = spec.url.trim();
    try {
      return { short: new URL(full).host || full, full, kind: 'url' };
    } catch {
      return { short: full, full, kind: 'url' };
    }
  }
  if (typeof spec.command === 'string' && spec.command.trim()) {
    const args = Array.isArray(spec.args) ? spec.args.map(String) : [];
    const full = [spec.command.trim(), ...args].join(' ');
    return { short: shortCommand(full), full, kind: 'command' };
  }
  return undefined;
}

const COMMAND_RUNNERS = new Set(['uvx', 'npx', 'pnpx', 'bunx', 'pipx', 'uv', 'docker', 'podman']);

/** A command's short id for a list row: the runner and its package, or the program's name. */
function shortCommand(full: string): string {
  const words = full.split(/\s+/u).filter(Boolean);
  const program = (words[0] ?? full)
    .split(/[\\/]/u)
    .at(-1)!
    .replace(/\.(exe|cmd|bat)$/iu, '');
  if (!COMMAND_RUNNERS.has(program.toLowerCase())) return program;
  const target = words.slice(1).find((word) => !word.startsWith('-') && word !== 'run');
  return target ? `${program} ${target.split(/[\\/]/u).at(-1)}` : program;
}

/**
 * The status word a reader sees, and the tone it is drawn with.
 *
 * A service the listing does not report (only saved) has not started. A status
 * this client does not recognise keeps the service's own word rather than
 * collapsing to a generic one: the service reported something specific, and
 * replacing it throws away the only detail that says what actually happened.
 */
export function serviceStatus(
  server: McpServerDefinition | undefined,
  connector?: Connector,
): {
  label: string;
  tone: StatusTone;
  reason?: string;
  error?: StructuredError;
} {
  if (server?.status === 'ready') return { label: t`Running`, tone: 'success' };
  const preparation = server ? mcpServerPreparation(server) : undefined;
  if (preparation?.state === 'preparing') return { label: preparation.label, tone: 'running' };
  if (preparation?.state === 'failed')
    return {
      label: t`Couldn’t start`,
      tone: 'error',
      reason: preparation.detail ?? preparation.sentence,
    };
  if (server?.status === 'error' || server?.status === 'degraded')
    return { label: t`Couldn’t start`, tone: 'error', reason: server.error ?? undefined };
  if (connector?.state.status === 'starting') return { label: t`Starting…`, tone: 'running' };
  if (connector?.state.status === 'unreachable')
    return {
      label: t`Couldn’t start`,
      tone: 'error',
      reason: connector.state.reason || undefined,
      error: connector.state.error ?? undefined,
    };
  if (connector?.state.status === 'ready') return { label: t`Ready`, tone: 'success' };
  if (!server) return { label: t`Starts when used`, tone: 'idle' };
  if (server.status === 'stopped') return { label: t`Not started`, tone: 'stopped' };
  if (server.status === 'available') return { label: t`Starts when used`, tone: 'idle' };
  return { label: humanizeStatus(server.status), tone: 'warning' };
}

function humanizeStatus(status: string): string {
  const spaced = status.replaceAll('_', ' ').trim();
  if (!spaced) return t`Unknown`;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const KNOWN_SUMMARIES: Record<string, string> = {
  fs_read_file: t`Reads a file that this workspace has granted the agent access to.`,
  fs_write_file: t`Creates a file or replaces its content in the workspace; each change can be undone.`,
  fs_edit_file: t`Replaces exact text in a workspace file; each change can be undone.`,
  fs_git_commit: t`Records a workspace folder’s changes in git, creating the repository when asked; repository hooks never run.`,
  shell_bash: t`Runs a command inside the workspace’s permitted folders.`,
};

/** One sentence on what a tool does, from a known builtin or the tool's own description. */
export function toolSummary(name: string, tool?: Pick<ToolCatalogItem, 'description'>): string {
  if (KNOWN_SUMMARIES[name]) return KNOWN_SUMMARIES[name];
  const description = tool?.description
    ?.replace(/``(.+?)``/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!description) return '';
  const firstSentence = description.match(/^.*?[.!?](?:\s|$)/u)?.[0]?.trim() ?? description;
  return truncate(firstSentence, SUMMARY_TRUNCATE_CHARS);
}
