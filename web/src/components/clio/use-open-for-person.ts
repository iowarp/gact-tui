import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { WorkbenchTab } from './workbench-shared';

/** How long a list in front of the person counts as used after their last input in the panel. */
const LIST_IN_USE_MS = 10_000;

interface OpenForPerson {
  /** The person is using the panel now, so nothing the agent opens comes in front of them. */
  inUse: () => boolean;
  /** Add the agent's tab, marked as its own: in front, or behind the tab the person is using. */
  openForPerson: (tab: WorkbenchTab, over?: string) => void;
  /** The panel was open before the newest request came: what is in it stays mounted. */
  wasOpen: boolean;
  /** The panel's listeners, which note when the person last used it. */
  panelInput: {
    onKeyDownCapture: () => void;
    onPointerDownCapture: () => void;
    onWheelCapture: () => void;
  };
}

/**
 * Where a tab the agent opens for the person goes (`show_in_workbench`, `browser_open` with
 * `show`, the tab of a plugin it made). It comes in front only where it takes nothing from them:
 *
 * - the panel was closed;
 * - it shows one of the panel's lists (Files, Activity, ...), and they gave no input in the
 *   panel for {@link LIST_IN_USE_MS};
 * - it shows a tab the agent itself put there, and they have not touched the panel since.
 *
 * In every other case it is added behind the tab they are in, marked as opened by the agent.
 */
export function useOpenForPerson({
  request,
  aside,
  visible,
  latest,
  setTabs,
  setActiveTabId,
}: {
  /** The newest open request's key. */
  request?: string;
  aside: RefObject<HTMLElement | null>;
  visible: boolean;
  latest: RefObject<{ active?: WorkbenchTab; tabs: readonly WorkbenchTab[] }>;
  setTabs: (change: (current: WorkbenchTab[]) => WorkbenchTab[]) => void;
  setActiveTabId: (tabId: string) => void;
}): OpenForPerson {
  // What the agent opens also opens a closed panel, in the same commit: only an effect after
  // that says that the panel is open, so the tab is judged by the panel as it was.
  const wasVisible = useRef(false);
  useEffect(() => {
    wasVisible.current = visible;
  }, [visible]);
  const [seen, setSeen] = useState({ request, visible, wasOpen: false });
  if (seen.request !== request || seen.visible !== visible)
    setSeen({
      request,
      visible,
      wasOpen: seen.request === request ? seen.wasOpen : seen.visible,
    });
  const used = useRef(Number.NEGATIVE_INFINITY);
  const cameInFront = useRef(Number.NEGATIVE_INFINITY);
  const panelInput = useMemo(() => {
    const note = () => {
      used.current = performance.now();
    };
    return { onKeyDownCapture: note, onPointerDownCapture: note, onWheelCapture: note };
  }, []);

  const inUse = useCallback(() => {
    if (!wasVisible.current) return false;
    const { active } = latest.current;
    if (!active) return false;
    // A page in a frame keeps its input to itself; that it has the keyboard is seen.
    const focused = document.activeElement;
    if (focused?.tagName === 'IFRAME' && aside.current?.contains(focused)) return true;
    if (active.kind === 'list') return performance.now() - used.current < LIST_IN_USE_MS;
    return !active.openedByAgent || used.current > cameInFront.current;
  }, [aside, latest]);

  const openForPerson = useCallback(
    (tab: WorkbenchTab, over?: string) => {
      const { active, tabs } = latest.current;
      const there = tabs.find((open) => open.id === tab.id);
      // One the person has open already stays theirs.
      const placed: WorkbenchTab =
        there && !there.openedByAgent ? tab : { ...tab, openedByAgent: true };
      const front = active?.id === over || !inUse();
      setTabs((current) => {
        if (current.some((open) => open.id === tab.id))
          return current
            .filter((open) => open.id !== over)
            .map((open) => (open.id === tab.id ? placed : open));
        if (over && current.some((open) => open.id === over))
          return current.map((open) => (open.id === over ? placed : open));
        return [...current, placed];
      });
      if (!front || active?.id === tab.id) return;
      cameInFront.current = performance.now();
      setActiveTabId(tab.id);
    },
    [inUse, latest, setActiveTabId, setTabs],
  );
  return { inUse, openForPerson, panelInput, wasOpen: seen.wasOpen };
}
