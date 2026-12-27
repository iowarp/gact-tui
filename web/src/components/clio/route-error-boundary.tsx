import { matchPath } from 'react-router-dom';
import App from '@/App';
import { useLiveLocation } from '@/lib/live-location';
import { connectionIdentityKey } from '@/lib/connection-scope';
import { useEffectiveBackgroundRoute } from '@/lib/settings-window-route';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ComposerDraftSessionBoundary } from '@/components/ai-elements/composer-draft-session-boundary';
import { PromptInputProvider } from '@/components/ai-elements/prompt-input';
import { AppErrorBoundary } from './app-error-boundary';
import { ClioCommandMenu } from './command-menu';
import { SelectionActionsProvider } from './selection-actions';

/** Resets a failed route when the user deliberately navigates elsewhere. */
export function RouteErrorBoundary() {
  const location = useLiveLocation();
  const { settings } = useConnectionSettings();
  const scope = connectionIdentityKey(settings);
  // Settings and the in-app connect dialog open over an effective background
  // route shared with App and ComposerDraftSessionBoundary so overlays never
  // remount the background page, drop composer drafts, or split search owners.
  const effectiveRoute = useEffectiveBackgroundRoute(location, settings);
  const { resetKey } = effectiveRoute;
  const { pathname } = effectiveRoute.location;
  const conversation = matchPath('/workspaces/:workspaceId/sessions/:sessionId', pathname);
  const isStartup = pathname === '/';
  // Moving between conversations keeps the app, shell and left bar mounted; the
  // boundary still clears a failed conversation view through its reset key.
  // Non-startup content (including content behind overlays) resets on connection
  // identity change so local page state never carries across accounts, while
  // full-page startup keeps only the single ConnectionPage mount needed for one
  // connect and search deferral.
  const mountKey = conversation ? '/workspaces/conversation' : resetKey;
  const appMountKey = isStartup ? mountKey : `${scope}:${mountKey}`;
  return (
    // Outer boundary is UNKEYED: it must stay mounted across navigation, or the
    // PromptInputProvider it wraps would remount on every route change and the composer
    // draft (which lives only in that provider's state, not persisted) would be wiped on
    // every navigation — not just the workspace/session changes ComposerDraftSessionBoundary
    // exists to react to. It still catches a throw from the provider or that boundary.
    <AppErrorBoundary>
      <PromptInputProvider resetKey={scope}>
        <SelectionActionsProvider>
          <ComposerDraftSessionBoundary pathname={pathname}>
            {/* Global search must survive the route reset, including a shortcut
                pressed while a lazy destination is still loading. WorkspacePage
                retains its own search owner with canvas resource callbacks. */}
            {!conversation ? <ClioCommandMenu /> : null}
            {/* Inner boundary is keyed by route (and connection identity outside
                full-page startup, with every conversation sharing one route key): it
                resets non-startup pages on account switches and clears failed views
                without disturbing the startup connect or global search state above it. */}
            <AppErrorBoundary key={appMountKey} resetKey={`${scope}:${resetKey}`}>
              <App effectiveRoute={effectiveRoute} />
            </AppErrorBoundary>
          </ComposerDraftSessionBoundary>
        </SelectionActionsProvider>
      </PromptInputProvider>
    </AppErrorBoundary>
  );
}
