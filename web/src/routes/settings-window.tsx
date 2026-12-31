import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { WindowShell } from '@/components/clio/primitives/dialog-frame';
import { FrameClioMenu } from '@/components/clio/frame-clio-menu';
import { WindowLinkBrowser } from '@/components/clio/plugin-page-browser';
import { StateView } from '@/components/clio/primitives/state-view';
import { AnnounceStates } from '@/components/clio/settings-a11y';
import { SettingsNavRail } from '@/components/clio/settings-nav-rail';
import {
  SettingsNavigation,
  SettingsQueryField,
  SettingsSearchButton,
  SettingsSectionPicker,
} from '@/components/clio/settings-navigation';
import { SettingsResults } from '@/components/clio/settings-results';
import { useConnectionIndicatorState } from '@/hooks/use-connection-indicator-state';
import { useTelemetryStatus } from '@/hooks/use-policy-telemetry';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { agentScopeHeading, formatAgentScopeName } from '@/lib/settings-agent-name';
import { useSettingsWorkspaceName } from '@/hooks/use-settings-workspace-name';
import { useUnavailableSettingsSections } from '@/hooks/use-unavailable-settings-sections';
import { settingsDestinations } from '@/lib/application-destinations';
import { connectionScope } from '@/lib/connection-scope';
import { SettingsWindowIcon } from '@clio/view-kit/react/icon-vocabulary';
import { memoryQueryKeys } from '@/lib/memory-cache';
import { loadedRouteChunk, loadRouteChunk } from '@/lib/route-chunks';
import { type SettingsScope, SettingsScopeContext } from '@/lib/settings-scope-context';
import { SettingsWindowCloseContext } from '@/lib/settings-window-close';
import {
  arrivedFromSearch,
  historyIndex,
  preservedSettingsRouteState,
  settingsBackgroundRouteForConnection,
  settingsCloseStep,
  settingsWorkspaceFromState,
} from '@/lib/settings-window-route';
import { settingFromHash } from '@/lib/settings-search-rows';
import { settingsSearchResults } from '@/lib/settings-search-results';
import { inTauri } from '@/lib/transport/tauri-runtime';
import {
  returnRouteFromState,
  sessionIdFromRoute,
  workspaceIdFromRoute,
} from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useSchool } from '@/lib/school/context';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { ph, plural, t } from '@lingui/core/macro';

// Only the sections load lazily. The window itself mounts once, with the
// route, so a dialog opened over it (Ctrl K) is never covered by a window
// that finished loading later.
const LazySettingsSection = lazy(() =>
  loadRouteChunk('settings').then((module) => ({ default: module.SettingsSection })),
);

function SectionsLoaded({ onLoaded }: { onLoaded: () => void }) {
  useEffect(onLoaded, [onLoaded]);
  return null;
}

/** Sections load lazily: the shared inline loading line where the page will be. */
function SectionsLoading() {
  return <StateView kind="loading" size="row" title={t`Loading settings…`} />;
}

export function SettingsWindow() {
  const { section = 'general' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const connection = useConnectionIndicatorState({ poll: false });
  const offline = connection === 'offline';
  // The history entry the window opened on; closing goes back past it.
  const [openedAt] = useState(historyIndex);
  const telemetryStatus = useTelemetryStatus();
  const isHub = telemetryStatus.data?.deployment_mode === 'hub';
  const brandName = useSettingsBrandName();
  const agentName = formatAgentScopeName({
    label: settings.label,
    endpoint: settings.endpoint,
    name: brandName,
  });
  const destinations = settingsDestinations(inTauri(), isHub, brandName);
  const repository = useRepository();
  const settingsScope = connectionScope(settings);
  const memory = useQuery({
    queryKey: memoryQueryKeys.summary(settingsScope),
    queryFn: ({ signal }) => repository.memorySummary(signal),
    refetchInterval: 60_000,
    retry: false,
  });
  const inbox = memory.data?.inbox ?? 0;
  const unavailable = useUnavailableSettingsSections();
  const content = useRef<HTMLDivElement>(null);
  // A prefetched chunk renders at once; otherwise the section suspends.
  const [SettingsSection] = useState(
    () => loadedRouteChunk('settings')?.SettingsSection ?? LazySettingsSection,
  );
  const [sectionsLoaded, setSectionsLoaded] = useState(SettingsSection !== LazySettingsSection);
  const markSectionsLoaded = useCallback(() => setSectionsLoaded(true), []);
  const workspaceRoute = returnRouteFromState(location.state, settings.endpoint, settingsScope);
  const background = settingsBackgroundRouteForConnection(location, settings);
  const routeState = preservedSettingsRouteState(location, settings);
  const [searchParams] = useSearchParams();
  // `?q=` is the filtered window (Ctrl ? from the global search): its field stays
  // while the query is edited, even empty, until Esc clears it.
  const searching = searchParams.has('q');
  const filter = searchParams.get('q') ?? '';
  const results = settingsSearchResults(destinations, filter);
  const showResults = searching && Boolean(filter.trim());
  // Clearing the field hands focus to the search button, so a second Esc closes.
  const [cleared, setCleared] = useState(false);
  // A workspace's own "Workspace settings…" names it; otherwise the page behind decides.
  const routeWorkspaceId = workspaceIdFromRoute(workspaceRoute);
  const workspaceOverride = settingsWorkspaceFromState(
    location.state,
    settings.endpoint,
    settingsScope,
  );
  // Without the workspace behind the window, section links keep it detached:
  // a remembered route can be stale and must not mount under Settings.
  const linkState = background
    ? routeState
    : {
        endpoint: settings.endpoint,
        scope: settingsScope,
        from: workspaceRoute,
        detached: true,
        ...(workspaceOverride ? { workspaceId: workspaceOverride } : {}),
      };
  const fromSearch = arrivedFromSearch(location.state);
  const workspaceId = workspaceOverride ?? routeWorkspaceId;
  const sessionId =
    workspaceId === routeWorkspaceId ? sessionIdFromRoute(workspaceRoute) : undefined;
  const workspaceName = useSettingsWorkspaceName(workspaceId);
  const destination = destinations.find((item) => item.id === section);
  const scopeLabels = {
    App: t`App`,
    Workspace: workspaceName.label,
    Agent: agentScopeHeading(agentName, settings.label),
  };
  const scopeLine: SettingsScope = {
    group:
      destination?.group === 'Agent' || destination?.group === 'Workspace'
        ? destination.group
        : 'App',
    line:
      destination?.group === 'Agent'
        ? t`${agentName}, applies to every conversation on this agent`
        : destination?.group === 'Workspace'
          ? workspaceName.line
          : t`App, applies to this computer`,
    place: scopeLabels[destination?.group as keyof typeof scopeLabels] ?? t`App`,
  };
  useEffect(() => {
    if (!sectionsLoaded || showResults) return;
    const scroller = content.current;
    const anchor = destination?.host
      ? scroller?.querySelector(`[data-settings-anchor="${section}"]`)
      : undefined;
    if (!scroller || !anchor) {
      scroller?.scrollTo({ left: 0, top: 0 });
      return;
    }
    anchor.scrollIntoView({ block: 'start' });
    // The host page above the anchor (Models above Helper models) is still
    // loading and grows, pushing the anchor down: keep it at the top until the
    // page settles or the person scrolls themselves.
    const observer = new ResizeObserver(() => anchor.scrollIntoView({ block: 'start' }));
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const)
        scroller.removeEventListener(type, stop);
    };
    const timer = window.setTimeout(stop, 30_000);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const)
      scroller.addEventListener(type, stop, { passive: true });
    return stop;
  }, [section, destination?.host, sectionsLoaded, showResults]);
  useEffect(() => {
    if (!fromSearch || !sectionsLoaded || showResults) return;
    const setting = settingFromHash(location.hash);
    let target: Element | null | undefined;
    let done: number | undefined;
    const mark = (element: Element) => {
      target = element;
      element.classList.add('clio-search-arrival');
      done = window.setTimeout(() => element.classList.remove('clio-search-arrival'), 2000);
    };
    if (setting) {
      // A setting's row can wait on its section's data: look for it briefly.
      const started = Date.now();
      const find = () => content.current?.querySelector(`[data-setting="${CSS.escape(setting)}"]`);
      const poll = window.setInterval(() => {
        const row = find();
        if (row || Date.now() - started > 3000) window.clearInterval(poll);
        if (!row) return;
        row.scrollIntoView({ block: 'center' });
        mark(row);
        // The spec's arrival keeps focus on the row's control, ring and all.
        // A choice's radios are all tabindex -1 until focused, so take its checked one.
        const control = row.querySelector('[data-slot="settings-control"]');
        (
          control?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
          control?.querySelector<HTMLElement>(
            ':is(button, input, select, textarea, [role="combobox"], [role="switch"]):not(:disabled, [aria-hidden="true"], [tabindex="-1"])',
          )
        )?.focus({ preventScroll: true });
      }, 100);
      return () => {
        window.clearInterval(poll);
        window.clearTimeout(done);
        target?.classList.remove('clio-search-arrival');
      };
    }
    const heading = destination?.host
      ? content.current?.querySelector(
          `[data-settings-anchor="${section}"] h2, [data-settings-anchor="${section}"] h1`,
        )
      : content.current?.querySelector('h1');
    if (!heading) return;
    mark(heading);
    return () => {
      window.clearTimeout(done);
      target?.classList.remove('clio-search-arrival');
    };
  }, [
    fromSearch,
    section,
    destination?.host,
    location.key,
    location.hash,
    sectionsLoaded,
    showResults,
  ]);
  const school = useSchool();
  const inPractice = usePracticeLayer();
  useEffect(() => {
    if (inPractice) return;
    if (section !== 'providers' && section !== 'plugins') return;
    const tutorialId = section === 'providers' ? 'providers' : 'marketplace';
    school.offer(tutorialId);
  }, [inPractice, school, section]);
  const SECTION_ALIASES: Record<string, string> = {
    desktop: 'general',
    automations: 'schedules',
    mcp: 'tools',
    'mcp-servers': 'tools',
  };
  const aliasedSection = SECTION_ALIASES[section];
  if (aliasedSection) {
    return (
      <Navigate
        replace
        to={`/settings/${aliasedSection}${location.search}${location.hash}`}
        state={fromSearch && routeState ? { ...routeState, fromSearch: true } : routeState}
      />
    );
  }
  const setQuery = (query: string) =>
    void navigate(
      { pathname: location.pathname, search: `?q=${encodeURIComponent(query)}` },
      { replace: true, state: routeState },
    );
  const clearQuery = () => {
    setCleared(true);
    void navigate(
      { pathname: location.pathname, hash: location.hash },
      { replace: true, state: routeState },
    );
  };
  const navigation = {
    sections: destinations,
    section,
    linkState,
    scopeLabels,
    badges: {
      memory: {
        count: inbox,
        label: plural(inbox, {
          one: '# memory change waiting for review',
          other: '# memory changes waiting for review',
        }),
      },
    },
    unavailable,
    counts: showResults ? results.counts : undefined,
    onClearFilter: clearQuery,
  };
  const page = (id: string) => (
    <SettingsSection
      key={connectionScope(settings)}
      section={id}
      sessionId={sessionId}
      workspaceId={workspaceId}
    />
  );
  const close = () => {
    const step = settingsCloseStep(openedAt, historyIndex());
    if (step !== undefined) void navigate(step);
    else void navigate(background ?? workspaceRoute, { replace: true });
  };
  return (
    <WindowShell
      className="h-[min(calc(100dvh-var(--app-banner-offset,0px)-2rem),60rem)] w-[min(calc(100vw-2rem),82rem)] min-[1024px]:h-[min(88dvh,60rem,calc(100dvh-var(--app-banner-offset,0px)-2rem))] min-[1024px]:w-[min(88vw,82rem)]"
      contentLabel={t`Settings content`}
      contentRef={content}
      icon={<SettingsWindowIcon />}
      navigation={<SettingsNavigation {...navigation} />}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      open
      picker={<SettingsSectionPicker {...navigation} compact={searching} />}
      rail={<SettingsNavRail {...navigation} />}
      search={
        searching ? (
          <SettingsQueryField
            count={results.total}
            onChange={setQuery}
            onClear={clearQuery}
            query={filter}
          />
        ) : (
          <SettingsSearchButton autoFocus={cleared} />
        )
      }
      title={t`Settings`}
    >
      {/* Alt Space over Settings: the CLIO menu from the window's top-left (DialogContent is fixed). */}
      <FrameClioMenu className="top-12 left-3" />
      {/* A link in Settings (Product website, a provider's sign-in) opens beside it. */}
      <WindowLinkBrowser view="settings" />
      {/* Not <main>: the window's content region already names this area, and a
          main landmark inside it is not top-level. */}
      <div
        className="px-5 pt-4 pb-5 [--settings-gutter:1.25rem] sm:px-7 sm:[--settings-gutter:1.75rem]"
        data-settings-main=""
      >
        <AnnounceStates />
        {offline ? (
          <div className="mb-4" data-slot="settings-offline-banner">
            <StateView
              action={{
                icon: null,
                label: t`Connect`,
                onClick: () => void navigate('/?intent=connect'),
              }}
              kind="error"
              size="row"
              title={t`Can't reach ${ph({ agent: vocab.agent })}`}
            />
          </div>
        ) : null}
        {/* Every Settings page shares the window's content width without per-page caps. */}
        <div className="w-full min-w-0 pb-12">
          <SettingsScopeContext.Provider value={scopeLine}>
            <SettingsWindowCloseContext.Provider value={close}>
              <Suspense fallback={<SectionsLoading />}>
                {showResults ? (
                  <SettingsResults
                    onClear={clearQuery}
                    onOpen={(id) =>
                      void navigate(`/settings/${id}`, { replace: true, state: linkState })
                    }
                    query={filter}
                    renderSection={page}
                    results={results}
                    scopeLabels={scopeLabels}
                  />
                ) : (
                  page(section)
                )}
                {sectionsLoaded ? null : <SectionsLoaded onLoaded={markSectionsLoaded} />}
              </Suspense>
            </SettingsWindowCloseContext.Provider>
          </SettingsScopeContext.Provider>
        </div>
      </div>
    </WindowShell>
  );
}
