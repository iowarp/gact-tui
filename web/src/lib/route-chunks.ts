import { prefetchDeferredChunks } from './deferred-chunk';

/** Lazily loaded route modules, shared by the router and its prefetcher so each loads once. */
const routeModules = {
  connection: () => import('@/routes/connection-page'),
  workspace: () => import('@/routes/workspace-page'),
  newConversation: () => import('@/routes/new-conversation-page'),
  activity: () => import('@/routes/activity-page'),
  runs: () => import('@/routes/runs-page'),
  infrastructure: () => import('@/routes/infrastructure-page'),
  settings: () => import('@/routes/settings-page'),
  code: () => import('@/routes/code-page'),
  pluginPage: () => import('@/routes/plugin-page'),
};

export type RouteChunk = keyof typeof routeModules;
export type RouteModule<Name extends RouteChunk> = Awaited<ReturnType<(typeof routeModules)[Name]>>;

const loading = new Map<RouteChunk, Promise<unknown>>();
const loaded = new Map<RouteChunk, unknown>();

/** A route module that has finished loading, so it can render without suspending. */
export function loadedRouteChunk<Name extends RouteChunk>(
  name: Name,
): RouteModule<Name> | undefined {
  return loaded.get(name) as RouteModule<Name> | undefined;
}

/** Load a route's module once; a failed load is forgotten so the next attempt retries. */
export function loadRouteChunk<Name extends RouteChunk>(name: Name): Promise<RouteModule<Name>> {
  let pending = loading.get(name);
  if (!pending) {
    pending = routeModules[name]().then((module) => {
      loaded.set(name, module);
      return module;
    });
    loading.set(name, pending);
    pending.catch(() => loading.delete(name));
  }
  return pending as Promise<RouteModule<Name>>;
}

/** The lazily loaded route a same-origin path opens, if any. */
export function routeChunkForPath(pathname: string): RouteChunk | undefined {
  if (/^\/workspaces\/[^/]+\/sessions\/[^/]+\/?$/.test(pathname)) return 'workspace';
  if (/^\/workspaces\/[^/]+\/new\/?$/.test(pathname)) return 'newConversation';
  if (pathname === '/activity' || pathname.startsWith('/activity/')) return 'activity';
  if (pathname === '/runs' || pathname.startsWith('/runs/')) return 'runs';
  if (pathname === '/infrastructure' || pathname.startsWith('/infrastructure/'))
    return 'infrastructure';
  if (pathname.startsWith('/settings/')) return 'settings';
  if (pathname === '/code' || pathname.startsWith('/code/')) return 'code';
  if (pathname === '/compute' || pathname.startsWith('/plugins/')) return 'pluginPage';
  return undefined;
}

/** Delay before idle prefetching, so it never competes with the first screen. Unit: ms. */
const IDLE_PREFETCH_DELAY_MS = 3_000;
const IDLE_PREFETCH: readonly RouteChunk[] = [
  'workspace',
  'code',
  'newConversation',
  'runs',
  'settings',
  'infrastructure',
];

function surfaceToggleChunk(element: Element, pathname: string): RouteChunk | undefined {
  const tab = element.closest<HTMLElement>('[role="tab"][aria-selected="false"]');
  if (!tab) return undefined;
  const tablist = tab.closest('nav [role="tablist"], [data-sidebar="header"] [role="tablist"]');
  if (!tablist || tablist.querySelectorAll('[role="tab"]').length !== 2) return undefined;
  return pathname === '/code' || pathname.startsWith('/code/') ? 'workspace' : 'code';
}

/**
 * Warm the secondary routes: when a link or surface toggle is hovered, focused
 * or touched, and once the app has been idle for a moment. The workspace route
 * is the largest (about 1 MB gzip with the conversation renderer), so it stays
 * off the boot path and arrives here instead; data is prefetched only on
 * navigation intent. The idle pass also warms the deferred in-page chunks (math
 * and the science log).
 */
export function installRoutePrefetch(
  target: Document = document,
  onIntent?: (chunk: RouteChunk) => void,
): () => void {
  const prefetchLink = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLAnchorElement>('a[href]');
    const chunk =
      anchor && anchor.origin === target.location.origin
        ? routeChunkForPath(anchor.pathname)
        : surfaceToggleChunk(event.target, target.location.pathname);
    if (!chunk) return;
    void loadRouteChunk(chunk).catch(() => undefined);
    onIntent?.(chunk);
  };
  const events = ['pointerover', 'focusin', 'touchstart'] as const;
  for (const name of events) target.addEventListener(name, prefetchLink, { passive: true });
  const view = target.defaultView;
  const saveData =
    (view?.navigator as (Navigator & { connection?: { saveData?: boolean } }) | undefined)
      ?.connection?.saveData === true;
  let idle: number | undefined;
  const timer = saveData
    ? undefined
    : view?.setTimeout(() => {
        const prefetch = () => {
          for (const chunk of IDLE_PREFETCH) void loadRouteChunk(chunk).catch(() => undefined);
          prefetchDeferredChunks();
        };
        idle = view.requestIdleCallback
          ? view.requestIdleCallback(prefetch, { timeout: 5_000 })
          : view.setTimeout(prefetch, 0);
      }, IDLE_PREFETCH_DELAY_MS);
  return () => {
    for (const name of events) target.removeEventListener(name, prefetchLink);
    if (timer !== undefined) view?.clearTimeout(timer);
    if (idle !== undefined) {
      if (view?.cancelIdleCallback) view.cancelIdleCallback(idle);
      else view?.clearTimeout(idle);
    }
  };
}
