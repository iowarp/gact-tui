import {
  AtSignIcon,
  ChevronDownIcon,
  CopyIcon,
  FolderIcon,
  PinIcon,
  PinOffIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { vocab } from '@/lib/brand-vocabulary';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@clio/view-kit/react/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Button } from '@clio/view-kit/react/button';
import { TabsList, TabsTrigger } from '@clio/view-kit/react/tabs';
import { Sortable, SortableItem, SortableItemHandle } from '@/components/reui/sortable';
import type { WorkspaceReference } from '@clio/core/v3';
import {
  addReferenceToComposer,
  useComposerReferenceAvailable,
} from '@/lib/composer-reference-requests';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { tourAnchor } from '@/lib/school/anchors';
import { useVariantTryTabLabels } from '@/lib/variant-try-tabs';
import { useShortcut, useShortcutPresentation } from '@/lib/shortcuts/hooks';
import { PluginTabIcon } from '@/lib/a2ui/plugin-tab-icons';
import { ArtifactTypeIcon } from './artifact-type-icon';
import { BrowserPageIcon } from './browser-page-icon';
import { fileViewerReference } from './file-viewer-location';
import { FileTypeIcon } from './file-type-icon';
import { AttachedFolderIcon, hostFolderOf } from './host-folder';
import { ActivityKindIcon } from './workbench-activity-icon';
import { FrameTab } from '@clio/view-kit/react/frame-bar';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { refocusActiveCanvasTab } from './workbench-focus';
import { HeldKeyBadge } from './primitives/key-chip';
import { MenuRow, menuAcceleratorKeyDown } from './primitives/menu-row';
import {
  nextTabRowFit,
  overflowTabs,
  sharedTabCap,
  TAB_NAME_MIN_PX,
  tabChanged,
  workbenchListTabIcons,
  workbenchTabIcons,
  workbenchTabLabel,
  workbenchTabPath,
  workbenchTabVersions,
  type TabRowFit,
} from './workbench-tab-icons';
import type { WorkbenchTab } from './workbench-shared';
import { plural, t, ph } from '@lingui/core/macro';

/** The tab list's gap (gap-1). */
const TAB_GAP_PX = 4;
/** The "N more tabs" button (px-1.5, count and chevron) and the header gap before it. */
const OVERFLOW_BUTTON_PX = 44;
/** An icon-only tab (FrameTab's `w-[34px]`), to estimate what compacting one saves. */
const COMPACT_TAB_PX = 34;

export function WorkbenchTabIcon({ tab }: { tab: WorkbenchTab }) {
  if (tab.kind === 'artifact' && tab.artifact)
    return <ArtifactTypeIcon artifact={tab.artifact} className="size-3.5" />;
  if (tab.kind === 'activity')
    return <ActivityKindIcon kind={tab.activityKind} className="size-3.5" />;
  // A tab that drops its name keeps a format icon that tells it apart (workbench-lineage).
  if (tab.kind === 'workspace-file') return <FileTypeIcon className="size-3.5" name={tab.path} />;
  if (tab.kind === 'resource' && hostFolderOf(tab.resource))
    return <AttachedFolderIcon aria-hidden="true" className="size-3.5" />;
  if (tab.kind === 'browser')
    return <BrowserPageIcon pageId={tab.pageId} sessionId={tab.sessionId} />;
  if (tab.kind === 'plugin') return <PluginTabIcon className="size-3.5" name={tab.icon} />;
  const Icon = tab.kind === 'list' ? workbenchListTabIcons[tab.view] : workbenchTabIcons[tab.kind];
  return <Icon aria-hidden="true" className="size-3.5" />;
}

/** The composer reference for a tab that names a file or artifact. */
function workbenchTabReference(
  tab: WorkbenchTab,
  workspaceId: string | undefined,
): WorkspaceReference | undefined {
  if (!workspaceId) return undefined;
  const path = workbenchTabPath(tab);
  if (path !== undefined)
    return fileViewerReference({ kind: 'workspace', path, mediaType: 'text/plain', workspaceId });
  if (tab.kind === 'artifact' && tab.artifact)
    return fileViewerReference({ kind: 'artifact', artifact: tab.artifact, workspaceId });
  if (tab.kind === 'resource')
    return fileViewerReference({ kind: 'resource', resource: tab.resource, workspaceId });
  return undefined;
}

export interface WorkbenchTabRowProps {
  /** Where "Add to message" sends a file or artifact tab. */
  workspaceId?: string;
  /** Display order: pinned tabs first. */
  tabs: readonly WorkbenchTab[];
  activeTabId: string;
  pinnedIds: ReadonlySet<string>;
  changedPaths: ReadonlySet<string>;
  stripRef: RefObject<HTMLDivElement | null>;
  activeTabRef: RefObject<HTMLDivElement | null>;
  onSelect: (tabId: string) => void;
  onReorder: (tabs: WorkbenchTab[]) => void;
  onClose: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onCloseToRight: (tabId: string) => void;
  onTogglePin: (tabId: string) => void;
  onMove: (tabId: string, delta: -1 | 1) => void;
  onShowInFiles: (tab: WorkbenchTab) => void;
  /** After the tabs, at the end of the row (Maximize). */
  trailing?: ReactNode;
}

/**
 * The frame's tab row: drag to reorder, middle-click or the close-tab key
 * (Delete, ⌘⌫ on a Mac) to close, a
 * right-click menu with letter keys, pinned tabs first as icons. When the row
 * is short, inactive names shorten with an ellipsis, then inactive tabs shrink
 * to icons, then the rest go behind a menu.
 */
export function WorkbenchTabRow({
  tabs,
  activeTabId,
  pinnedIds,
  changedPaths,
  stripRef,
  activeTabRef,
  onSelect,
  onReorder,
  onClose,
  onCloseOthers,
  onCloseToRight,
  onTogglePin,
  onMove,
  onShowInFiles,
  trailing,
  workspaceId,
}: WorkbenchTabRowProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  // The header, not the scroller: the "N more tabs" list button narrows the
  // scroller, and measuring that would undo the fit it caused.
  const headerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [menuTabId, setMenuTabId] = useState<string>();
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const update = () => setWidth(header.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const pinnedKey = tabs.map((tab) => (pinnedIds.has(tab.id) ? '1' : '0')).join('');
  const tryLabels = useVariantTryTabLabels(tabs);
  const tabLabel = (tab: WorkbenchTab) => tryLabels?.get(tab.id) ?? workbenchTabLabel(tab);
  const tabVersions = workbenchTabVersions(tabs, tabLabel);
  const fitKey = `${width}|${activeTabId}|${pinnedKey}|${tabs
    .map(
      (tab) =>
        `${tab.id}:${tabLabel(tab)}${tabVersions.get(tab.id) ?? ''}${tab.openedByAgent ? '+' : ''}`,
    )
    .join('|')}`;
  const [measured, setMeasured] = useState<{
    key: string;
    fit: TabRowFit;
    shown: number;
    compacted: number;
    /** The widest an inactive named tab may be (`shorten`, `compact`); its name ends in an ellipsis. */
    cap?: number;
  }>({ key: fitKey, fit: 'full', shown: 0, compacted: 0 });
  // Any change starts again from full names; the layout effect below then
  // steps down while the row still overflows, before the browser paints.
  if (measured.key !== fitKey) setMeasured({ key: fitKey, fit: 'full', shown: 0, compacted: 0 });
  const fit = measured.key === fitKey ? measured.fit : 'full';
  const cap = measured.key === fitKey && fit !== 'overflow' ? measured.cap : undefined;
  // Tab ids, the most recently open first: the list at the end takes the least recent.
  const [recency, setRecency] = useState<string[]>([]);
  if (activeTabId && recency[0] !== activeTabId)
    setRecency([
      activeTabId,
      ...recency.filter((id) => id !== activeTabId && tabs.some((tab) => tab.id === id)),
    ]);
  const hidden = fit === 'overflow' ? overflowTabs(tabs, activeTabId, recency, measured.shown) : [];
  const hiddenIds = new Set(hidden.map((tab) => tab.id));
  const moreTabs = plural(hidden.length, { one: '# more tab', other: '# more tabs' });
  const shownTabs = hidden.length ? tabs.filter((tab) => !hiddenIds.has(tab.id)) : tabs;
  // Inactive named tabs, the least recently used first: they become icons one
  // at a time, so the rest keep their names while there is room.
  const compactOrder = overflowTabs(tabs, activeTabId, recency, 0)
    .filter((tab) => !pinnedIds.has(tab.id))
    .reverse();
  const compactIds =
    fit === 'compact'
      ? new Set(compactOrder.slice(0, measured.compacted).map((tab) => tab.id))
      : undefined;
  // The inactive named tabs the cap shortens: the rest of `compactOrder`.
  const cappedIds =
    cap !== undefined
      ? new Set(compactOrder.slice(fit === 'compact' ? measured.compacted : 0).map((tab) => tab.id))
      : undefined;
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || host.scrollWidth <= host.clientWidth + 1) return;
    const excess = host.scrollWidth - host.clientWidth;
    setMeasured((current) => {
      if (current.key !== fitKey) return current;
      if (current.fit === 'full') {
        // Shorten the inactive names alike before any becomes an icon; when
        // they would go under TAB_NAME_MIN_PX, the least recently used become
        // icons and the rest share the room that frees.
        const widths = compactOrder.map(
          (tab) =>
            host.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(tab.id)}"]`)?.offsetWidth ??
            0,
        );
        const named = widths.reduce((sum, width) => sum + width + TAB_GAP_PX, 0);
        const fixed = host.scrollWidth - named;
        for (let compacted = 0; compacted <= compactOrder.length; compacted += 1) {
          const rest = widths.slice(compacted);
          const room =
            host.clientWidth -
            fixed -
            compacted * (COMPACT_TAB_PX + TAB_GAP_PX) -
            rest.length * TAB_GAP_PX;
          const shared = sharedTabCap(rest, room);
          if (shared < TAB_NAME_MIN_PX) continue;
          if (!rest.length && compacted === 0) break;
          return {
            key: fitKey,
            fit: compacted ? 'compact' : 'shorten',
            shown: 0,
            compacted,
            cap: Number.isFinite(shared) ? shared : undefined,
          };
        }
        return { key: fitKey, fit: 'compact', shown: 0, compacted: compactOrder.length };
      }
      if (current.fit !== 'overflow' && current.cap !== undefined) {
        // A pixel or two short of the estimate: shorten a little more, or
        // make the next tab an icon.
        const capped = compactOrder.length - (current.fit === 'compact' ? current.compacted : 0);
        const next = current.cap - Math.ceil(excess / Math.max(1, capped)) - 1;
        if (capped > 0 && next >= TAB_NAME_MIN_PX) return { ...current, cap: next };
        if (current.compacted < compactOrder.length)
          return { ...current, fit: 'compact', compacted: current.compacted + 1, cap: undefined };
        return { ...current, fit: 'compact', cap: undefined };
      }
      if (current.fit === 'compact' && current.compacted < compactOrder.length)
        return { ...current, compacted: current.compacted + 1 };
      if (current.fit === 'compact') {
        // Into the list in one pass: the compact widths are the ones the
        // shown tabs keep, so count how many fit beside the list button.
        // The loop below still steps down if the estimate is short.
        const widths = new Map<string, number>();
        for (const node of host.querySelectorAll<HTMLElement>('[data-tab-id]'))
          widths.set(node.dataset.tabId ?? '', node.offsetWidth + TAB_GAP_PX);
        const room = host.clientWidth - OVERFLOW_BUTTON_PX;
        let shown = Math.max(0, tabs.length - 2);
        while (shown > 0) {
          const listed = new Set(
            overflowTabs(tabs, activeTabId, recency, shown).map((tab) => tab.id),
          );
          const used = tabs.reduce(
            (sum, tab) => (listed.has(tab.id) ? sum : sum + (widths.get(tab.id) ?? 0)),
            0,
          );
          if (used <= room) break;
          shown -= 1;
        }
        return { ...current, fit: nextTabRowFit(current.fit), shown };
      }
      return current.shown > 0 ? { ...current, shown: current.shown - 1 } : current;
    });
    // Keyed on the fit inputs, not the rebuilt `compactOrder` array: reading
    // scrollWidth forces a style and layout pass, too costly on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit, fitKey, measured.compacted, measured.shown, recency]);

  const openedByAgent = useMemo(
    () => ({
      short: t`by ${ph({ name: vocab.agent })}`,
      label: t`opened by ${ph({ name: vocab.agent })}`,
    }),
    [],
  );
  const closeTabKeys = useShortcutPresentation('close-tab')?.aria;
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId, activeTabRef, tabs.length]);
  useShortcut(
    'close-tab',
    () => {
      onClose(activeTabId);
      refocusActiveCanvasTab(stripRef.current?.closest('aside') ?? null);
    },
    {
      region: stripRef,
      enabled: Boolean(activeTabId),
    },
  );

  const menuTab = tabs.find((tab) => tab.id === menuTabId);
  const menuIndex = menuTab ? tabs.indexOf(menuTab) : -1;
  const menuPath = menuTab ? workbenchTabPath(menuTab) : undefined;
  const composerOpen = useComposerReferenceAvailable(workspaceId);
  const menuReference = menuTab ? workbenchTabReference(menuTab, workspaceId) : undefined;
  const addReason = !menuReference
    ? t`Not a file or artifact`
    : !composerOpen
      ? t`Open a conversation to add it to a message`
      : undefined;

  return (
    <div
      // A layout boundary: fitting and scrolling the tabs never re-lays out the page.
      // On the desktop the row is the right end of the window's top band: its empty
      // space moves the window. The window's buttons sit over the view strip's band
      // cell and the row's end, which leaves room for whatever they overhang.
      className="flex h-14 shrink-0 items-center gap-1 border-b border-border bg-sidebar/60 pr-[calc(max(0px,var(--window-controls-width)-2.75rem)+0.5rem)] pl-2 select-none [contain:size_layout_style]"
      data-slot="canvas-header"
      data-tauri-drag-region="deep"
      ref={headerRef}
      {...tourAnchor('side-panel-tabs')}
    >
      {/* Non-modal: a modal menu restyles <body> (scroll lock, pointer
          events), which recalculates style for the whole page on open. */}
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>
          <div
            className="@container no-scrollbar min-w-0 flex-1 self-stretch overflow-x-auto overflow-y-hidden data-[scrolled-start=true]:[mask-image:linear-gradient(to_right,transparent,black_2rem)]"
            data-fit={fit}
            data-slot="canvas-tab-row"
            onContextMenu={(event: MouseEvent<HTMLDivElement>) => {
              const id = (event.target as Element)
                .closest('[data-tab-id]')
                ?.getAttribute('data-tab-id');
              if (!id) {
                event.preventDefault();
                return;
              }
              setMenuTabId(id);
            }}
            ref={(node) => {
              hostRef.current = node;
              stripRef.current = node;
            }}
          >
            <Sortable
              asChild
              getItemValue={(tab: WorkbenchTab) => tab.id}
              // Only the shown tabs move; the listed ones keep their places.
              onValueChange={(next: WorkbenchTab[]) => {
                if (!hidden.length) return onReorder(next);
                let shownIndex = 0;
                onReorder(
                  tabs.map((tab) => (hiddenIds.has(tab.id) ? tab : (next[shownIndex++] ?? tab))),
                );
              }}
              strategy="horizontal"
              value={shownTabs as WorkbenchTab[]}
            >
              <TabsList
                className="h-full w-max items-center justify-start gap-1 rounded-none bg-transparent p-0 group-data-horizontal/tabs:h-full"
                variant="line"
              >
                {shownTabs.map((tab) => {
                  const active = tab.id === activeTabId;
                  const label = tabLabel(tab);
                  const version = tabVersions.get(tab.id);
                  const path = workbenchTabPath(tab);
                  return (
                    // dnd-kit's {...attributes} would give this wrapper role="button",
                    // a disallowed child of the tablist (axe aria-required-children);
                    // every ARIA attribute is overridden to undefined so it stays a
                    // plain div. The drag handle is the TabsTrigger (listeners only).
                    <SortableItem
                      aria-describedby={undefined}
                      aria-disabled={undefined}
                      aria-roledescription={undefined}
                      asChild
                      key={tab.id}
                      role={undefined}
                      tabIndex={undefined}
                      value={tab.id}
                    >
                      <FrameTab
                        active={active}
                        changed={tabChanged(tab, changedPaths)}
                        // The row is a size container: one tab never outgrows it.
                        className="max-w-[min(14rem,100cqw)]"
                        compact={fit === 'overflow' || Boolean(compactIds?.has(tab.id))}
                        data-tab-id={tab.id}
                        icon={<WorkbenchTabIcon tab={tab} />}
                        label={label}
                        mark={tab.openedByAgent ? openedByAgent : undefined}
                        onClose={() => onClose(tab.id)}
                        pinned={pinnedIds.has(tab.id)}
                        ref={active ? activeTabRef : undefined}
                        style={cappedIds?.has(tab.id) ? { maxWidth: cap } : undefined}
                        title={[path ?? label, version].filter(Boolean).join(' ')}
                        version={version}
                        renderTrigger={({ className, children }) => (
                          <SortableItemHandle asChild>
                            <TabsTrigger
                              aria-keyshortcuts={closeTabKeys}
                              className={`${className} h-full justify-start border-0 bg-transparent py-0 [font-weight:inherit] text-inherit shadow-none after:hidden data-[state=inactive]:hover:bg-transparent data-[state=inactive]:hover:text-inherit data-[state=active]:border-transparent data-[state=active]:bg-transparent data-[state=active]:[font-weight:inherit] data-[state=active]:text-inherit data-[state=active]:shadow-none dark:data-[state=inactive]:hover:bg-transparent dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent`}
                              onClick={() => {
                                if (!active) onSelect(tab.id);
                              }}
                              onAuxClick={(event) => {
                                if (event.button !== 1) return;
                                event.preventDefault();
                                event.stopPropagation();
                                onClose(tab.id);
                              }}
                              value={tab.id}
                            >
                              {children}
                            </TabsTrigger>
                          </SortableItemHandle>
                        )}
                      />
                    </SortableItem>
                  );
                })}
              </TabsList>
            </Sortable>
            {/* On the active tab's bottom edge, between its name and the frame bar's icons. */}
            {tabs.length > 1 ? (
              <HeldKeyBadge
                anchor={activeTabRef}
                id="previous-tab"
                pairId="next-tab"
                side="bottom-edge"
              />
            ) : null}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-60" onKeyDown={menuAcceleratorKeyDown}>
          {menuTab ? (
            <>
              <ContextMenuItem data-accelerator="P" onSelect={() => onTogglePin(menuTab.id)}>
                <MenuRow
                  accelerator="P"
                  icon={pinnedIds.has(menuTab.id) ? <PinOffIcon /> : <PinIcon />}
                  label={pinnedIds.has(menuTab.id) ? t`Unpin` : t`Pin`}
                />
              </ContextMenuItem>
              <ContextMenuItem
                data-accelerator="A"
                disabled={addReason !== undefined}
                onSelect={() => {
                  if (menuReference && addReferenceToComposer(menuReference, workspaceId))
                    toast.success(t`Added ${ph({ label: menuReference.label })} to the message.`);
                }}
              >
                <MenuRow
                  accelerator="A"
                  description={addReason}
                  icon={<AtSignIcon />}
                  label={t`Add to message`}
                />
              </ContextMenuItem>
              <ContextMenuItem
                data-accelerator="F"
                disabled={menuPath === undefined}
                onSelect={() => onShowInFiles(menuTab)}
              >
                <MenuRow accelerator="F" icon={<FolderIcon />} label={t`Show in Files`} />
              </ContextMenuItem>
              <ContextMenuItem
                data-accelerator="Y"
                disabled={menuPath === undefined}
                onSelect={() => {
                  if (menuPath) void navigator.clipboard?.writeText(menuPath);
                }}
              >
                <MenuRow accelerator="Y" icon={<CopyIcon />} label={t`Copy path`} />
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem data-accelerator="C" onSelect={() => onClose(menuTab.id)}>
                <MenuRow accelerator="C" icon={<CloseIcon />} label={t`Close`} />
              </ContextMenuItem>
              <ContextMenuItem
                data-accelerator="O"
                disabled={tabs.length < 2}
                onSelect={() => onCloseOthers(menuTab.id)}
              >
                <MenuRow accelerator="O" label={t`Close others`} />
              </ContextMenuItem>
              <ContextMenuItem
                data-accelerator="R"
                disabled={menuIndex >= tabs.length - 1}
                onSelect={() => onCloseToRight(menuTab.id)}
              >
                <MenuRow accelerator="R" label={t`Close to the right`} />
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem disabled={menuIndex <= 0} onSelect={() => onMove(menuTab.id, -1)}>
                <MenuRow label={t`Move left`} />
              </ContextMenuItem>
              <ContextMenuItem
                disabled={menuIndex >= tabs.length - 1}
                onSelect={() => onMove(menuTab.id, 1)}
              >
                <MenuRow label={t`Move right`} />
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
      {hidden.length ? (
        <DropdownMenu>
          <NamedTooltip label={moreTabs}>
            <DropdownMenuTrigger asChild>
              <Button
                aria-label={moreTabs}
                className="h-7 shrink-0 gap-0.5 rounded-[6px] px-1.5 font-mono text-label text-muted-foreground tabular-nums hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground"
                data-slot="tab-overflow"
                variant="ghost"
              >
                {hidden.length}
                <ChevronDownIcon aria-hidden="true" className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
          </NamedTooltip>
          <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
            {hidden.map((tab) => (
              <DropdownMenuItem key={tab.id} onSelect={() => onSelect(tab.id)}>
                <MenuRow
                  icon={<WorkbenchTabIcon tab={tab} />}
                  label={[
                    tabLabel(tab),
                    tabVersions.get(tab.id),
                    tab.openedByAgent && `(${openedByAgent.label})`,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {trailing}
    </div>
  );
}
