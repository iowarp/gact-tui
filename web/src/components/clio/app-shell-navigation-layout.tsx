import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { PanelImperativeHandle, PanelSize } from 'react-resizable-panels';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { useSidebar } from '@/components/ui/sidebar';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useMenuAction } from '@/tauri/menu-actions';
import {
  MIN_CONVERSATION_WIDTH,
  OPEN_NAVIGATION_WIDTH,
  RESTORE_WIDTH_MS,
} from './app-shell-layout';
import { t } from '@lingui/core/macro';

export function DesktopNavigationLayout({
  navigation,
  children,
  collapseForWorkbench,
  onFoldChange,
}: {
  navigation: ReactNode;
  children: ReactNode;
  collapseForWorkbench: boolean;
  /** Runs once the bar has folded or unfolded, when the content's width has changed. */
  onFoldChange?: () => void;
}) {
  const { open, readLayoutMemory, setOpen, toggleSidebar, updateLayoutMemory } = useSidebar();
  useMenuAction('toggle-left-bar', toggleSidebar);

  useEffect(() => {
    const onSchoolSidebar = (event: Event) => {
      const want = (event as CustomEvent<{ open: boolean }>).detail?.open;
      if (typeof want === 'boolean') setOpen(want, { remember: false });
    };
    window.addEventListener('clio:school-sidebar', onSchoolSidebar);
    return () => window.removeEventListener('clio:school-sidebar', onSchoolSidebar);
  }, [setOpen]);
  const panelRef = useRef<PanelImperativeHandle>(null);
  // Resize callbacks can arrive before a fold commits; they read the latest request.
  const openRef = useRef(open);
  const separatorRef = useRef<HTMLDivElement>(null);
  // Until this time a re-layout of the reopened bar is put back to the person's width.
  const restoreUntilRef = useRef(0);
  const keyInputRef = useRef(false);
  // The remembered width before a run of shrinking key presses; undefined outside a run.
  const keyShrinkStartRef = useRef<number | null | undefined>(undefined);
  // Below 1024px the bar shrinks to its icon strip by itself; the panel icon still reopens it.
  const narrow = useMediaQuery('(max-width: 1023px)');
  const collapse = collapseForWorkbench || narrow;

  const restorePersonWidth = useCallback(() => {
    const panel = panelRef.current;
    if (!panel || !openRef.current) return;
    const width = readLayoutMemory().personWidth ?? OPEN_NAVIGATION_WIDTH;
    if (Math.abs(panel.getSize().inPixels - width) > 1) panel.resize(`${width}px`);
  }, [readLayoutMemory]);

  /** The person is dragging the separator or working it from the keyboard. */
  const personOnSeparator = () => {
    const separator = separatorRef.current;
    return (
      separator !== null &&
      (separator.getAttribute('data-separator') === 'active' ||
        document.activeElement === separator)
    );
  };

  // The fold flag lives in the provider: below 768px the phone layout replaces this one.
  useEffect(() => {
    const memory = readLayoutMemory();
    const wasCollapsed = memory.collapsed;
    updateLayoutMemory({ collapsed: collapse });

    if (collapse && !wasCollapsed) {
      if (open) {
        updateLayoutMemory({ reopenOnWiden: true });
        setOpen(false, { remember: false });
      }
      return;
    }
    if (!collapse && wasCollapsed) {
      const reopen = memory.reopenOnWiden && !open;
      updateLayoutMemory({ reopenOnWiden: false });
      if (reopen) setOpen(true, { remember: false });
      return;
    }
    // The person opened the folded bar; whatever they choose next is theirs.
    if (collapse && open) updateLayoutMemory({ reopenOnWiden: false });
  }, [collapse, open, readLayoutMemory, setOpen, updateLayoutMemory]);

  useEffect(() => {
    openRef.current = open;
    const panel = panelRef.current;
    if (!panel) return;
    if (!open) {
      panel.collapse();
      return;
    }
    // The library expands to a width it clamped while folded, and the window's own
    // re-layout lands after this effect (1440 -> 768 -> 1440 scaled the strip and then
    // clamped the bar to 216 px). Until that settles, the open bar is held at the
    // person's width, or 292 px if they never set one.
    restoreUntilRef.current = performance.now() + RESTORE_WIDTH_MS;
    panel.expand();
    restorePersonWidth();
  }, [open, restorePersonWidth]);

  // The width comes from the committed layout, as the library computes it: the DOM
  // can still show the previous pointer step or key press when this reports.
  const rememberPersonWidth = (
    layout: Record<string, number>,
    meta: { isUserInteraction: boolean },
  ) => {
    if (!meta.isUserInteraction) return;
    restoreUntilRef.current = 0;
    const separator = separatorRef.current;
    const share = layout['workspace-navigation'];
    if (!separator || share === undefined) return;
    const panels = [separator.previousElementSibling, separator.nextElementSibling];
    const groupWidth = panels.reduce(
      (total, panel) => total + (panel instanceof HTMLElement ? panel.offsetWidth : 0),
      0,
    );
    const size = Math.round((share / 100) * groupWidth);
    if (!openRef.current) return;
    const remembered = readLayoutMemory().personWidth;
    if (!keyInputRef.current) keyShrinkStartRef.current = undefined;
    else if (size >= (remembered ?? OPEN_NAVIGATION_WIDTH)) keyShrinkStartRef.current = undefined;
    else if (keyShrinkStartRef.current === undefined) keyShrinkStartRef.current = remembered;
    if (size >= 216) updateLayoutMemory({ personWidth: size });
  };

  const synchronizeCollapsedState = (
    size: PanelSize,
    _id: string | number | undefined,
    previous?: PanelSize,
  ) => {
    if (!previous) return;
    if (size.inPixels <= 64 !== previous.inPixels <= 64) onFoldChange?.();
    if (size.inPixels <= 64) {
      if (!openRef.current) return;
      // Only the person folds an open bar by its separator. A re-layout (the
      // canvas closing as the bar reopens) can pass through the strip for a
      // frame; it must not fold the bar or replace the person's choice.
      if (personOnSeparator()) {
        // Arrow keys reach the strip through the 216 px minimum; the person
        // chose the fold, not that step, so reopen at the width before the presses.
        if (keyInputRef.current && keyShrinkStartRef.current !== undefined) {
          updateLayoutMemory({ personWidth: keyShrinkStartRef.current });
        }
        keyShrinkStartRef.current = undefined;
        setOpen((openRef.current = false));
      } else panelRef.current?.expand();
      return;
    }
    if (openRef.current) {
      if (performance.now() < restoreUntilRef.current && !personOnSeparator()) {
        restorePersonWidth();
      }
      return;
    }
    // Only a drag out of the strip reopens the bar. A viewport resize scales
    // the panel too, and must not undo the fold below 1024px.
    if (previous.inPixels <= 64 && size.inPixels >= 216) setOpen((openRef.current = true));
    else panelRef.current?.collapse();
  };

  return (
    <main className="h-full min-h-0 min-w-0 flex-1">
      <ResizablePanelGroup
        className="h-full min-h-0 w-full"
        onLayoutChanged={rememberPersonWidth}
        orientation="horizontal"
      >
        <ResizablePanel
          collapsedSize="56px"
          collapsible
          defaultSize="292px"
          groupResizeBehavior="preserve-pixel-size"
          id="workspace-navigation"
          maxSize="440px"
          minSize="216px"
          onResize={synchronizeCollapsedState}
          panelRef={panelRef}
          style={{ overflow: 'visible' }}
        >
          {navigation}
        </ResizablePanel>
        <ResizableHandle
          aria-label={t`Resize navigation`}
          className="z-20 bg-border/60 after:w-3 hover:bg-primary/50 focus-visible:bg-primary/60"
          elementRef={separatorRef}
          // The library owns onBlur; capture still sees the person leave the separator.
          onBlurCapture={() => (keyShrinkStartRef.current = undefined)}
          // Capture runs before the library's own key and pointer handlers.
          onKeyDownCapture={() => (keyInputRef.current = true)}
          onPointerDownCapture={() => {
            keyInputRef.current = false;
            keyShrinkStartRef.current = undefined;
          }}
          // A double-click reset or a drag is the person's; stop holding the old width.
          onPointerDown={() => (restoreUntilRef.current = 0)}
          // The library resets to 292 px through its own API, which is not reported
          // as the person's change.
          onDoubleClick={() => {
            if (openRef.current) updateLayoutMemory({ personWidth: OPEN_NAVIGATION_WIDTH });
          }}
        />
        {/* The conversation keeps 400 px, so at 768 the open bar keeps its full 292 px. */}
        <ResizablePanel id="workspace-content" minSize={`${MIN_CONVERSATION_WIDTH}px`}>
          {children}
        </ResizablePanel>
      </ResizablePanelGroup>
    </main>
  );
}
