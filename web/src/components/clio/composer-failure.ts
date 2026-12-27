import { TransportError } from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/** Server text that is a trace, a payload or a status line rather than a sentence. */
const TECHNICAL =
  /[{}[\]<>]|Traceback|Errno|Exception\b|Error:|KeyError|TypeError|ValueError|OSError|status \d{3}|Request failed with|https?:\/\/|\w+_\w+:/;

/**
 * Why a composer request failed, as one plain sentence. Unreachable services,
 * server faults and anything that reads like a trace or payload get fixed wording;
 * a short human sentence from the service is kept, since it is the "why".
 */
export function composerFailureReason(error: unknown, fallback: string): string {
  const refusal = storeRefusal(error);
  if (refusal) return refusal;
  if (error instanceof TransportError) {
    if (error.code === 'network_unavailable') return t`The service can't be reached.`;
    // The message names the agent's raw reference; the banner above says why it is missing.
    if (error.code === 'agent_unavailable') return t`This conversation’s agent isn’t installed.`;
    // CLIO refused the message because no agent is ready; whether it is still
    // starting or failed to start decides whether trying again can help.
    if (error.code === 'agent_not_available') {
      const status = agentStatus(error.details);
      if (status === 'failed') return t`The agent couldn’t start, so it can’t take messages.`;
      if (status === 'starting') return t`The agent is still starting. Try again in a moment.`;
      const said = humanFailureText(error.message);
      if (said) return said;
    }
    if (error.status && error.status >= 500) return t`The service hit an error.`;
  }
  if (unreadableReply(error)) return t`The service answered, but its reply could not be read.`;
  const message =
    error instanceof Error ? error.message.trim() : typeof error === 'string' ? error.trim() : '';
  return humanFailureText(message) ?? fallback;
}

/** `agent_status` from an `agent_not_available` refusal's details. */
function agentStatus(details: unknown): string | undefined {
  if (!details || typeof details !== 'object') return undefined;
  const status = (details as Record<string, unknown>)['agent_status'];
  return typeof status === 'string' ? status : undefined;
}

/**
 * The service answered with success but this client could not decode the reply.
 * Transports decode only a reply that arrived with an accepted status, so the
 * request may well have taken effect: it must never be reported as refused. The
 * schema error is matched by name, since `@clio/core` may resolve its own zod copy.
 */
export function unreadableReply(error: unknown): boolean {
  return error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError');
}

/** `text` when it reads as a short sentence for people; otherwise `undefined`. */
export function humanFailureText(
  text: string | undefined | null,
  maxLength = 160,
): string | undefined {
  const trimmed = text?.trim();
  if (!trimmed || trimmed.length > maxLength || TECHNICAL.test(trimmed)) return undefined;
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The typed refusal that means CLIO cannot record anything new (its store refuses writes). */
export const STORE_REFUSED = 'clio_core_writes_refused';
const STORE_REFUSALS = new Set([STORE_REFUSED]);

/**
 * The service's own sentence when a send was refused because CLIO's conversation
 * store refuses writes; `undefined` for any other failure. The sentence names the
 * store and what to do, so it is shown as sent rather than as "The service hit an error."
 */
export function storeRefusal(error: unknown): string | undefined {
  if (!(error instanceof TransportError) || !STORE_REFUSALS.has(error.code ?? '')) return undefined;
  return error.message.trim() || t`The conversation store is refusing writes.`;
}
