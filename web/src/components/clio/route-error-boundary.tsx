import { useEffect, useState } from 'react';
import { matchPath } from 'react-router-dom';
import App from '@/App';
import { lazyExport } from '@/lib/lazy-export';
import { useLiveLocation } from '@/lib/live-location';
import { isSettingsRoute, settingsBackgroundRoute } from '@/lib/settings-window-route';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { useMenuAction } from '@/tauri/menu-actions';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ComposerDraftSessionBoundary } from '@/components/ai-elements/composer-draft-session-boundary';
import { PromptInputProvider } from '@/components/ai-elements/prompt-input';
import { AppErrorBoundary } from './app-error-boundary';
import { SelectionActionsProvider } from './selection-actions';

const ClioCommandMenu = lazyExport(() => import('./command-menu'), 'ClioCommandMenu');

function CommandMenuLauncher() {
  const [mounted, setMounted] = useState(false);
  const activate = () => setMounted(true);
  useShortcut('search', activate, { enabled: !mounted, overrideHandled: true });
  useMenuAction('search', activate);
  useEffect(() => {
    if (mounted) return;
    window.addEventListener('clio:open-command-menu', activate, { once: true });
    return () => window.removeEventListener('clio:open-command-menu', activate);
  }, [mounted]);
  return mounted ? <ClioCommandMenu initialOpen /> : null;
}

/** Resets a failed route when the user deliberately navigates elsewhere. */
export function RouteErrorBoundary() {
  const location = useLiveLocation();
  const { settings } = useConnectionSettings();
  // Settings opens as a window over the workspace: the workspace keeps its
  // route boundary and its own search owner underneath.
  const background = settingsBackgroundRoute(location, settings.endpoint);
  // The in-app connect dialog opens over the page it came from, so that page
  // keeps its boundary too. A page's own query (a selected run, an inventory
  // filter) changes in place: keying on it would remount the whole app and drop
  // that page's state. Only the connect screen's intent/mode starts it afresh. A
  // detached Settings window (no workspace behind it) is one page: moving between
  // its sections must not remount the app either.
  const page = {
    pathname: location.pathname,
    key: isSettingsRoute(location.pathname)
      ? '/settings'
      : location.pathname === '/'
        ? `/${location.search}`
        : location.pathname,
  };
  const [lastPage, setLastPage] = useState<typeof page | null>(null);
  const connecting =
    location.pathname === '/' && new URLSearchParams(location.search).get('intent') === 'connect';
  if (!connecting && !background && lastPage?.key !== page.key) setLastPage(page);
  const behind = connecting && lastPage && lastPage.pathname !== '/' ? lastPage : null;
  const resetKey = background ?? behind?.key ?? page.key;
  const pathname = background ?? behind?.pathname ?? location.pathname;
  const conversation = matchPath('/workspaces/:workspaceId/sessions/:sessionId', pathname);
  // Moving between conversations keeps the app, shell and left bar mounted; the
  // boundary still clears a failed conversation view through its reset key.
  const mountKey = conversation ? '/workspaces/conversation' : resetKey;
  return (
    // Outer boundary is UNKEYED: it must stay mounted across navigation, or the
    // PromptInputProvider it wraps would remount on every route change and the composer
    // draft (which lives only in that provider's state, not persisted) would be wiped on
    // every navigation — not just the workspace/session changes ComposerDraftSessionBoundary
    // exists to react to. It still catches a throw from the provider or that boundary.
    <AppErrorBoundary>
      <PromptInputProvider>
        <SelectionActionsProvider>
          <ComposerDraftSessionBoundary>
            {/* Global search must survive the route reset, including a shortcut
                pressed while a lazy destination is still loading. WorkspacePage
                retains its own search owner with canvas resource callbacks. */}
            {!conversation ? <CommandMenuLauncher /> : null}
            {/* Inner boundary is keyed by route (every conversation shares one key): it
                resets a failed route view without disturbing the composer or global
                search state held above it. */}
            <AppErrorBoundary key={mountKey} resetKey={resetKey}>
              <App />
            </AppErrorBoundary>
          </ComposerDraftSessionBoundary>
        </SelectionActionsProvider>
      </PromptInputProvider>
    </AppErrorBoundary>
  );
}
