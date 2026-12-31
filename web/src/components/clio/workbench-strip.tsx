import { memo, type ReactNode } from 'react';
import { ListIcon } from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@clio/view-kit/react/context-menu';
import { cn } from '@clio/view-kit/react/cn';
import { drawsWindowControls } from '@/tauri/window-chrome';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { MenuRow } from './primitives/menu-row';
import { tourAnchor } from '@/lib/school/anchors';
import { t } from '@lingui/core/macro';

export type WorkbenchListView =
  | 'files'
  | 'sources'
  | 'artifacts'
  | 'activity'
  | 'runs'
  | 'automations'
  | 'terminal'
  | 'browser';

/** Every strip list, Files included, opens as a workbench tab. */
export type WorkbenchTabListView = WorkbenchListView;

export interface WorkbenchStripItem {
  /** A plugin's own tab launches as `plugin:<plugin>/<tab>`. */
  id: WorkbenchListView | 'changes' | 'agent' | 'science-log' | `plugin:${string}`;
  label: string;
  icon: ReactNode;
  /** 1-based place on the strip; Ctrl+Shift+N (⌥⌘N on a Mac) reaches it. */
  position?: number;
  /** Lit: the item's tab is the one in view. */
  pressed: boolean;
  /** A small count on the corner (child agents running). */
  count?: number;
}

/** The list a tool's right-click (or the context-menu key) shows. */
const TOOL_LISTS: Record<'terminal' | 'browser', string> = {
  terminal: t`Show open terminals`,
  browser: t`Show browser pages`,
};

/**
 * The workbench's outer edge, a launcher: each icon opens or focuses its list
 * as a tab (clicking the lit icon goes back to the tab before). Terminal and
 * Browser, after them, open one more terminal or new page on every press; their
 * right-click menu shows the list of those already open. It sits on the window
 * edge so it never moves when the panel is resized.
 */
export const WorkbenchStrip = memo(function WorkbenchStrip({
  items,
  onSelect,
  onShowList,
  trailing,
}: {
  items: readonly WorkbenchStripItem[];
  onSelect: (id: WorkbenchStripItem['id']) => void;
  /** Shows Terminal's or Browser's list, from its right-click menu. */
  onShowList?: (view: 'terminal' | 'browser') => void;
  /** Controls pinned to the strip's foot (none yet; the gear is a follow-up). */
  trailing?: ReactNode;
}) {
  const isTool = (item: WorkbenchStripItem) => item.id === 'terminal' || item.id === 'browser';
  const isPlugin = (item: WorkbenchStripItem) => item.id.startsWith('plugin:');
  const lists = items.filter((item) => !isTool(item) && !isPlugin(item));
  const tools = items.filter(isTool);
  // The plugins' own tabs, after the host's: any plugin the conversation mounts.
  const plugins = items.filter(isPlugin);
  const button = (item: WorkbenchStripItem) => (
    <IconButton
      key={item.id}
      aria-pressed={item.pressed}
      count={item.count}
      data-strip-item={item.id}
      icon={item.icon}
      label={item.label}
      onClick={() => onSelect(item.id)}
      // Terminal shows its own key (Ctrl+`), as the keyboard map draws it; its position still works.
      shortcut={item.id === 'terminal' ? 'terminal' : item.position ? 'strip-position' : undefined}
      shortcutPosition={item.id === 'terminal' ? undefined : item.position}
      // Under its icon, inside the rail: left of the rail is pocket content (tree labels).
      shortcutSide="under-icon"
      tooltipSide="left"
      // Matches FrameTab's rounded, filled, edged selected state and distinct hover.
      className="size-8 rounded-[7px] border border-transparent text-muted-foreground transition-colors [&:not([aria-pressed=true])]:hover:bg-menu-highlight/65 [&:not([aria-pressed=true])]:hover:text-foreground dark:[&:not([aria-pressed=true])]:hover:bg-muted/85 aria-pressed:border-input aria-pressed:bg-popover aria-pressed:text-foreground aria-pressed:shadow-xs dark:aria-pressed:bg-menu-highlight dark:aria-pressed:shadow-none"
    />
  );
  const tool = (item: WorkbenchStripItem) => {
    const view = item.id;
    if (!onShowList || (view !== 'terminal' && view !== 'browser')) return button(item);
    return (
      <ContextMenu key={item.id} modal={false}>
        <ContextMenuTrigger asChild>
          {/* `contents`: the cell stays the strip's own flex item. */}
          <div className="contents">{button(item)}</div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuItem onSelect={() => onShowList(view)}>
            <MenuRow icon={<ListIcon />} label={TOOL_LISTS[view]} />
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  };
  return (
    <div
      role="toolbar"
      aria-label={t`Workbench lists`}
      aria-orientation="vertical"
      data-slot="workbench-strip"
      {...tourAnchor('workbench-lists')}
      className="flex w-11 shrink-0 flex-col items-center gap-0.5 border-l border-border bg-sidebar pb-2"
    >
      {/* The strip starts under the top band: on Windows/Linux desktop its first
          56px sit under the frameless window buttons, so the border stops there;
          otherwise the rail's left border runs to the top edge to frame the content. */}
      <div
        aria-hidden="true"
        className={cn(
          'mb-1 h-14 shrink-0 border-b border-border bg-background',
          drawsWindowControls() ? '-ml-px w-[calc(100%+1px)]' : 'w-full',
        )}
        data-tauri-drag-region="deep"
      />
      {lists.map(button)}
      {tools.length ? (
        <span aria-hidden="true" className="my-[5px] h-px w-5 shrink-0 bg-border" />
      ) : null}
      {tools.map(tool)}
      {plugins.length ? (
        <span aria-hidden="true" className="my-[5px] h-px w-5 shrink-0 bg-border" />
      ) : null}
      {plugins.map(button)}
      {trailing ? <div className="mt-auto flex flex-col items-center gap-1">{trailing}</div> : null}
    </div>
  );
});
