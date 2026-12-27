import { TransportError } from '@clio/core/v3';
import { vocab } from '@/lib/brand-vocabulary';
import { t } from '@lingui/core/macro';

function transportErrorOf(error: unknown): TransportError | undefined {
  if (error instanceof TransportError) return error;
  if (error instanceof Error && error.cause instanceof TransportError) return error.cause;
  return undefined;
}

function nonEmptyStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function partialEraseDetails(error: unknown): Record<string, unknown> | undefined {
  const transportError = transportErrorOf(error);
  if (!transportError) return undefined;
  const details = asRecord(transportError.details);
  const nestedErase = asRecord(details?.session_erase);
  if (
    transportError.code === 'session_erase_failed' ||
    transportError.code === 'transcript_erase_failed'
  ) {
    return details ?? {};
  }
  if (nestedErase) {
    return nestedErase;
  }
  if (details && nonEmptyStrings(details.deleted_session_ids).length > 0) {
    return details;
  }
  if (
    (transportError.status ?? 0) >= 500 &&
    details &&
    typeof details.restore_unconfirmed === 'boolean'
  ) {
    return details;
  }
  return undefined;
}

/**
 * True when deletion failed after messages, stores, or an owned child may
 * already have been removed (e.g. `session_erase_failed` with or without
 * `restore_unconfirmed`, `transcript_erase_failed`, a refusal carrying
 * `details.session_erase`, or any failure reporting `details.deleted_session_ids`).
 * The local view must refresh from the service and must not promise the
 * conversation was kept.
 */
export function isPartialSessionDeleteFailure(error: unknown): boolean {
  return partialEraseDetails(error) !== undefined;
}

/**
 * Session IDs named by a partial-erase failure payload (`session_id` and any
 * confirmed-deleted `deleted_session_ids`, at top-level or under `session_erase`).
 */
export function partialSessionDeleteAffectedIds(error: unknown): string[] {
  const transportError = transportErrorOf(error);
  if (!transportError) return [];
  const details = asRecord(transportError.details);
  const nestedErase = asRecord(details?.session_erase);
  const ids = new Set<string>();
  for (const source of [details, nestedErase]) {
    if (!source) continue;
    if (typeof source.session_id === 'string' && source.session_id.length > 0) {
      ids.add(source.session_id);
    }
    for (const id of nonEmptyStrings(source.deleted_session_ids)) {
      ids.add(id);
    }
  }
  return [...ids];
}

/**
 * The words for a refused delete, from the service's error code.
 *
 * The service settles a stopped conversation's held request itself, so a refusal for
 * active work means work a conversation started is still running. Removing a
 * workspace deletes its conversations, so it waits for the same work.
 */
export function deleteFailure(error: unknown): string {
  const transportError = transportErrorOf(error);
  if (transportError && !isPartialSessionDeleteFailure(error)) {
    if (transportError.code === 'session_has_active_work') {
      return t`Work this conversation started is still running. Wait for it to finish or cancel it, then delete the conversation.`;
    }
    if (transportError.code === 'workspace_has_active_work') {
      const workspace = vocab.workspace;
      return t`Work started by a conversation in this ${workspace} is still running. Wait for it to finish or cancel it, then remove the ${workspace}.`;
    }
  }
  return error instanceof Error ? error.message : String(error);
}
