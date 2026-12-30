import {
  TransportError,
  viewErrorReasonSchema,
  ViewProtocolError,
  type ViewErrorReason,
} from '@clio/core/v3';

/** What a page reads when the service refused or could not answer what it asked for. */
export function asViewFailure(error: unknown): ViewProtocolError {
  if (error instanceof ViewProtocolError) return error;
  const { code, message } =
    error instanceof TransportError ? error : { code: undefined, message: String(error) };
  const named = viewErrorReasonSchema.safeParse(code);
  const reason: ViewErrorReason = named.success
    ? named.data
    : code === 'native_response_too_large'
      ? 'too_large'
      : 'unavailable';
  return new ViewProtocolError(reason, message);
}
