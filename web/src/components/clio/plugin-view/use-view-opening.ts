import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TransportError,
  type ClioRepository,
  type ViewFileSource,
  type ViewOpening,
  type ViewPlacement,
} from '@clio/core/v3';
import { fileWasShown } from './shown-files';
import { onUnsaved, unsavedOf } from './unsaved';
import { viewEngine } from './view-engine';
import { onPluginsChanged } from './view-events';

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
  | {
      status: 'open';
      opening: ViewOpening;
      /** It took the place of one that ended, or of the version before (`updated`). */
      resumed?: 'updated' | 'reopened';
      /** Why it stays where another should be: the person has edits in it that are not saved. */
      kept?: ViewKeptWhy;
    }
  | {
      status: 'failed';
      code: string | undefined;
      message: string;
    };

/**
 * Its plugin has a new version; the service ended the opening, which can save nothing more; or
 * its plugin is turned off, removed or not trusted (yet), so the page is not shown.
 */
export type ViewKeptWhy = 'updated' | 'ended' | 'off';

/** Well within the lease, also where a browser slows a hidden window's timers to one a minute. */
const RENEW_MS = 30_000;

/**
 * One opening for as long as the view is mounted: opened, renewed, and closed when it goes.
 *
 * A view that is open takes the new version of its plugin as soon as that is in use, and one that
 * ended meanwhile (a computer that slept, a service that restarted) is opened again: the new
 * opening takes the place of the old one, which stays until then. Where the person has edits that
 * are not saved, the old one is kept until they are, or until the person lets them go (`replace`).
 * When opening is refused (a plugin turned off, removed or not trusted), the reason is what shows,
 * until the plugins change again.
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
  const replacing = useRef<() => void>(() => undefined);
  const replace = useCallback(() => replacing.current(), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const source = JSON.parse(file) as ViewFileSource | null;
    let opened: ViewOpening | undefined;
    let kept: ViewKeptWhy | undefined;
    let looking = false;
    let again = false;

    const close = (opening: ViewOpening | undefined) => {
      if (opened === opening) opened = undefined;
      if (opening) void repository.closeView(opening).catch(() => undefined);
    };
    const request = async () =>
      repository.openView(workspaceId, {
        engine: await viewEngine(),
        view,
        placement,
        session_id: sessionId,
        file: source,
      });
    const failed = (error: unknown) => {
      close(opened);
      kept = undefined;
      setState({
        status: 'failed',
        code: error instanceof TransportError ? error.code : undefined,
        message: error instanceof Error ? error.message : String(error),
      });
    };
    const open = async (resumed?: 'updated' | 'reopened') => {
      const before = opened;
      try {
        const opening = await request();
        // Asked for by a mount that is gone: it is closed here, not left to its lease.
        if (signal.aborted) return close(opening);
        close(before);
        opened = opening;
        kept = undefined;
        fileWasShown(opening, source);
        setState({ status: 'open', opening, resumed });
      } catch (error) {
        if (!signal.aborted) failed(error);
      }
    };
    const keep = (why: ViewKeptWhy | undefined) => {
      if (why === kept) return;
      kept = why;
      setState((now) => (now.status === 'open' ? { ...now, kept: why } : now));
    };

    /** Another lease, or what the view is to show instead. */
    const look = async () => {
      const looked = opened;
      if (!looked) return open(); // It was refused before, and the plugins changed.
      let current: boolean | undefined;
      try {
        ({ current } = await repository.renewView(looked));
      } catch (error) {
        // A service that cannot be reached now may still be there before the lease runs out.
        if (!(error instanceof TransportError && error.code === 'view_closed')) return;
      }
      if (signal.aborted || opened !== looked) return;
      if (current) return keep(undefined);
      if (unsavedOf(looked.id) === undefined)
        return open(current === undefined ? 'reopened' : 'updated');
      if (current === false) return keep('updated');
      try {
        close(await request()); // Whether it could be opened again at all.
        if (!signal.aborted) keep('ended');
      } catch (error) {
        const off = error instanceof TransportError && error.code === 'view_plugin_off';
        if (!signal.aborted) keep(off ? 'off' : 'ended');
      }
    };
    /** One look at a time, and one more when something happened during it. */
    const check = () => {
      again = true;
      if (looking) return;
      looking = true;
      void (async () => {
        while (again && !signal.aborted) {
          again = false;
          await look();
        }
        looking = false;
      })();
    };

    looking = true;
    void open().then(() => {
      looking = false;
      if (again && !signal.aborted) check();
    });
    replacing.current = () => void open(kept === 'updated' ? 'updated' : 'reopened');
    const forget = onPluginsChanged(check);
    const settled = onUnsaved(() => {
      if (kept && opened && unsavedOf(opened.id) === undefined) check();
    });
    const timer = window.setInterval(() => opened && check(), RENEW_MS);
    // A window that comes back finds its opening ended, and the next look opens another.
    const leave = () => {
      if (opened) void repository.closeView(opened).catch(() => undefined);
    };
    window.addEventListener('pagehide', leave);
    return () => {
      controller.abort();
      window.removeEventListener('pagehide', leave);
      window.clearInterval(timer);
      settled();
      forget();
      close(opened);
    };
  }, [attempt, file, placement, repository, sessionId, view, workspaceId]);

  return { state, reopen, replace };
}
