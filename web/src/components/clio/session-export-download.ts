import type { SessionExportMode, SessionExportOptions } from '@clio/core/v3';
import { toast } from 'sonner';
import type { ResourceActions } from './resource-dialogs';
import { downloadPreparedExport } from '@clio/view-kit/a2ui/surface-export';
import { ph, t } from '@lingui/core/macro';

function failureReason(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return t`The service gave no reason.`;
}

/** Says, plainly and until dismissed, that a prepared download did not arrive. */
export function reportUnavailablePreparedExport(filename: string) {
  return (serviceMessage: string | undefined) => {
    toast.error(
      serviceMessage
        ? t`Couldn't download ${filename}: ${ph({ reason: serviceMessage })} Export it again.`
        : t`Couldn't download ${filename}: the service did not send the file. Export it again.`,
      { duration: Infinity, closeButton: true },
    );
  };
}

/** Prepare and download the same service export from either session menu. */
export async function downloadSessionExport(
  actions: ResourceActions,
  endpoint: string,
  sessionId: string,
  title: string,
  mode: SessionExportMode,
  options?: SessionExportOptions,
  canDeliver: () => boolean = () => true,
): Promise<void> {
  const format = mode === 'transcript' ? 'HTML' : 'ZIP';
  const preparing = toast.loading(t`Preparing ${ph({ format })} export for ${title}…`);
  let prepared: Awaited<ReturnType<ResourceActions['exportSession']>>;
  try {
    prepared = await actions.exportSession(sessionId, mode, options);
  } catch (error) {
    // Callers show this message; keep the service's own reason in it and the cause.
    throw new Error(
      t`Couldn't export ${title} as ${ph({ format })}: ${ph({ reason: failureReason(error) })}`,
      { cause: error },
    );
  } finally {
    toast.dismiss(preparing);
  }
  if (!canDeliver()) return;
  downloadPreparedExport(endpoint, prepared, (serviceMessage) => {
    if (!canDeliver()) return;
    reportUnavailablePreparedExport(prepared.filename)(serviceMessage);
  });
}
