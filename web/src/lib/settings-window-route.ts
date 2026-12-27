import { useState } from 'react';
import type { Location } from 'react-router-dom';
import type { ApplicationDestination } from './application-destinations';
import { connectionIdentityKey, connectionScope } from './connection-scope';
import { matchesGlobalSearch } from './global-search-commands';

export const SETTINGS_ROUTE_PREFIX = '/settings/';

export function isSettingsRoute(pathname: string): boolean {
  return pathname.startsWith(SETTINGS_ROUTE_PREFIX);
}

/** The Settings window covers the page now; read at key or request time. */
export function settingsWindowOpen(): boolean {
  return typeof window !== 'undefined' && isSettingsRoute(window.location.pathname);
}

/**
 * The workspace that stays mounted behind the Settings window. Only a route the
 * app itself recorded for the active connection scope when opening Settings
 * qualifies: a remembered route from an earlier visit or another scope can be
 * stale and redirect, which would close the window or query the wrong account.
 */
export function settingsBackgroundRoute(
  location: Pick<Location, 'pathname' | 'state'>,
  endpoint: string,
  scope: string,
): string | undefined {
  if (!isSettingsRoute(location.pathname)) return undefined;
  const state: unknown = location.state;
  if (!state || typeof state !== 'object' || 'detached' in state) return undefined;
  const {
    from,
    endpoint: sourceEndpoint,
    scope: sourceScope,
  } = state as {
    from?: unknown;
    endpoint?: unknown;
    scope?: unknown;
  };
  if (
    sourceEndpoint === endpoint &&
    sourceScope === scope &&
    typeof from === 'string' &&
    from.startsWith('/workspaces/')
  ) {
    return from;
  }
  return undefined;
}

/** Shared scoped background-route decision used by RouteErrorBoundary, App, and SettingsWindow. */
export function settingsBackgroundRouteForConnection(
  location: Pick<Location, 'pathname' | 'state'>,
  settings: { endpoint: string; token?: string },
): string | undefined {
  return settingsBackgroundRoute(location, settings.endpoint, connectionScope(settings));
}

export interface EffectiveBackgroundRoute {
  /** Route shown underneath Settings or the in-app connect overlay, or the current location. */
  location: Location;
  /** Route identity key for boundary resets without remounting on in-page query or section changes. */
  resetKey: string;
  /** True when `/?intent=connect` (without `page=1`) opens the machines overlay over `location`. */
  connectOverPage: boolean;
}

interface RememberedBackgroundRoute {
  location: Location;
  scope: string;
}

/**
 * Route key used by RouteErrorBoundary. A page's own query (a selected run, an
 * inventory filter) changes in place without remounting the app; only `/`
 * startup intent/mode starts afresh, and a detached Settings window stays one
 * route across section changes.
 */
export function routeResetKey(location: Pick<Location, 'pathname' | 'search'>): string {
  if (isSettingsRoute(location.pathname)) return '/settings';
  if (location.pathname === '/') return `/${location.search}`;
  return location.pathname;
}

/**
 * Pure effective background-route resolver shared by RouteErrorBoundary, App,
 * and ComposerDraftSessionBoundary.
 */
export function resolveEffectiveBackgroundRoute(
  location: Location,
  settings: { endpoint: string; token?: string },
  previous: RememberedBackgroundRoute | null,
): { route: EffectiveBackgroundRoute; nextPrevious: RememberedBackgroundRoute } {
  const scope = connectionIdentityKey(settings);
  const settingsBackground = settingsBackgroundRouteForConnection(location, settings);
  const searchParams = new URLSearchParams(location.search);
  const isOverlayConnect =
    location.pathname === '/' &&
    searchParams.get('intent') === 'connect' &&
    searchParams.get('page') !== '1';
  const previousForScope = previous && previous.scope === scope ? previous : null;

  if (settingsBackground) {
    const effectiveLocation =
      previousForScope?.location.pathname === settingsBackground
        ? previousForScope.location
        : { ...location, pathname: settingsBackground, search: '', hash: '' };
    return {
      route: {
        location: effectiveLocation,
        resetKey: routeResetKey(effectiveLocation),
        connectOverPage: false,
      },
      nextPrevious: { location: effectiveLocation, scope },
    };
  }

  if (isOverlayConnect && previousForScope && previousForScope.location.pathname !== '/') {
    return {
      route: {
        location: previousForScope.location,
        resetKey: routeResetKey(previousForScope.location),
        connectOverPage: true,
      },
      nextPrevious: previousForScope,
    };
  }

  return {
    route: {
      location,
      resetKey: routeResetKey(location),
      connectOverPage: false,
    },
    nextPrevious: { location, scope },
  };
}

/**
 * Shared effective background-route state. Pass `provided` from
 * RouteErrorBoundary into App so both always act on the same background route.
 */
export function useEffectiveBackgroundRoute(
  location: Location,
  settings: { endpoint: string; token?: string },
  provided?: EffectiveBackgroundRoute,
): EffectiveBackgroundRoute {
  const [previous, setPrevious] = useState<RememberedBackgroundRoute | null>(null);
  if (provided) return provided;
  const { route, nextPrevious } = resolveEffectiveBackgroundRoute(location, settings, previous);
  if (previous?.location !== nextPrevious.location || previous?.scope !== nextPrevious.scope) {
    setPrevious(nextPrevious);
  }
  return route;
}

/** React Router's position of the current entry in this tab's history, when it records one. */
export function historyIndex(): number | undefined {
  const state: unknown = window.history.state;
  return state && typeof state === 'object' && 'idx' in state && typeof state.idx === 'number'
    ? state.idx
    : undefined;
}

/**
 * How closing Settings returns: back over its own entries when the app opened it
 * (so browser Forward can reopen it and no second copy of the page is pushed), or a
 * replace when it was opened from a direct link with nothing of the app behind it.
 */
export function settingsCloseStep(openedAt: number | undefined, now: number | undefined) {
  return openedAt !== undefined && openedAt > 0 && now !== undefined && now >= openedAt
    ? openedAt - now - 1
    : undefined;
}

/** A folded page (Helper models, Remote tools, Browser) highlights the page that hosts it. */
export function hostSection(
  sections: readonly Pick<ApplicationDestination, 'id' | 'host'>[],
  section: string,
): string {
  return sections.find((item) => item.id === section)?.host ?? section;
}

/**
 * The listed sections a settings search matches: by name, scope or keywords,
 * or through a page folded into them (a "fleet" match keeps Models).
 */
export function matchingSettingsSections(
  sections: readonly Pick<ApplicationDestination, 'id' | 'host' | 'label' | 'group' | 'keywords'>[],
  filter: string,
): Set<string> {
  const matched = new Set<string>();
  for (const item of sections) {
    if (matchesGlobalSearch(filter, item.label, 'Settings', item.group, item.keywords))
      matched.add(item.host ?? item.id);
  }
  return matched;
}

/** Route state that arrived from the global search, which only the first section shows. */
export function withoutSearchArrival(state: unknown): unknown {
  if (!state || typeof state !== 'object' || !('fromSearch' in state)) return state;
  const { fromSearch: _arrival, ...rest } = state as Record<string, unknown>;
  return rest;
}

export interface SettingsRouteState {
  endpoint: string;
  scope: string;
  from: string;
  detached?: true;
  workspaceId?: string;
}

/** The workspace a row's "Workspace settings…" opened Settings for, scoped to the active connection. */
export function settingsWorkspaceFromState(
  state: unknown,
  endpoint: string,
  scope: string,
): string | undefined {
  if (!state || typeof state !== 'object') return undefined;
  const {
    workspaceId,
    endpoint: sourceEndpoint,
    scope: sourceScope,
  } = state as {
    workspaceId?: unknown;
    endpoint?: unknown;
    scope?: unknown;
  };
  if (
    sourceEndpoint === endpoint &&
    sourceScope === scope &&
    typeof workspaceId === 'string' &&
    workspaceId
  ) {
    return workspaceId;
  }
  return undefined;
}

/**
 * Validated Settings route state for in-window navigations (tabs, documents,
 * query filters, internal links). Preserves a current-connection overlay return
 * route and same-account workspace override, keeps detached links detached, and
 * drops search-arrival flags or stale-account state.
 */
export function preservedSettingsRouteState(
  location: Pick<Location, 'pathname' | 'state'>,
  settings: { endpoint: string; token?: string },
): SettingsRouteState | undefined {
  const state: unknown = location.state;
  if (!state || typeof state !== 'object') return undefined;
  const scope = connectionScope(settings);
  const {
    endpoint: sourceEndpoint,
    scope: sourceScope,
    from,
  } = state as {
    endpoint?: unknown;
    scope?: unknown;
    from?: unknown;
  };
  if (sourceEndpoint !== settings.endpoint || sourceScope !== scope) return undefined;
  const workspaceId = settingsWorkspaceFromState(state, settings.endpoint, scope);
  const background = settingsBackgroundRoute(location, settings.endpoint, scope);
  if (background) {
    return {
      endpoint: settings.endpoint,
      scope,
      from: background,
      ...(workspaceId ? { workspaceId } : {}),
    };
  }
  const hasValidFrom = typeof from === 'string' && from.startsWith('/');
  if (!hasValidFrom && !workspaceId) return undefined;
  return {
    endpoint: settings.endpoint,
    scope,
    from: hasValidFrom ? from : '/',
    detached: true,
    ...(workspaceId ? { workspaceId } : {}),
  };
}

export function arrivedFromSearch(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && 'fromSearch' in state && state.fromSearch);
}

const SCOPE_ORDER = ['App', 'Workspace', 'Agent'];

/** Visible sections grouped by scope, in App, workspace, agent order. */
export function groupedSettingsSections(sections: ApplicationDestination[], filter = '') {
  const matched = filter.trim() ? matchingSettingsSections(sections, filter) : undefined;
  const listed = sections.filter((item) => !item.host && (!matched || matched.has(item.id)));
  const groups = [...new Set(listed.map((item) => item.group ?? 'App'))].sort(
    (a, b) => SCOPE_ORDER.indexOf(a) - SCOPE_ORDER.indexOf(b),
  );
  return groups.map((group) => ({
    group,
    items: listed.filter((item) => (item.group ?? 'App') === group),
  }));
}
