import { useMemo, useRef, type ReactNode } from 'react';
import {
  parsePath,
  type Location,
  type NavigateOptions,
  type Navigator,
  type To,
} from 'react-router-dom';
import { isSettingsRoute } from '@/lib/settings-window-route';
import { allUnsaved } from './unsaved';
import { useUnsavedQuestion } from './unsaved-question';

/** What of a history is needed to hold a step back. */
interface AppHistory extends Navigator {
  readonly location: Location;
}

/** A window over the page, which stays as it is behind it: Settings, or the connections. */
function overPage({ pathname, search = '' }: { pathname: string; search?: string }, state: unknown) {
  if (isSettingsRoute(pathname)) {
    const from = (state as { from?: unknown; detached?: unknown } | null)?.from;
    const detached = Boolean((state as { detached?: unknown } | null)?.detached);
    return !detached && typeof from === 'string' && from.startsWith('/workspaces/');
  }
  const query = new URLSearchParams(search);
  return pathname === '/' && query.get('intent') === 'connect' && query.get('page') !== '1';
}

/**
 * The app's history, which asks before the person goes from a page where a view has edits they did
 * not save: to another conversation, or anywhere else that takes the view away. Closing the view's
 * tab asks the same.
 */
export function useGuardedHistory(history: AppHistory): {
  navigator: Navigator;
  /** The browser went to an entry of its own (Back): whether the app follows it now. */
  follow: (location: Location, delta: number | null) => boolean;
  question: ReactNode;
} {
  const { leave, question } = useUnsavedQuestion();
  /** The page that is mounted, also behind Settings. */
  const page = useRef(history.location.pathname);
  /** A step of the browser that is the guard's own: back to the page, or on from it. */
  const own = useRef<'back' | 'on'>(undefined);
  const guarded = useMemo(() => {
    const stays = (to: { pathname?: string; search?: string }, state: unknown) =>
      to.pathname === undefined ||
      to.pathname === page.current ||
      overPage({ ...to, pathname: to.pathname }, state);
    const arrived = (to: { pathname?: string; search?: string }, state: unknown) => {
      if (!stays(to, state)) page.current = to.pathname!;
    };
    const step =
      (move: 'push' | 'replace') => (to: To, state?: unknown, options?: NavigateOptions) => {
        const path = typeof to === 'string' ? parsePath(to) : to;
        const go = () => {
          arrived(path, state);
          history[move](to, state, options);
        };
        if (stays(path, state)) go();
        else leave(allUnsaved(), go);
      };
    const navigator: Navigator = {
      createHref: (to) => history.createHref(to),
      encodeLocation: history.encodeLocation && ((to) => history.encodeLocation!(to)),
      go: (delta) => history.go(delta),
      push: step('push'),
      replace: step('replace'),
    };
    const follow = (location: Location, delta: number | null): boolean => {
      const mine = own.current;
      own.current = undefined;
      if (mine === 'back') return false;
      const files = mine || stays(location, location.state) ? [] : allUnsaved();
      if (files.length && delta) {
        // The address is that of the entry already: go back to the page's, then ask.
        own.current = 'back';
        history.go(-delta);
        leave(files, () => {
          own.current = 'on';
          history.go(delta);
        });
        return false;
      }
      arrived(location, location.state);
      return true;
    };
    return { navigator, follow };
  }, [history, leave]);
  return { ...guarded, question };
}
