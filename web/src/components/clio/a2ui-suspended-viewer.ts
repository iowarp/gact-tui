import { useContext, useEffect, type RefObject } from 'react';
import type {
  A2uiCaptureRequest,
  A2uiViewerReadiness,
  A2uiViewerReport,
  A2UISurface,
} from '@clio/core/v3';
import { useRepository } from '@/hooks/use-repository';
import { captureVisualRequest, displayed, runCaptureBudget } from './a2ui-visual-viewer';
import { A2uiViewerReporter } from './a2ui-viewer-reporter';
import type { A2uiViewerLease } from './a2ui-viewer-lease';
import { TranscriptScrollContext } from './transcript-scroll-context';

/**
 * What a suspended surface reports: it is in the person's conversation, scrolled far
 * enough away that its renderer is unmounted. Like an off-screen gated viewer inside a
 * surface, it is ready for a capture, which mounts it out of sight and waits for its
 * maps, charts and meshes before taking pixels.
 */
const SUSPENDED_READINESS: A2uiViewerReadiness = { ready: true, state: 'ready', detail: '' };
export const SUSPENDED_VIEW_STATE = { suspended: true, readiness: SUSPENDED_READINESS } as const;

const SURFACE_ROOT = '[data-slot="a2ui-surface-root"]';
const SUSPENDED_CONTROL_REFUSAL =
  // i18n-ignore: returned to the agent, kept in English like other text sent to the agent
  'This view is scrolled out of the conversation, so its controls are not loaded. ' +
  // i18n-ignore: returned to the agent, kept in English like other text sent to the agent
  'Capture it to look at it, or revise the surface.';
// i18n-ignore: returned to the agent, kept in English like other text sent to the agent
const CHANGED_BEFORE_CAPTURE = 'The view changed before its capture could start.';

/** The surface's renderer, once the capture mount has committed it. */
export async function mountedSurfaceRoot(
  hostOrRef: HTMLElement | RefObject<HTMLDivElement | null>,
  matches: () => boolean,
) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const host = 'current' in hostOrRef ? hostOrRef.current : hostOrRef;
    const root = host?.querySelector<HTMLElement>(SURFACE_ROOT);
    if (root) return root;
    if (!matches()) break;
    await new Promise((resolve) => window.setTimeout(resolve, 100));
  }
  if (!matches()) throw new Error('The definition or viewer state changed before capture.');
  const host = 'current' in hostOrRef ? hostOrRef.current : hostOrRef;
  throw new Error(
    host?.querySelector('[role="alert"]')?.textContent ||
      'The surface did not render when it was mounted for the capture.',
  );
}

export { CHANGED_BEFORE_CAPTURE, SUSPENDED_CONTROL_REFUSAL };

/**
 * Keep a suspended transcript surface capturable. While the renderer is unmounted
 * (scrolled away), this viewer holds the surface's lease; a capture request mounts the
 * renderer off screen through `mountForCapture`, without moving the person's scroll
 * position or opening anything, captures it, and releases it again.
 */
const TRANSCRIPT_SUSPENDED_REPORT_MS = 250;

export function useSuspendedA2uiViewer(
  host: RefObject<HTMLDivElement | null>,
  surface: A2UISurface,
  lease: A2uiViewerLease,
  suspended: boolean,
  mountForCapture: (mounted: boolean) => void,
): void {
  const repository = useRepository();
  const transcriptScroll = useContext(TranscriptScrollContext);
  const { id: surfaceId, revision: surfaceRevision, session_id: sessionId } = surface;
  useEffect(() => {
    const node = host.current;
    if (!suspended || !node || !repository.reportA2uiViewer) return;
    let reporter: A2uiViewerReporter | undefined;
    let active = true;

    const startReporter = () => {
      if (!active || reporter) return;
      // A new epoch: the renderer's own state is no longer what this viewer reports.
      const epoch = lease.advance();
      const report = (): A2uiViewerReport => ({
        viewer_id: lease.viewerId,
        surface_id: surfaceId,
        revision: surfaceRevision,
        view_revision: epoch,
        artifact_id: '',
        state: SUSPENDED_VIEW_STATE,
        visible: displayed(node) && document.visibilityState === 'visible',
        ready: true,
      });
      const capture = async (request: A2uiCaptureRequest, signal: AbortSignal) => {
        const matches = () =>
          !signal.aborted &&
          lease.epoch === epoch &&
          request.revision === surfaceRevision &&
          request.view_revision === epoch;
        if (request.data_model_update)
          return {
            error: SUSPENDED_CONTROL_REFUSAL,
            view_revision: epoch,
            previous_view_revision: request.view_revision,
          };
        if (!matches()) return { error: CHANGED_BEFORE_CAPTURE };
        mountForCapture(true);
        try {
          const { png, error } = await runCaptureBudget(async () =>
            captureVisualRequest(await mountedSurfaceRoot(node, matches), request, matches),
          );
          return error ? { error } : { png_base64: png };
        } finally {
          mountForCapture(false);
        }
      };
      // As the mounted viewer: the same reporter, push or polling, answers each request.
      reporter = new A2uiViewerReporter({
        viewerId: lease.viewerId,
        watchChanges: false,
        initialDelayMs: transcriptScroll ? TRANSCRIPT_SUSPENDED_REPORT_MS : 0,
        shouldDeferKeepalive: transcriptScroll ? () => transcriptScroll.isScrolling() : undefined,
        report,
        post: (current, signal, keepalive) =>
          repository.reportA2uiViewer!(sessionId, current, signal, keepalive),
        respond: async (request, activeReporter) => {
          const outcome = await capture(request, activeReporter.signal);
          await activeReporter.send();
          await repository.completeA2uiCapture(
            sessionId,
            {
              request_id: request.request_id,
              viewer_id: lease.viewerId,
              revision: request.revision,
              view_revision: request.view_revision,
              ...outcome,
            },
            activeReporter.signal,
          );
        },
      });
    };

    if (!transcriptScroll?.isScrolling()) startReporter();
    const unsubscribeScroll = transcriptScroll?.subscribe(() => {
      if (transcriptScroll.isScrolling()) return;
      if (!reporter) startReporter();
      else reporter.flushDeferredKeepalive();
    });
    return () => {
      active = false;
      unsubscribeScroll?.();
      if (reporter) {
        reporter.stop();
        lease.advance();
      }
    };
  }, [
    host,
    lease,
    mountForCapture,
    repository,
    sessionId,
    surfaceId,
    surfaceRevision,
    suspended,
    transcriptScroll,
  ]);
}
