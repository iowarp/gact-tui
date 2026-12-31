import {
  extractClosedViewRecord,
  TransportError,
  type ClosedViewReason,
  type ClosedViewRecord,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/**
 * One typed, plain-language reason a referenced file cannot be shown. `code`
 * is stable (tests and diagnostics key on it); `message` is what the card
 * says, in product language, never a raw URI or wire vocabulary.
 */
export interface A2uiReferenceFailure {
  code: string;
  message: string;
  /** Present when the backing live view or service ended and returned a typed closed-view record. */
  closedView?: ClosedViewRecord;
}

const CLOSED_VIEW_REASON_BY_CODE: Record<string, ClosedViewReason> = {
  mcp_app_run_ended: 'run_ended',
  mcp_app_server_stopped: 'server_stopped',
  mcp_app_replaced: 'replaced',
  mcp_app_expired: 'expired',
  mcp_app_closed: 'closed',
};

const MESSAGES: Record<string, string> = {
  session_unavailable: t`This view is not attached to a conversation, so its files cannot be loaded.`,
  reference_not_found: t`This file is not registered on the connected service.`,
  not_found: t`The connected service no longer has this file.`,
  reference_uri_invalid: t`This reference does not name a file the service recognizes.`,
  reference_workspace_unresolved: t`This file belongs to a workspace this conversation cannot reach.`,
  authentication_required: t`The connected service did not accept this viewer’s access token.`,
  forbidden: t`The connected service refused access to this file.`,
  path_outside_workspace: t`The connected service refused access to this file.`,
  integrity_violation: t`The saved file no longer matches its recorded contents.`,
  resource_not_ready: t`This file is still uploading or being processed.`,
  timeout: t`Loading this file timed out.`,
  unreachable: t`The connected service could not be reached to load this file.`,
  undisplayable: t`The file was retrieved but could not be displayed here.`,
};

/** Wording for a failure code the service or the renderer reported. */
export function referenceFailure(code: string, fallback?: string): A2uiReferenceFailure {
  return { code, message: MESSAGES[code] ?? fallback ?? t`This file could not be loaded.` };
}

/** Classifies a resolve/read error into a typed, plain reason. */
export function describeReferenceError(error: unknown): A2uiReferenceFailure {
  if (error instanceof TransportError) {
    const closedView = extractClosedViewRecord(error.details);
    if (closedView) {
      return {
        code: error.code ?? closedView.reason_code ?? 'mcp_app_closed',
        message: closedView.message || error.message || MESSAGES.not_found,
        closedView,
      };
    }
    if (error.code && error.code in CLOSED_VIEW_REASON_BY_CODE) {
      const reason = CLOSED_VIEW_REASON_BY_CODE[error.code] ?? 'closed';
      return {
        code: error.code,
        message: error.message || MESSAGES.not_found,
        closedView: {
          app_instance_id: '',
          service_name: '',
          tool_name: '',
          label: '',
          site: '',
          data_paths: [],
          run_id: '',
          reason,
          reason_code: error.code,
          message: error.message || '',
          closed_at: '',
          frames: [],
          last_frame: null,
        },
      };
    }
    if (error.code && MESSAGES[error.code]) return referenceFailure(error.code);
    if (error.status === 401) return referenceFailure('authentication_required');
    if (error.status === 403) return referenceFailure('forbidden');
    if (error.status === 404) return referenceFailure('not_found');
    if (error.status === undefined) return referenceFailure('unreachable');
    return referenceFailure(error.code ?? `http_${error.status}`, error.message);
  }
  return referenceFailure('unreachable', error instanceof Error ? error.message : undefined);
}
