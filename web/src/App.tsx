import { lazy, memo, Suspense, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { brand } from '@brand';
import { useEffect } from 'react';
import {
  Navigate,
  NavigationType,
  Route,
  Routes,
  UNSAFE_LocationContext as LocationContext,
  useNavigate,
  type Location,
} from 'react-router-dom';
import { useLiveLocation } from '@/lib/live-location';
import { RingSpinner } from '@/components/clio/primitives/ring-spinner';
import { Toaster } from '@/components/ui/sonner';
import { useMenuAction, useNativeMenuBridge } from '@/tauri/menu-actions';
import { openMachinesMenu } from '@/lib/clio-menu-request';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { AppWindowBand } from '@/components/clio/app-window-band';
import { DesktopWindowLifecycle } from '@/components/clio/desktop-window-lifecycle';
import { onStartupWindowRevealed } from '@/lib/startup-window-reveal';
import { WindowControls } from '@/components/clio/window-controls';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { checkForDesktopUpdate, scheduleBackgroundUpdateCheck } from '@/tauri/desktop-updater';
import { openLink } from '@/lib/open-link';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useProviderCatalogWarmup } from '@/hooks/use-provider-catalog';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { ClioSelectionActionToolbar } from '@/components/clio/selection-actions';
import { UpdateRestartOverlay } from '@/components/clio/update-restart-overlay';
import { UpdateRestartRecovery } from '@/components/clio/update-restart-recovery';
import { connectionScope } from '@/lib/connection-scope';
import { returnRouteFromState } from '@/lib/workspace-route-memory';
import {
  isSettingsRoute,
  settingsBackgroundRouteForConnection,
} from '@/lib/settings-window-route';
import { MemoryEventNotification } from '@/components/clio/memory-event-notification';
import { SandboxSetupNotification } from '@/components/clio/sandbox-setup-notification';
import { AppTopBanners } from '@/components/clio/app-top-banners';
import { DefaultAgentsBanner } from '@/components/clio/default-agents-banner';
import { SandboxInactiveBanner } from '@/components/clio/sandbox-inactive-banner';
import { SecretStorePostureBanner } from '@/components/clio/secret-store-posture-notice';
import { ConnectionAnnouncer } from '@/components/clio/connection-announcer';
import { McpOAuthReturn } from '@/routes/mcp-oauth-return';
import { reportProblemRoute, useReportProblemRequests } from '@/hooks/use-open-report-problem';
import { SchoolProvider } from '@/components/clio/school/school-provider';
import { connectionIdentityKey, isManagedLocalConnection } from '@/lib/connection-scope';
import { LOCAL_SERVICE_SNAPSHOT, useFollowLaunchSnapshot } from '@/lib/launch-snapshot';
import { useSchool } from '@/lib/school/context';
import {
  installRoutePrefetch,
  loadedRouteChunk,
  loadRouteChunk,
  type RouteChunk,
  type RouteModule,
} from '@/lib/route-chunks';
import { t, ph } from '@lingui/core/macro';

// Desktop only, and it carries the bundled changelog and its markdown renderer.
const WhatsNewDialog = lazy(() =>
  import('@/components/clio/whats-new-dialog').then((module) => ({
    default: module.WhatsNewDialog,
  })),
);
/**
 * A lazily loaded route that renders synchronously once its module is loaded.
 * `lazy` alone suspends on every first mount, and React then holds the reveal
 * for its 300 ms fallback throttle even when the chunk was prefetched. The
 * component is chosen once per mount so a page never remounts mid-visit.
 */
function lazyRoute<Name extends RouteChunk>(
  name: Name,
  pick: (module: RouteModule<Name>) => ComponentType,
): ComponentType {
  const Lazy = lazy(() => loadRouteChunk(name).then((module) => ({ default: pick(module) })));
  return function LazyRoute() {
    const [Page] = useState<ComponentType>(() => {
      const module = loadedRouteChunk(name);
      return module ? pick(module) : Lazy;
    });
    return <Page />;
  };
}

const ConnectionPage = lazyRoute('connection', (module) => module.ConnectionPage);
const WorkspacePage = lazyRoute('workspace', (module) => module.WorkspacePage);
const NewConversationPage = lazyRoute('newConversation', (module) => module.NewConversationPage);
// The window frame travels with its sections: one chunk, prefetched on idle and link hover.
const SettingsWindow = lazyRoute('settings', (module) => module.SettingsWindow);
const ActivityPage = lazyRoute('activity', (module) => module.ActivityPage);
const CodePage = lazyRoute('code', (module) => module.CodePage);
const RunsPage = lazyRoute('runs', (module) => module.RunsPage);
const InfrastructurePage = lazyRoute('infrastructure', (module) => module.InfrastructurePage);
const PluginPageRoute = lazyRoute('pluginPage', (module) => module.PluginPageRoute);

function RouteFallback() {
  const label = t`Loading workspace…`;
  return (
    <div
      aria-busy="true"
      aria-label={t`Loading ${ph({ name: brand.name })}`}
      className="flex h-full min-h-0 w-full bg-background"
      data-slot="route-fallback-frame"
    >
      <aside aria-hidden="true" className="hidden w-14 shrink-0 border-r bg-sidebar sm:block" />
      <div className="flex min-w-0 flex-1 flex-col">
        <header aria-hidden="true" className="h-14 shrink-0 border-b bg-background/90" />
        <main className="grid min-h-0 flex-1 place-items-center p-6">
          <div className="flex flex-col items-center gap-3 text-center" role="status">
            <RingSpinner className="size-4" />
            <p className="text-sm text-muted-foreground">{label}</p>
          </div>
        </main>
      </div>
    </div>
  );
}

function UnknownRouteRedirect() {
  return <Navigate replace to="/" />;
}

function ProviderCatalogWarmup() {
  useProviderCatalogWarmup();
  useSettingsBrandName();
  return null;
}

/** Quiet time after the last first-run guide before the update check may toast. */
const UPDATE_CHECK_SETTLE_MS = 5_000;

/**
 * The recurring background update check, held while a first-run guide is
 * deciding, pending or running so its toast never stacks on the tutorial.
 * `enabled` means the boot-time connection resolution has finished; the
 * checker itself is a no-op outside the installed app.
 */
function BackgroundUpdateChecks({ enabled }: { enabled: boolean }) {
  const { holdPrompts } = useSchool();
  useEffect(() => {
    if (!enabled || holdPrompts) return;
    let cleanup: (() => void) | undefined;
    // A tutorial briefly releases the hold between its request and its first
    // step while its module loads; the settle delay spans that gap.
    const timer = window.setTimeout(() => {
      cleanup = scheduleBackgroundUpdateCheck();
    }, UPDATE_CHECK_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
      cleanup?.();
    };
  }, [enabled, holdPrompts]);
  return null;
}

/** The app's own routes, re-rendered only when the location they show changes. */
const BackgroundRoutes = memo(
  function BackgroundRoutes({ location, children }: { location: Location; children: ReactNode }) {
    // <Routes> reads the router's location even when given its own, so without
    // this every settings section switch re-rendered the whole workspace behind
    // the window. Its descendants already see `location`; this keeps <Routes>
    // itself off the router's location too.
    const frozen = useMemo(() => ({ location, navigationType: NavigationType.Pop }), [location]);
    return (
      <LocationContext.Provider value={frozen}>
        <Routes location={location}>{children}</Routes>
      </LocationContext.Provider>
    );
  },
  (previous, next) => previous.location === next.location,
);

export default function App() {
  const navigate = useNavigate();
  const location = useLiveLocation();
  const desktopHost = inTauri();
  const {
    credentialsReady,
    getCurrentSettings,
    isManagedConnection,
    managedConnection,
    managedConnectionReady,
    settings,
  } = useConnectionSettings();
  const settingsScope = connectionScope(settings);
  const settingsReturnState = {
    endpoint: settings.endpoint,
    scope: settingsScope,
    from: location.pathname.startsWith('/workspaces/')
      ? location.pathname
      : returnRouteFromState(location.state, settings.endpoint, settingsScope),
  };
  const settingsBackground = settingsBackgroundRouteForConnection(location, settings);
  // While Settings is open the page behind it keeps its last location object,
  // so moving between settings sections never re-renders the workspace.
  const [behindSettings, setBehindSettings] = useState<Location>(location);
  // The in-app ways to connect open over the page they came from; the full-page
  // connect screen is for a first visit with nothing behind it or an explicit page=1
  // link (such as the offline banner's Connect action).
  const searchParams = new URLSearchParams(location.search);
  const connectOverPage =
    location.pathname === '/' &&
    searchParams.get('intent') === 'connect' &&
    searchParams.get('page') !== '1' &&
    behindSettings.pathname !== '/';
  const routesLocation = settingsBackground
    ? behindSettings.pathname === settingsBackground
      ? behindSettings
      : { ...location, pathname: settingsBackground, search: '', hash: '' }
    : connectOverPage
      ? behindSettings
      : location;
  if (routesLocation !== behindSettings) setBehindSettings(routesLocation);
  useNativeMenuBridge();
  // The desktop opens its next launch from what the left bar lists now.
  const snapshotIdentity = connectionIdentityKey(settings);
  const snapshotAlias = isManagedConnection ? LOCAL_SERVICE_SNAPSHOT : undefined;
  const isSnapshotIdentityCurrent = useMemo(
    () => () => {
      const live = getCurrentSettings();
      if (connectionIdentityKey(live) !== snapshotIdentity) return false;
      if (
        snapshotAlias === LOCAL_SERVICE_SNAPSHOT &&
        !isManagedLocalConnection(live, managedConnection, managedConnectionReady)
      ) {
        return false;
      }
      return true;
    },
    [
      getCurrentSettings,
      managedConnection,
      managedConnectionReady,
      snapshotAlias,
      snapshotIdentity,
    ],
  );
  useFollowLaunchSnapshot(settings.endpoint, desktopHost && credentialsReady, {
    storageName: snapshotIdentity,
    alias: snapshotAlias,
    isCurrent: isSnapshotIdentityCurrent,
  });
  // Secondary routes load on idle or link hover, not on their first visit.
  useEffect(() => installRoutePrefetch(), []);
  const openSettings = () =>
    navigate('/settings/general', {
      state: settingsReturnState,
    });
  useMenuAction('open-settings', openSettings);
  // Bound here rather than in the window's band so the web build has Ctrl+, too.
  useShortcut('settings', openSettings);
  useMenuAction('switch-machine', () => openMachinesMenu({ view: 'list' }));
  useMenuAction('connect-machine', () => openMachinesMenu({ view: 'connect' }));
  useMenuAction('check-updates', () => {
    navigate('/settings/general', { state: settingsReturnState });
    void checkForDesktopUpdate();
  });
  const openInfrastructure = () => navigate('/infrastructure', { state: settingsReturnState });
  useShortcut('infrastructure', openInfrastructure);
  useMenuAction('open-infrastructure', openInfrastructure);
  useMenuAction('about', () => navigate('/settings/about', { state: settingsReturnState }));
  const openReportProblem = (conversationId?: string) =>
    navigate(reportProblemRoute(conversationId), { state: settingsReturnState });
  useMenuAction('report-problem', () => openReportProblem());
  useReportProblemRequests(openReportProblem);
  useMenuAction('help-docs', () => {
    if (brand.homeUrl) openLink(brand.homeUrl);
    else navigate('/settings/about', { state: settingsReturnState });
  });
  const [startupWindowRevealed, setStartupWindowRevealed] = useState(() => !desktopHost);
  useEffect(() => {
    if (!desktopHost) return;
    return onStartupWindowRevealed(() => setStartupWindowRevealed(true));
  }, [desktopHost]);

  if (location.pathname === '/oauth/mcp') return <McpOAuthReturn />;

  const appContent = (
    <SchoolProvider>
      <BackgroundUpdateChecks enabled={desktopHost && credentialsReady} />
      <ProviderCatalogWarmup />
      <MemoryEventNotification />
      <SandboxSetupNotification />
      <UpdateRestartRecovery />
      <div className="flex h-full min-h-0 flex-col">
        <AppTopBanners>
          <SecretStorePostureBanner />
          <SandboxInactiveBanner />
          <DefaultAgentsBanner />
        </AppTopBanners>
        <div className="min-h-0 flex-1">
          <Suspense fallback={<RouteFallback />}>
            <BackgroundRoutes location={routesLocation}>
              <Route element={<ConnectionPage />} path="/" />
              <Route
                element={<WorkspacePage />}
                path="/workspaces/:workspaceId/sessions/:sessionId"
              />
              <Route element={<NewConversationPage />} path="/workspaces/:workspaceId/new" />
              <Route element={<ActivityPage />} path="/activity" />
              <Route element={<CodePage />} path="/code" />
              <Route element={<RunsPage />} path="/runs" />
              <Route element={<InfrastructurePage />} path="/infrastructure/:section?" />
              <Route element={<PluginPageRoute />} path="/compute" />
              <Route element={<PluginPageRoute />} path="/plugins/:plugin/:page" />
              {/* Settings is a window over the app; without a workspace behind it the
                  app area stays empty. */}
              <Route element={<div className="h-full bg-background" />} path="/settings/:section" />
              <Route element={<McpOAuthReturn />} path="/oauth/mcp" />
              <Route element={<UnknownRouteRedirect />} path="*" />
            </BackgroundRoutes>
          </Suspense>
        </div>
      </div>
      {isSettingsRoute(location.pathname) ? (
        <Suspense fallback={null}>
          <Routes location={location}>
            <Route element={<SettingsWindow />} path="/settings/:section" />
          </Routes>
        </Suspense>
      ) : null}
      {connectOverPage ? (
        <ConnectOverPage
          background={`${behindSettings.pathname}${behindSettings.search}${behindSettings.hash}`}
          mode={new URLSearchParams(location.search).get('mode')}
        />
      ) : null}
      <Toaster composerClearance={/\/sessions\/[^/]+/.test(location.pathname)} />
      {credentialsReady && routesLocation.pathname !== '/' ? <ConnectionAnnouncer /> : null}
      {/* The update page where no app shell hosts it in its content pane. */}
      <UpdateRestartOverlay />
      {/* One toolbar for every selectable surface; actions register per page. */}
      <ClioSelectionActionToolbar />
    </SchoolProvider>
  );

  if (!desktopHost) return appContent;
  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background">
      <DesktopWindowLifecycle />
      <AppWindowBand />
      <div className="desktop-content min-h-0 flex-1 overflow-hidden">{appContent}</div>
      <WindowControls />
      {startupWindowRevealed ? (
        <Suspense fallback={null}>
          <WhatsNewDialog />
        </Suspense>
      ) : null}
    </div>
  );
}

/**
 * An in-app way to connect (`/?intent=connect`) opens the machines menu's
 * connect view over the page it came from, then the address returns to that page.
 */
function ConnectOverPage({ background, mode }: { background: string; mode: string | null }) {
  const navigate = useNavigate();
  useEffect(() => {
    const detail =
      mode === 'address'
        ? ({ view: 'connect', reach: 'direct', install: false } as const)
        : mode === 'deploy'
          ? ({ view: 'connect', reach: 'ssh', install: true } as const)
          : ({ view: 'list' } as const);
    openMachinesMenu(detail);
    void navigate(background, { replace: true });
  }, [background, mode, navigate]);
  return null;
}
