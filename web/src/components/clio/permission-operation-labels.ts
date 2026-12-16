import type { PendingInteraction } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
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
  // A coding engine's tool calls are named by their ACP kind (gact/acp/permission_relay.py).
  'acp:read': t`Read file`,
  'acp:edit': t`Edit file`,
  'acp:delete': t`Delete file`,
  'acp:move': t`Move file`,
  'acp:search': t`Search files`,
  'acp:execute': t`Run command`,
  'acp:fetch': t`Read web source`,
  relay_cancel: t`Cancel a job or stop a service`,
  'gact.schedule.delete': t`Delete automation`,
};

/**
 * What a coding engine's tool call asks for. The relay forwards the engine's own title,
 * the files it names (`locations`) and a capped JSON excerpt of its input, so a command
 * is read only from an excerpt that is whole.
 */
export function acpToolInput(input: Record<string, unknown>): {
  title: string;
  command: string;
  locations: string[];
} {
  const locations = Array.isArray(input.locations)
    ? input.locations.filter((value): value is string => typeof value === 'string')
    : [];
  let raw: unknown;
  try {
    raw = typeof input.input_excerpt === 'string' ? JSON.parse(input.input_excerpt) : undefined;
  } catch {
    raw = undefined; // A cut excerpt names no command; its title still says what runs.
  }
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).command : '';
  const command = Array.isArray(value)
    ? value.filter((part) => typeof part === 'string').join(' ')
    : typeof value === 'string'
      ? value
      : '';
  return { title: typeof input.title === 'string' ? input.title : '', command, locations };
}

/** Name a known operation without changing an unknown tool's supplied title. */
export function permissionOperationLabel(
  name: string,
  input: Record<string, unknown> = {},
): string | undefined {
  if (name === 'web_fetch' && input.to_file === true) return t`Save web source`;
  if (name === 'browser_host' && typeof input.host === 'string' && input.host.trim())
    return t`Let the browser load ${ph({ host: input.host.trim() })}`;
  if (name === 'network_egress') return egressTitle(input);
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
  if (toolName?.startsWith('acp:'))
    return permissionOperationLabel(toolName) || acpToolInput(fields).title || interaction.title;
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
  if (curated) return curated;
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

/** The command a permission would run and the computer it runs on, when the request names them. */
export function permissionCommand(interaction: PendingInteraction): {
  command: string;
  computer: string;
} {
  const access = interaction.payload?.access;
  const input = interaction.payload?.tool_call?.input;
  const fields = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const toolName = interaction.payload?.tool_call?.tool_name ?? interaction.source.tool_name;
  const command =
    access?.command ||
    (typeof fields.command === 'string' ? fields.command : '') ||
    (toolName?.startsWith('acp:') ? acpToolInput(fields).command : '');
  const computer = access?.computer || interaction.payload?.execution?.computer || '';
  return { command, computer };
}
