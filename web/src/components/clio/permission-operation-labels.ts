import { pageCapabilitySchema, type PendingInteraction } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { humanizePluginId } from '@/lib/plugin-presentation';
import { askedPlugin, pluginQuestionTitle } from '@/lib/plugin-question';
import { SECRETS_QUESTION, WORKSPACE_LIMITS } from '@/lib/workspace-limits';
import { capabilityAskAction } from './plugin-view/capability-question';
import { hostAskAction } from './plugin-view/host-question';
import { TOOL_OPERATIONS } from './tool-operation-contract';
import { localizedBuiltinToolTitle, readsAsDescription } from './tool-presentation';

const OPERATIONS: Record<string, string> = {
  fs_read_file: t`Read file`,
  fs_write_file: t`Write file`,
  fs_edit_file: t`Edit file`,
  fs_git_commit: t`Commit changes to git`,
  'workspace.read': t`Read file`,
  'workspace.write': t`Write file`,
  'workspace.move': t`Move file`,
  connected_data_connect: t`Connect source`,
  connected_data_download: t`Download source`,
  connected_data_ndp_endpoint_connect: t`Connect NDP endpoint`,
  web_fetch: t`Read web source`,
  web_search: t`Search the web`,
  browser_host: t`Open a website in the shared browser`,
  browser_evaluate: t`Run a script in a web page`,
  relay_cancel: t`Cancel a job or stop a service`,
  'gact.schedule.delete': t`Delete automation`,
};

/**
 * What a question calls the plugin: the title its card has, which the server sends with the
 * question. An older server sends the id alone, read as words.
 */
function pluginNameOf(input: Record<string, unknown>): string {
  const title = typeof input.plugin_title === 'string' ? input.plugin_title.trim() : '';
  return title || humanizePluginId(String(input.plugin ?? ''));
}

/** Name a known operation without changing an unknown tool's supplied title. */
export function permissionOperationLabel(
  name: string,
  input: Record<string, unknown> = {},
): string | undefined {
  // clio-agent's permission_relay normalizes all supported ACP edit locations/rawInput
  // into canonical input.path alongside input.kind === "edit".
  if (
    name === 'external_edit' &&
    typeof input.kind === 'string' &&
    input.kind.trim().toLowerCase() === 'edit' &&
    typeof input.path === 'string' &&
    input.path.trim().length > 0
  )
    return t`Edit file`;
  if (
    name === 'external_execute' &&
    (typeof input.kind !== 'string' || input.kind.trim().toLowerCase() === 'execute')
  )
    return t`Run command`;
  if (name === 'web_fetch' && input.to_file === true) return t`Save web source`;
  if (name === 'browser_host' && typeof input.host === 'string' && input.host.trim())
    return t`Let the browser load ${ph({ host: input.host.trim() })}`;
  if (name === 'network_egress') return egressTitle(input);
  if (name === 'plugin_own_access' && typeof input.plugin === 'string')
    return t`Run the plugin ${ph({ plugin: pluginNameOf(input) })} with your own access`;
  if (name === SECRETS_QUESTION) return t`Try a command again after closing the secrets`;
  if (name === WORKSPACE_LIMITS) return t`Run programs beside your sign-ins in this workspace`;
  if (name === 'plugin_shared_sign_in' && typeof input.plugin === 'string')
    return t`Let ${ph({ plugin: pluginNameOf(input) })} share a sign-in with the agent’s commands`;
  if (name === 'plugin_view_file' && typeof input.path === 'string')
    return t`Let ${ph({ plugin: String(input.plugin ?? '') })} read a file outside this workspace`;
  const capability = pageCapabilitySchema.safeParse(input.capability);
  if (name === 'plugin_view_capability' && capability.success)
    return capabilityAskAction({ capability: capability.data, view: String(input.view ?? '') });
  if (name === 'plugin_view_host' && typeof input.host === 'string')
    return input.method || input.sign_in || !input.view
      ? hostAskAction({
          host: input.host,
          method: String(input.method ?? ''),
          signIn: String(input.sign_in ?? ''),
          plugin: pluginNameOf(input),
        })
      : t`Let the ${ph({ view: String(input.view) })} view connect to ${ph({ host: input.host })}`;
  if (name === 'plugin_sign_in')
    return t`Give ${ph({ plugin: String(input.plugin_title ?? input.plugin ?? '') })} a sign-in`;
  return OPERATIONS[name];
}

/** One destination a connection ask names: its host and, when not a web port, the port. */
export function egressDestination(input: Record<string, unknown>): string {
  const host = typeof input.host === 'string' ? input.host.trim() : '';
  const port = typeof input.port === 'number' ? input.port : Number(input.port);
  if (!host) return '';
  const bracketed = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return Number.isInteger(port) && port > 0 ? `${bracketed}:${port}` : bracketed;
}

/**
 * A connection ask (network_egress) says where the connection goes: "Connect to
 * 10.0.0.102 on port 22". A web port is left out, as it is in the agent's own title.
 */
function egressTitle(input: Record<string, unknown>): string | undefined {
  // An association's ask lists every destination, the first of them first.
  const listed = Array.isArray(input.destinations)
    ? input.destinations.filter(
        (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object',
      )
    : [];
  const first = listed[0] ?? input;
  const host = typeof first.host === 'string' ? first.host.trim() : '';
  if (!host) return undefined;
  const port = typeof first.port === 'number' ? first.port : Number(first.port);
  const others = Math.max(0, listed.length - 1);
  const write = input.write === true;
  if (others > 0)
    return write
      ? t`Send data to ${ph({ host })} and ${ph({ count: others })} more`
      : t`Connect to ${ph({ host })} and ${ph({ count: others })} more`;
  if (!Number.isInteger(port) || port <= 0 || port === 80 || port === 443)
    return write ? t`Send data to ${ph({ host })}` : t`Connect to ${ph({ host })}`;
  return write
    ? t`Send data to ${ph({ host })} on port ${ph({ port: String(port) })}`
    : t`Connect to ${ph({ host })} on port ${ph({ port: String(port) })}`;
}

/**
 * A permission's title in the person's words. The agent's legacy titles ("destructive tool
 * call: fs_write_file") name the known operation instead; any other title is the agent's own.
 * The decision card and the bell share this, so both read the same in every locale. A
 * forwarded ask can arrive without its tool call, so the title's own tool id decides; a
 * legacy title is never shown raw.
 */
export function permissionTitle(
  interaction: PendingInteraction,
  toolName: string | undefined = interaction.payload?.tool_call?.tool_name ??
    interaction.source.tool_name,
): string {
  const plugin = askedPlugin(interaction)?.question;
  if (plugin) return pluginQuestionTitle(plugin);
  const toolCall = interaction.payload?.tool_call as
    | { tool_name?: string; title?: string; tool_title?: string; input?: unknown }
    | undefined;
  const declaredToolTitle =
    (typeof toolCall?.title === 'string' && toolCall.title.trim()) ||
    (typeof toolCall?.tool_title === 'string' && toolCall.tool_title.trim()) ||
    undefined;
  const input = toolCall?.input;
  const fields =
    input && typeof input === 'object'
      ? (input as Record<string, unknown>)
      : ({} as Record<string, unknown>);
  const named = legacyToolCallName(interaction.title);
  if (named !== undefined) {
    const builtin = localizedBuiltinToolTitle(named, declaredToolTitle);
    if (builtin) return builtin;
    if (declaredToolTitle && !readsAsDescription(declaredToolTitle)) return declaredToolTitle;
    return (
      permissionOperationTitle(named, named === toolName ? fields : {}) ??
      operationFromArguments(named, named === toolName ? fields : {}) ??
      declaredToolTitle ??
      named
    );
  }
  const title = interaction.title?.trim() ?? '';
  if (/^delete schedule\s+sched_/iu.test(title)) return t`Delete automation`;
  const generic = /^permission required$/iu.test(title);
  // Built-in tools (including shell_bash with its OS-declared title like "Run PowerShell")
  // localize through the same table as the transcript.
  const builtin = toolName
    ? localizedBuiltinToolTitle(toolName, declaredToolTitle ?? (generic ? undefined : title))
    : undefined;
  if (builtin) return builtin;
  // The agent's curated title for an operation named here ("Write file") is the same
  // action in English only; the translated name reads in the person's language.
  const curated = toolName ? permissionOperationLabel(toolName, fields) : undefined;
  if (curated) {
    // External ACP relays carry a peer's own title when it supplied one; only replace
    // CLIO's generic fallback titles ("Use a tool", "Edit", "Edit file", "Permission required", empty).
    if (
      toolName === 'external_edit' &&
      title &&
      !generic &&
      !/^(?:use a tool|edit|edit file)$/iu.test(title)
    ) {
      return interaction.title;
    }
    if (
      toolName === 'external_execute' &&
      !permissionCommand(interaction).command &&
      title &&
      !generic &&
      !/^(?:use a tool|run|running|execute|run command)$/iu.test(title)
    ) {
      return interaction.title;
    }
    return curated;
  }
  // A tool's description ("List, read, write, delete and stage files on a site") is not
  // what this call does, and the agent's stock "Permission required" says nothing: the
  // operation is named from the tool and its arguments instead. If neither supplies a
  // narrower name, keep the declared title rather than falling back to a raw tool id.
  if (!toolName || (title && !generic && !readsAsDescription(title))) return interaction.title;
  if (declaredToolTitle && !readsAsDescription(declaredToolTitle)) return declaredToolTitle;
  return (
    permissionOperationTitle(toolName, fields) ??
    operationFromArguments(toolName, fields) ??
    declaredToolTitle ??
    (title && !generic ? title : undefined) ??
    toolName
  );
}

const OPERATION_ARGUMENT = ['op', 'operation', 'action'] as const;
const VERB_SEGMENT = /^(?:read|write|list|get|set|run|call|manage|ops?)$/u;

/**
 * An operation an MCP tool takes as an argument, in words: relay_files with op=upload is
 * "Upload files". Common file and package operations are translated; any other is said in
 * the tool's own ids, as a tool name is.
 */
function operationFromArguments(
  toolName: string,
  fields: Record<string, unknown>,
): string | undefined {
  // A verb is a short word; an operation id (op_ee9caa80…) is never one.
  const key = OPERATION_ARGUMENT.find(
    (name) =>
      typeof fields[name] === 'string' && /^[\p{L}][\p{L}_-]{0,23}$/u.test(String(fields[name])),
  );
  if (!key) return undefined;
  const verb = String(fields[key]).replace(/[_-]+/gu, ' ').trim();
  // The first segment of a namespaced tool is its server (relay_files); trailing verbs
  // (relay_files_read) say less than the operation does.
  const segments = toolName.split(/[_.-]+/u).filter(Boolean);
  const rest = segments.length > 1 ? segments.slice(1) : segments;
  while (rest.length > 1 && VERB_SEGMENT.test(rest[rest.length - 1]!.toLowerCase())) rest.pop();
  const object = rest.join(' ');
  const known = knownOperationPhrase(verb.toLowerCase(), object.toLowerCase());
  if (known) return known;
  const phrase = object && object.toLowerCase() !== verb.toLowerCase() ? `${verb} ${object}` : verb;
  return phrase.charAt(0).toLocaleUpperCase() + phrase.slice(1);
}

/** Common operations on files and packages, said whole in the reader's language. */
function knownOperationPhrase(verb: string, object: string): string | undefined {
  if (object === 'files' || object === 'file') {
    switch (verb) {
      case 'upload':
        return t`Upload files`;
      case 'download':
        return t`Download files`;
      case 'list':
        return t`List files`;
      case 'read':
        return t`Read files`;
      case 'write':
        return t`Write files`;
      case 'delete':
      case 'remove':
        return t`Delete files`;
      case 'stage':
        return t`Stage files`;
    }
  }
  if (object === 'packages' || object === 'package') {
    switch (verb) {
      case 'stage':
        return t`Stage packages`;
      case 'remove':
      case 'delete':
        return t`Remove packages`;
      case 'install':
        return t`Install packages`;
      case 'list':
      case 'read':
        return t`List packages`;
    }
  }
  return undefined;
}

// "destructive tool call: fs_write_file", "shell command call: shell_bash", "external MCP tool call: …".
const LEGACY_TITLE = /^(?:[\p{L} ]+ )?(?:tool|command) call: (\S+)$/u;

/** The tool a legacy agent title ("destructive tool call: fs_write_file") names, if it is one. */
export function legacyToolCallName(title: string | undefined): string | undefined {
  return title ? LEGACY_TITLE.exec(title.trim())?.[1] : undefined;
}

/** A known operation in words; a connect request names its source when the input carries one. */
export function permissionOperationTitle(
  toolName: string,
  fields: Record<string, unknown> = {},
): string | undefined {
  if (toolName === 'connected_data_connect')
    return typeof fields.label === 'string' && fields.label.trim()
      ? t`Connect ${ph({ source: String(fields.label) })}`
      : t`Connect source`;
  if (toolName === 'connected_data_download') return t`Download source`;
  return permissionOperationLabel(toolName, fields) ?? TOOL_OPERATIONS[toolName]?.action;
}

const SAFE_ARGV_TOKEN = /^[A-Za-z0-9_./:@%+=-]+$/u;

function formatArgvToken(arg: string): string {
  if (arg.length === 0) return "''";
  if (SAFE_ARGV_TOKEN.test(arg)) return arg;
  return `'${arg.replaceAll("'", "'\\''")}'`;
}

function commandText(value: unknown): string {
  if (typeof value === 'string') return value.trim() ? value : '';
  if (Array.isArray(value)) {
    const parts = value.filter((item): item is string => typeof item === 'string');
    return parts.length ? parts.map(formatArgvToken).join(' ') : '';
  }
  return '';
}

function recordCommand(source: unknown): string {
  if (!source || typeof source !== 'object') return '';
  const record = source as Record<string, unknown>;
  return (
    commandText(record.command) ||
    commandText(record.cmd) ||
    commandText(record.shell_command) ||
    commandText(record.script_command)
  );
}

/** The command a permission would run and the computer it runs on, when the request names them. */
export function permissionCommand(interaction: PendingInteraction): {
  command: string;
  computer: string;
} {
  const access = interaction.payload?.access;
  const input = interaction.payload?.tool_call?.input;
  const fields =
    input && typeof input === 'object' ? (input as Record<string, unknown>) : undefined;
  const command =
    access?.command ||
    recordCommand(fields) ||
    recordCommand(fields?.raw_input) ||
    recordCommand(fields?.rawInput) ||
    '';
  const computer = access?.computer || interaction.payload?.execution?.computer || '';
  return { command, computer };
}
