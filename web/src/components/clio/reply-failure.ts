import type { Message } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { providerDisplayName } from '@/lib/provider-presentation';
import { humanFailureText } from './composer-failure';
import { humanizeProtocolValue } from './presentation-labels';

/**
 * Typed reasons for a reply that failed because the conversation's saved context
 * (the record of what the agent has seen) could not be read back. Retrying cannot
 * fix them; going back to before the damage, or continuing in a copy, can.
 */
const STORED_CONTEXT_FAILURES = new Set(['context_fold_failed', 'arc_context_read_failed']);

function details(errorInfo: Record<string, unknown> | undefined): Record<string, unknown> {
  const raw = errorInfo?.details;
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
}

/**
 * The failure's own code: `details.reason` when the service typed it, else `error`.
 * Replies recorded before the service carried the reason keep the fold failure's own
 * record (`problem` and `segment_id`), which names it as well.
 */
export function replyFailureCode(errorInfo: Record<string, unknown> | undefined): string {
  const record = details(errorInfo);
  if (typeof record.reason === 'string' && record.reason) return record.reason;
  if (typeof record.problem === 'string' && typeof record.segment_id === 'string')
    return 'context_fold_failed';
  return typeof errorInfo?.error === 'string' ? errorInfo.error : '';
}

/** Identifiers a sentence for people does not contain (`unanswered_call`, a record id). */
const IDENTIFIER = /\b[a-z]+_[a-z\d_]+\b|\b[\da-f]{8}-[\da-f]{4}-/u;

/** The longest first sentence of a provider's own message shown in the reply's row. */
const PROVIDER_SENTENCE_CHARS = 300;

function peopleSentence(text: string | undefined, maxLength?: number): string | undefined {
  return text && !IDENTIFIER.test(text) ? humanFailureText(text, maxLength) : undefined;
}

/** The first sentence of `text`, as written. */
function firstSentence(text: string): string {
  return text.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}])/u, 1)[0] ?? text;
}

/** True when the reply failed on the conversation's saved context. */
export function storedContextFailed(errorInfo: Record<string, unknown> | undefined): boolean {
  return STORED_CONTEXT_FAILURES.has(replyFailureCode(errorInfo));
}

const PROVIDER_NOT_INSTALLED_PATTERN =
  /support is not installed on the connected agent|No module named ['"]copilot['"]|could not install GitHub Copilot support/iu;

/** True when the reply failed because the provider's SDK/support package is not installed. */
export function replyFailureNeedsProviderInstall(
  errorInfo: Record<string, unknown> | undefined,
): boolean {
  if (!errorInfo) return false;
  if (replyFailureCode(errorInfo) === 'provider_not_installed') return true;
  const record = details(errorInfo);
  if (
    Array.isArray(record.recovery_actions) &&
    record.recovery_actions.includes('install_provider_support')
  )
    return true;
  const message = typeof errorInfo.message === 'string' ? errorInfo.message : '';
  return PROVIDER_NOT_INSTALLED_PATTERN.test(message);
}

/** Provider display label carried on `error_info.details`, or inferred from a known SDK error. */
export function replyFailureProviderLabel(
  errorInfo: Record<string, unknown> | undefined,
): string | undefined {
  if (!errorInfo) return undefined;
  const record = details(errorInfo);
  if (typeof record.provider_label === 'string' && record.provider_label.trim())
    return record.provider_label.trim();
  if (typeof record.provider_id === 'string' && record.provider_id.trim())
    return providerDisplayName(undefined, record.provider_id.trim());
  const message = typeof errorInfo.message === 'string' ? errorInfo.message : '';
  if (/copilot/iu.test(message)) return providerDisplayName(undefined, 'copilot');
  return undefined;
}

/**
 * Action button labels matching `replyFailureReason` so the prose ("then retry" /
 * "then run it again") and the button always agree from one source.
 */
export function replyFailureActionLabels(scheduled: boolean): {
  label: string;
  busyLabel: string;
} {
  return scheduled
    ? { label: t`Run again`, busyLabel: t`Running…` }
    : { label: t`Retry`, busyLabel: t`Retrying` };
}

/**
 * Why a reply failed, as one sentence for people. A typed code CLIO knows gets fixed
 * wording; otherwise the service's own sentence when it reads as one, else the code.
 */
export function replyFailureReason(
  code: string,
  message: string | undefined,
  options?: { providerLabel?: string; scheduled?: boolean },
): string | undefined {
  const cleaned = message?.replace(/^agent\.forward raised:\s*/iu, '').trim();
  if (
    code === 'provider_not_installed' ||
    (cleaned && PROVIDER_NOT_INSTALLED_PATTERN.test(cleaned))
  ) {
    const provider =
      options?.providerLabel?.trim() ||
      (cleaned && /copilot/iu.test(cleaned)
        ? providerDisplayName(undefined, 'copilot')
        : undefined);
    return provider
      ? t`${ph({ provider })} support is not installed on the connected agent. Install it from Models, then try again.`
      : t`This model provider’s support is not installed on the connected agent. Install it from Models, then try again.`;
  }
  if (code === 'provider_auth_required' || code === 'github_not_linked') {
    const provider = options?.providerLabel?.trim();
    if (options?.scheduled) {
      return provider
        ? t`${ph({ provider })} needs a sign-in before this automation can run. Sign in below, then run it again.`
        : t`This model provider needs a sign-in before this automation can run. Sign in below, then run it again.`;
    }
    return provider
      ? t`${ph({ provider })} needs a sign-in before it can reply. Sign in below, then retry.`
      : t`This model provider needs a sign-in before it can reply. Sign in below, then retry.`;
  }
  if (code === 'context_fold_failed')
    return t`Part of this conversation’s saved history can’t be read back, so the agent can’t continue from it.`;
  if (code === 'arc_context_read_failed')
    return t`This conversation’s saved history couldn’t be read.`;
  if (code === 'arc_context_write_failed')
    return t`This conversation’s progress couldn’t be saved.`;
  // A provider's message is its own words; when it goes on past one short sentence
  // (advice for developers, the HTTP status), its first sentence still stands alone.
  const sentence =
    peopleSentence(cleaned) ??
    (code === 'provider_error' && cleaned
      ? peopleSentence(firstSentence(cleaned), PROVIDER_SENTENCE_CHARS)
      : undefined);
  if (sentence) return sentence;
  if (code && code !== 'agent_error') return humanizeProtocolValue(code);
  return cleaned ? t`The service hit an error.` : undefined;
}

/** Where a failed reply's conversation can be taken back to, or copied from. */
export interface ReplyRecoveryPoint {
  /** The last reply before the damaged part: rewinding there removes it. */
  rewindTo?: string;
  /** The last reply that loaded: a copy through it starts from the readable transcript. */
  copyFrom?: string;
}

/**
 * For each reply that failed on the saved context, the replies to recover from. The
 * service names the turn that recorded the unreadable part (`details.turn_id`); the
 * rewind point is the last good reply before that turn's first message.
 */
export function replyRecoveryPoints(
  messages: readonly Message[],
): ReadonlyMap<string, ReplyRecoveryPoint> {
  const points = new Map<string, ReplyRecoveryPoint>();
  messages.forEach((message, index) => {
    if (message.role !== 'assistant' || !storedContextFailed(message.error_info)) return;
    // A conversation that answered again since has nothing left to recover.
    if (messages.slice(index + 1).some((row) => row.role === 'assistant' && !row.error_info))
      return;
    const earlier = messages.slice(0, index);
    const damaged = details(message.error_info).turn_id;
    const firstDamaged =
      typeof damaged === 'string' && damaged
        ? earlier.findIndex((row) => (row.turn_id ?? row.id) === damaged)
        : -1;
    const good = (rows: readonly Message[]) =>
      rows.findLast((row) => row.role === 'assistant' && !row.error_info)?.id;
    const point = {
      rewindTo: good(firstDamaged >= 0 ? earlier.slice(0, firstDamaged) : earlier),
      copyFrom: good(earlier),
    };
    if (point.rewindTo || point.copyFrom) points.set(message.id, point);
  });
  return points;
}
