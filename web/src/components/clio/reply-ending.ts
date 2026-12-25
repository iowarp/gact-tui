import type { Message } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { turnSignInProvider } from '@/lib/turn-sign-in-provider';
import { replyEndedOnStall } from './model-stall';
import { replyFailureCode, replyFailureProviderLabel, replyFailureReason } from './reply-failure';

function errorDetail(message: Message, key: string): unknown {
  const details = message.error_info?.details;
  return typeof details === 'object' && details !== null
    ? (details as Record<string, unknown>)[key]
    : undefined;
}

/** The person cancelled this reply themselves; the service stopping is not that. */
export function replyCancelledByPerson(message: Message): boolean {
  const info = message.error_info;
  // The service stopping cancels a turn too (`reason: server_shutdown`); that is an
  // interruption the person did not ask for, so it is said, not shown as their cancel.
  if (errorDetail(message, 'reason') === 'server_shutdown') return false;
  return (
    info?.error === 'cancelled' ||
    (typeof info?.message === 'string' &&
      info.message.trim().toLowerCase() === 'turn cancelled by client')
  );
}

/**
 * An assistant message created for a turn that is still running and has not yet
 * streamed its first block or settled (e.g. external-agent setup hooks running
 * between `message.created` and the first part/delta).
 */
export function replyAwaitingFirstBlock(message: Message, active?: boolean): boolean {
  return (
    message.role === 'assistant' &&
    Boolean(active) &&
    message.blocks.length === 0 &&
    !message.completed_at &&
    !message.stop_reason &&
    !message.error_info
  );
}

/** The reply's row shows a notice of how it ended: an error part or the service's reason. */
export function replyStatesItsEnd(message: Message): boolean {
  const reason = message.error_info?.message;
  return (
    message.blocks.some((block) => block.type === 'error') ||
    (typeof reason === 'string' && reason.length > 0 && !replyCancelledByPerson(message))
  );
}

export interface ReplyEnding {
  errorCode?: string;
  errorMessage?: string;
  cancelledByPerson: boolean;
  interruptedByService: boolean;
  /** The service restarted mid-reply, resumed on its own, and the reply has since finished. */
  resumedAndFinished: boolean;
  /** Why it did not finish, in product copy; undefined when nothing is known. */
  failureReason?: string;
  retryable: boolean;
}

/**
 * How an assistant reply ended, as its row says it. `resumedBy` is the later reply
 * that continued it after a restart, when one exists.
 */
export function replyEnding(
  message: Message,
  resumedBy?: string,
  options?: { active?: boolean; scheduled?: boolean },
): ReplyEnding {
  const errorCode =
    typeof message.error_info?.error === 'string' ? message.error_info.error : undefined;
  const errorMessage =
    typeof message.error_info?.message === 'string' ? message.error_info.message : undefined;
  const stoppedByService =
    errorCode === 'cancelled' && errorDetail(message, 'reason') === 'server_shutdown';
  const restartInterrupted = errorCode === 'server_restart_interrupted';
  // The restart's recovery continues this turn by itself (`details.resuming`), so the
  // row says so and offers no Retry, which would ask for the same work again (CC-O1).
  const resuming = restartInterrupted && errorDetail(message, 'resuming') === true;
  const resumedAndFinished =
    restartInterrupted && (Boolean(resumedBy) || (resuming && !options?.active));
  const interruptedByService = stoppedByService || restartInterrupted;
  const cancelledByPerson = replyCancelledByPerson(message);
  const providerLabel =
    turnSignInProvider(message.error_info)?.label ??
    replyFailureProviderLabel(message.error_info);
  // Once a restart-interrupted reply has resumed and finished, show one quiet
  // past-tense note rather than a live alarm or a duplicate subtitle/body.
  const failureReason = stoppedByService
    ? t`The agent service stopped before this reply finished. Your request was kept.`
    : restartInterrupted
      ? resumedAndFinished
        ? undefined
        : resuming
          ? t`The agent service restarted before this reply finished. It is continuing on its own.`
          : t`The agent service restarted before this reply finished. Your request was kept, so you can retry it.`
      : // The stall notice above already says the model sent nothing and for how long.
        replyEndedOnStall(message)
        ? t`Steps that already finished are kept.`
        : replyFailureReason(replyFailureCode(message.error_info), errorMessage, {
            providerLabel,
            scheduled: options?.scheduled,
          });
  // A reply the service failed as recoverable (a timed-out model call: error_info
  // recoverable, recovery "retry") can be retried even when it streamed something
  // first; only the person's own cancellation is not offered again, and a reply the
  // restart resumes or already resumed is not retried, which would ask again (CC-O1).
  const awaitingFirstBlock = replyAwaitingFirstBlock(message, options?.active);
  const retryable =
    message.role === 'assistant' &&
    !awaitingFirstBlock &&
    !resumedBy &&
    !resuming &&
    (message.blocks.length === 0 ||
      message.blocks.some((block) => block.type === 'error' && block.recoverable) ||
      (message.error_info?.recoverable === true && !cancelledByPerson));
  return {
    errorCode,
    errorMessage,
    cancelledByPerson,
    interruptedByService,
    resumedAndFinished,
    failureReason,
    retryable,
  };
}
