import { t } from '@lingui/core/macro';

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

/**
 * Plain-language error description suitable for a toast or inline banner.
 * Never returns raw schema validation JSON or serialized object dumps.
 */
export function friendlyErrorMessage(error: unknown, fallback?: string): string {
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
