import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ClioRepository, ViewOpening } from '@clio/core/v3';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useThemeKey } from '@clio/view-kit/react/theme-values';
import { PresentationNavigation } from '../presentation-navigation';
import { PageSession, type PageState, type PageSurroundings } from './page-session';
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
    'locator' | 'locatorAt' | 'onLeave' | 'onRecheck' | 'onSaved' | 'onUnsupported'
  > & {
    /** Tells a file apart from others of its name; empty where there is none. */
    fileKey: string;
  },
): { session: PageSession; page: PageState } {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const navigate = useNavigate();
  const openTab = useContext(WorkbenchOpen);
  const enlarge = useContext(WorkbenchEnlarge);
  const artifacts = useContext(PresentationNavigation)?.artifacts;
  const themeKey = useThemeKey();
  const { fileKey, locator, locatorAt, onLeave, onRecheck, onSaved, onUnsupported } = options;
  const { placement, session_id, view, workspace_id } = opening;
  const surroundings = useMemo<PageSurroundings>(
    () => ({
      // The same view on the same file, wherever it is opened; a tab's is its conversation's.
      memoryKey: JSON.stringify([
        ...[scope, workspace_id, view, placement, fileKey],
        fileKey ? null : session_id,
      ]),
      locator,
      locatorAt,
      scope,
      openTab,
      enlarge,
      navigate,
      artifacts: artifacts ?? {},
      onLeave,
      onRecheck,
      onSaved,
      onUnsupported,
    }),
    [
      artifacts,
      enlarge,
      fileKey,
      locator,
      locatorAt,
      navigate,
      onLeave,
      onRecheck,
      onSaved,
      onUnsupported,
      openTab,
      placement,
      scope,
      session_id,
      view,
      workspace_id,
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
