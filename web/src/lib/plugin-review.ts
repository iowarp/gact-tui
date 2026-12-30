import {
  pluginSignInLineSchema,
  type PendingInteraction,
  type PluginSignInLine,
} from '@clio/core/v3';
import { vocab } from './brand-vocabulary';
import { t } from '@lingui/core/macro';

/** The tool whose permission asks to trust a flow's plugin before running it. */
export const RUN_FLOW_TOOL = 'run_flow';
/**
 * A permission input marked with this asks to trust a plugin the agent wrote before
 * it first reaches the conversation or a child (`offer_plugin`, `spawn_agent_task`).
 */
export const ADD_PLUGIN_TRUST = 'add_plugin';

/**
 * A permission to run a flow from a plugin that is not trusted yet: what the
 * card names (the flow, who wrote it, its file) and where its review is read.
 */
export interface FlowTrustRequest {
  /** `flow`: running one of its flows; `plugin`: using the plugin itself. */
  kind: 'flow' | 'plugin';
  flow: string;
  plugin: string;
  version: string;
  /** The plugin's author: the agent's own name, or a marketplace's. */
  author: string;
  authoredByAgent: boolean;
  /** The flow's file inside the plugin, relative to the plugin's folder. */
  file: string;
  /** `GET` address of the plugin's review; empty when the server named none. */
  reviewUrl: string;
  /** Where the plugin is used (`this conversation`, `a child`); empty for a flow run. */
  where: string;
  /** Executable files changed since a version the person trusted; null: never trusted. */
  changed: string[] | null;
  /** The person's sign-ins the plugin would use, each with the hosts it goes to. */
  signIns: PluginSignInLine[];
}

/** The flow-trust request a permission carries, or `undefined` for any other permission. */
export function flowTrustRequest(interaction: PendingInteraction): FlowTrustRequest | undefined {
  if (interaction.kind !== 'permission') return undefined;
  const call = interaction.payload?.tool_call;
  const input =
    call?.input && typeof call.input === 'object' && !Array.isArray(call.input)
      ? (call.input as Record<string, unknown>)
      : {};
  const kind =
    input['trust_kind'] === ADD_PLUGIN_TRUST
      ? 'plugin'
      : (call?.tool_name ?? interaction.source.tool_name) === RUN_FLOW_TOOL
        ? 'flow'
        : undefined;
  if (!kind) return undefined;
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  const plugin = text('plugin').trim();
  if (!plugin) return undefined;
  const changed = Array.isArray(input['changed_since_trusted'])
    ? (input['changed_since_trusted'] as unknown[]).filter(
        (path): path is string => typeof path === 'string',
      )
    : null;
  return {
    kind,
    flow: text('flow').trim() || plugin,
    plugin,
    version: text('version'),
    author: text('author').trim(),
    authoredByAgent: input['authored_by_clio'] === true,
    file: text('file').trim(),
    reviewUrl: text('review_url').trim(),
    where: text('where').trim(),
    changed,
    // A server older than sign-ins names none. One that cannot be read is an error, not silence.
    signIns: pluginSignInLineSchema.array().parse(input['sign_ins'] ?? []),
  };
}

/** Who wrote a flow's plugin, in words. */
export function flowTrustAuthor(request: FlowTrustRequest): string {
  const { agent } = vocab;
  if (request.authoredByAgent) return t`Authored by ${agent}`;
  const { author } = request;
  return author ? t`From ${author}` : t`From an unknown source`;
}

/** The last segment of a plugin-relative path (`flows/debate.py` -> `debate.py`). */
export function fileName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

/** What a plugin's code does by itself, in plain words. */
export function pluginReachLabel(reach: string): string {
  switch (reach) {
    case 'files':
      return t`Reads or writes files directly`;
    case 'network':
      return t`Uses the network directly`;
    case 'commands':
      return t`Runs commands`;
    case 'dynamic code':
      return t`Builds and runs code at run time, so its behaviour can't be read from the code alone`;
    default:
      return t`Reaches something this version cannot name (${reach})`;
  }
}

/** One line of the plugin's card: which sign-in it uses, and the hosts it goes to. */
export function pluginSignInSentence(
  line: Pick<PluginSignInLine, 'connection' | 'connection_title' | 'title' | 'name' | 'hosts'>,
): string {
  const hosts = line.hosts.join(', ');
  if (line.connection) {
    const connection = line.connection_title || line.connection;
    return t`Uses your saved connection: ${connection}, on ${hosts}`;
  }
  const secret = line.title || line.name;
  return t`Uses a secret you give it: ${secret}, on ${hosts}`;
}
