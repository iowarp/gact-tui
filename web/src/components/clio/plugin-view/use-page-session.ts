import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ClioRepository, ViewFileSource, ViewOpening } from '@clio/core/v3';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useThemeKey } from '@clio/view-kit/react/theme-values';
import { PresentationNavigation } from '../presentation-navigation';
import { SavedPage } from './saved-page-context';
import { PageSession, type PageState, type PageSurroundings } from './page-session';
import { memoryKey } from './requests/memory';
import { WorkbenchEnlarge } from './requests/enlarge';
import { WorkbenchOpen } from './requests/open';

/** A page that never says it has drawn is shown anyway after this. */
const COVER_MS = 8_000;

/**
 * The page of one opening, for the component mounted for it: key that component by the
 * opening's id.
 */
export function usePageSession(
  repository: ClioRepository,
  opening: ViewOpening,
  options: Pick<
    PageSurroundings,
    'locator' | 'locatorAt' | 'onLeave' | 'onPageSaved' | 'onSaved' | 'onUnsupported' | 'resumed'
  > & {
    file: ViewFileSource | null;
  },
): { session: PageSession; page: PageState } {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const navigate = useNavigate();
  const openTab = useContext(WorkbenchOpen);
  const enlarge = useContext(WorkbenchEnlarge);
  const artifacts = useContext(PresentationNavigation)?.artifacts;
  const themeKey = useThemeKey();
  const { locator, locatorAt, onLeave, onPageSaved, onSaved, onUnsupported, resumed } = options;
  const kept = memoryKey(scope, opening, options.file);
  const saved = useContext(SavedPage);
  const surroundings = useMemo<PageSurroundings>(
    () => ({
      memoryKey: kept,
      locator,
      locatorAt,
      scope,
      openTab,
      enlarge,
      navigate,
      artifacts: artifacts ?? {},
      onLeave,
      onPageSaved,
      onSaved,
      onUnsupported,
      resumed,
      saved: saved?.settings,
    }),
    [
      artifacts,
      enlarge,
      kept,
      locator,
      locatorAt,
      navigate,
      onLeave,
      onPageSaved,
      onSaved,
      onUnsupported,
      openTab,
      resumed,
      saved,
      scope,
    ],
  );
  const [session] = useState(() => new PageSession(repository, opening, surroundings));
  const page = useSyncExternalStore(session.subscribe, session.read);
  useEffect(() => session.surround(surroundings), [session, surroundings]);
  useEffect(() => session.start(), [session]);
  useEffect(() => session.themeChanged(), [session, themeKey]);
  const { drawn, loads } = page;
  useEffect(() => {
    if (drawn) return;
    const timer = window.setTimeout(session.uncover, COVER_MS);
    return () => window.clearTimeout(timer);
  }, [drawn, loads, session]);
  return { session, page };
}
