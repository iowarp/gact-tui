import { useCallback, useEffect, useState } from 'react';
import {
  TransportError,
  type ClioRepository,
  type ViewFileSource,
  type ViewOpening,
  type ViewPlacement,
} from '@clio/core/v3';
import { fileWasShown } from './shown-files';
import { viewEngine } from './view-engine';

/** Which view to open, and what on. */
export interface ViewTarget {
  workspaceId: string;
  /** `<plugin>/<view>`. */
  view: string;
  placement: ViewPlacement;
  /** The conversation it is in, or a left-bar page's own context. */
  sessionId: string | null;
  /** Exactly for a viewer. */
  file: ViewFileSource | null;
}

export type OpeningState =
  | { status: 'opening' }
  | { status: 'open'; opening: ViewOpening }
  | { status: 'failed'; code: string | undefined; message: string };

/** Well within the lease, also where a browser slows a hidden window's timers to one a minute. */
const RENEW_MS = 30_000;

/**
 * One opening for as long as the view is mounted: opened, renewed, and closed when it goes. An
 * opening that ended meanwhile (a computer that slept, a service that restarted, a plugin that
 * was updated) is opened again, and when that is refused the reason is what shows.
 */
export function useViewOpening(repository: ClioRepository, target: ViewTarget) {
  const { workspaceId, view, placement, sessionId } = target;
  const file = JSON.stringify(target.file);
  const [state, setState] = useState<OpeningState>({ status: 'opening' });
  const [attempt, setAttempt] = useState(0);
  const reopen = useCallback(() => {
    setState({ status: 'opening' });
    setAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let opened: ViewOpening | undefined;
    const close = () => {
      if (opened) void repository.closeView(opened).catch(() => undefined);
      opened = undefined;
    };
    viewEngine()
      .then((engine) =>
        repository.openView(workspaceId, {
          engine,
          view,
          placement,
          session_id: sessionId,
          file: JSON.parse(file) as ViewFileSource | null,
        }),
      )
      .then(
        (opening) => {
          opened = opening;
          // Asked for by a mount that is gone: it is closed here, not left to its lease.
          if (controller.signal.aborted) close();
          else {
            fileWasShown(opening, JSON.parse(file) as ViewFileSource | null);
            setState({ status: 'open', opening });
          }
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setState({
            status: 'failed',
            code: error instanceof TransportError ? error.code : undefined,
            message: error instanceof Error ? error.message : String(error),
          });
        },
      );
    window.addEventListener('pagehide', close);
    return () => {
      controller.abort();
      window.removeEventListener('pagehide', close);
      close();
    };
  }, [attempt, file, placement, repository, sessionId, view, workspaceId]);

  const opening = state.status === 'open' ? state.opening : undefined;
  const renew = useCallback(() => {
    if (!opening) return;
    repository.renewView(opening).catch((error: unknown) => {
      // A service that cannot be reached now may still be there before the lease runs out.
      if (error instanceof TransportError && error.code === 'view_closed') reopen();
    });
  }, [opening, reopen, repository]);
  useEffect(() => {
    if (!opening) return;
    const timer = window.setInterval(renew, RENEW_MS);
    return () => window.clearInterval(timer);
  }, [opening, renew]);

  return { state, reopen, renew };
}
