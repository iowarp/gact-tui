import { TaskCancellationError } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { isExternalAgentSessionChangedError } from './external-agents';

/**
 * Detect a Zod / wire-schema validation error whose raw `message` is a JSON
 * array of validation issues (e.g. `[{ "code": "invalid_type", ... }]`).
 */
export function isSchemaValidationError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'ZodError') return true;
  const trimmed = error.message.trim();
  if (!trimmed.startsWith('[')) return false;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      typeof parsed[0] === 'object' &&
      parsed[0] !== null &&
      'code' in parsed[0] &&
      'path' in parsed[0]
    );
  } catch {
    return false;
  }
}

function formatTaskCancellationItem(handle: string, code: string): string {
  if (code === 'stale_task_turn') {
    return t`This task has already moved on to a newer turn.`;
  }
  if (code === 'task_cancellation_pending') {
    return t`Cancellation is already in progress for this task.`;
  }
  return `${handle}: ${code}`;
}

/**
 * Readable localized explanation for structured task cancellation errors,
 * preserving unknown backend error messages verbatim.
 */
export function formatTaskCancellationError(error: unknown): string {
  if (error instanceof TaskCancellationError && error.errors.length > 0) {
    const messages: string[] = [];
    for (const item of error.errors) {
      const formatted = formatTaskCancellationItem(item.handle, item.error);
      if (!messages.includes(formatted)) messages.push(formatted);
    }
    return messages.join('; ');
  }
  return friendlyErrorMessage(error);
}

const RAW_ERROR_CODE_RE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/u;
const RAW_HTTP_STATUS_RE = /^(?:http\s+\d{3}|request failed(?:\s+with\s+status\s+\d{3})?)$/iu;

/**
 * Readable localized explanation for external-agent setting failures, preserving
 * other backend error messages verbatim.
 */
export function formatExternalAgentSettingError(error: unknown): string {
  if (isExternalAgentSessionChangedError(error)) {
    return t`The connected agent reconnected while saving this setting. Refreshing current settings.`;
  }
  return friendlyErrorMessage(error, t`Could not update agent setting`);
}

/**
 * Readable localized title and optional plain-language detail for failed
 * external-agent settings reads (cold loads and refreshes).
 */
export function formatExternalAgentSettingsReadError(
  error: unknown,
  hasSavedSettings = false,
): { title: string; detail?: string } {
  const title = hasSavedSettings
    ? t`Could not refresh agent settings.`
    : t`Could not load agent settings.`;

  if (isExternalAgentSessionChangedError(error)) {
    return {
      title,
      detail: t`The connected agent reconnected. Retry to load current settings.`,
    };
  }

  if (isSchemaValidationError(error)) {
    return {
      title,
      detail: t`The service returned data this version could not read.`,
    };
  }

  if (error instanceof Error) {
    const trimmed = error.message.trim();
    if (
      trimmed &&
      !trimmed.startsWith('{') &&
      !trimmed.startsWith('[') &&
      !RAW_ERROR_CODE_RE.test(trimmed) &&
      !RAW_HTTP_STATUS_RE.test(trimmed)
    ) {
      return { title, detail: trimmed };
    }
  }

  return { title };
}

/**
 * Plain-language error description suitable for a toast or inline banner.
 * Never returns raw schema validation JSON or serialized object dumps.
 */
export function friendlyErrorMessage(error: unknown, fallback?: string): string {
  if (error instanceof TaskCancellationError && error.errors.length > 0) {
    return formatTaskCancellationError(error);
  }
  if (isExternalAgentSessionChangedError(error)) {
    return formatExternalAgentSettingError(error);
  }
  if (isSchemaValidationError(error)) {
    return t`The service returned data this version could not read.`;
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim();
    if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      return trimmed;
    }
  }
  return fallback ?? t`Something went wrong while contacting the service.`;
}

/** Raw technical error text for a one-click "Details" view. */
export function technicalErrorDetail(error: unknown): string | undefined {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === 'string' && error.trim()) return error.trim();
  return undefined;
}
