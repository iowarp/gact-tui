/**
 * How an MCP server's preparation for a conversation reads to a person.
 *
 * The agent prepares a conversation's servers in the background: it installs a
 * server's software, starts it and lists its tools, or connects it. A failure
 * arrives as a typed reason; this module turns that reason into a plain sentence
 * and keeps the reason itself, with the agent's detail, for a Details disclosure.
 */
import type { McpServerDefinition } from '@clio/core/v3';
import type { ClioStatusValue } from '@/components/clio/status';
import { ph, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

/** What the server is doing while it is prepared, in a person's words. */
/** A preparation phase's short label and the sentence that says what it is doing. */
const PHASES: Record<string, { label: string; sentence: string }> = {
  provision: {
    label: t`Preparing (installing)`,
    sentence: t`Installing the server for this conversation; its tools join when it is ready.`,
  },
  launch: {
    label: t`Preparing (starting)`,
    sentence: t`Starting the server for this conversation; its tools join when it is ready.`,
  },
  connect: {
    label: t`Preparing (connecting)`,
    sentence: t`Connecting the server for this conversation; its tools join when it is ready.`,
  },
};

/** Why a server could not be prepared, in a person's words. */
const REASON_SENTENCES: Record<string, string> = {
  mcp_prepare_launcher_missing: t`The program that runs this server is not installed on the agent’s computer.`,
  mcp_prepare_provision_failed: t`The server’s software could not be installed.`,
  mcp_prepare_provision_no_progress: t`Installing the server’s software stopped making progress.`,
  mcp_prepare_start_failed: t`The server did not start, or it closed its connection.`,
  mcp_prepare_start_no_progress: t`The server stopped responding while it was starting.`,
  mcp_prepare_cache_lock_timeout: t`Another server’s installation held up this one for too long.`,
  launcher_cache_lock_timeout: t`Another server’s installation held up this one for too long.`,
  mcp_namespace_discovery_unreachable: t`The server could not be reached.`,
  mcp_namespace_discovery_timeout: t`The server did not answer in time.`,
};

const UNKNOWN_FAILURE = t`The server could not be prepared.`;

/** The reason a start fails when the operating system refuses to run the program. */
export const BLOCKED_BY_SYSTEM_POLICY = 'blocked_by_system_policy';

/**
 * The sentence for a program this computer's security policy refused to run. The file is
 * named when the agent's detail has it; either way the person is told that is not ours to override.
 */
export function blockedBySystemPolicySentence(file?: string): string {
  const agent = vocab.agent;
  const named = file?.trim().split(/\r?\n/u)[0]?.trim();
  return named
    ? t`This computer’s security policy refused to run ‘${ph({ file: named })}’. ${ph({ agent })} cannot override that.`
    : t`This computer’s security policy refused to run the program. ${ph({ agent })} cannot override that.`;
}

/** A plain sentence for a typed preparation failure (never the reason token itself). */
export function preparationReasonSentence(reason: string | undefined, detail?: string): string {
  if (reason === BLOCKED_BY_SYSTEM_POLICY) return blockedBySystemPolicySentence(detail);
  return (reason && REASON_SENTENCES[reason]) || UNKNOWN_FAILURE;
}

/** The server's preparation, when the agent reported one that is not finished well. */
export interface McpServerPreparationView {
  /** `preparing` or `failed`. */
  state: 'preparing' | 'failed';
  /** Short status words, such as "Preparing (installing)" or "Failed". */
  label: string;
  value: ClioStatusValue;
  /** One sentence a person can act on. */
  sentence: string;
  /** The typed reason, shown only inside Details. */
  reason?: string;
  /** The agent's technical detail, shown only inside Details. */
  detail?: string;
}

/**
 * The preparation to show for ``server``, or ``undefined`` when it is ready, not
 * started yet, or reported no preparation.
 */
export function mcpServerPreparation(
  server: McpServerDefinition | undefined,
): McpServerPreparationView | undefined {
  if (!server || server.status === 'ready') return undefined;
  const preparation = server.preparation;
  if (server.status === 'preparing' || preparation?.state === 'preparing') {
    const phase = PHASES[preparation?.phase ?? ''];
    const retrying = Boolean(preparation?.reason);
    return {
      state: 'preparing',
      label: phase?.label ?? t`Preparing`,
      value: 'connecting',
      sentence: retrying
        ? t`${ph({ reason: preparationReasonSentence(preparation?.reason, preparation?.detail) })} Trying again.`
        : (phase?.sentence ??
          t`Preparing the server for this conversation; its tools join when it is ready.`),
      reason: preparation?.reason,
      detail: preparation?.detail,
    };
  }
  if (server.status === 'failed' || preparation?.state === 'failed') {
    const reason = server.reason || preparation?.reason;
    return {
      state: 'failed',
      label: t`Failed`,
      value: 'failed',
      sentence: preparationReasonSentence(reason, preparation?.detail),
      reason,
      detail: preparation?.detail,
    };
  }
  return undefined;
}

/**
 * The server's name inside its conversation, when it can be reconnected there: a
 * server the conversation's agent brings, listed for that conversation.
 */
export function reconnectableNamespace(server: McpServerDefinition | undefined): string {
  if (!server?.session_id || !server.id.startsWith('session_mcp_')) return '';
  return server.name;
}

/** Whether any server in ``servers`` is being prepared right now. */
export function anyServerPreparing(servers: readonly McpServerDefinition[] | undefined): boolean {
  return (servers ?? []).some((server) => mcpServerPreparation(server)?.state === 'preparing');
}
