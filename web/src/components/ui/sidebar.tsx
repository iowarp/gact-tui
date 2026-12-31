import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';

import { useIsMobile } from '@clio/view-kit/react/use-mobile';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { cn } from '@clio/view-kit/react/cn';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Separator } from '@clio/view-kit/react/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@clio/view-kit/react/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { PanelLeftIcon } from 'lucide-react';
import { t } from '@lingui/core/macro';

const SIDEBAR_COOKIE_NAME = 'sidebar_state';
const SIDEBAR_HOVER_INTENT_MS = 150;
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** The open state last chosen with the toggle, so a remounted shell keeps it. */
function storedSidebarOpen(fallback = true): boolean {
  if (typeof document === 'undefined') return fallback;
  const match = document.cookie.match(new RegExp(`(?:^|; )${SIDEBAR_COOKIE_NAME}=(true|false)`));
  return match ? match[1] === 'true' : fallback;
}
const SIDEBAR_WIDTH = '18.25rem';
const SIDEBAR_WIDTH_MOBILE = '18rem';
const SIDEBAR_WIDTH_ICON = '3rem';

const SIDEBAR_WIDTH_KEY = 'clio.left-bar-width.v1';

/**
 * What the desktop bar layout keeps while the phone layout replaces it below 768px:
 * the window's or the canvas's fold to undo, and the person's dragged width.
 */
type SidebarLayoutMemory = {
  /** The layout last folded the bar for room (window or canvas). */
  collapsed: boolean;
  /** The layout, not the person, folded an open bar; it reopens once there is room. */
  reopenOnWiden: boolean;
  /** The width the person last dragged the open bar to, for this tab. */
  personWidth: number | null;
};

function storedSidebarWidth(): number | null {
  if (typeof window === 'undefined') return null;
  const value = Number(window.sessionStorage.getItem(SIDEBAR_WIDTH_KEY));
  return Number.isFinite(value) && value >= 216 && value <= 440 ? value : null;
}

type SidebarContextProps = {
  state: 'expanded' | 'collapsed';
  readLayoutMemory: () => Readonly<SidebarLayoutMemory>;
  updateLayoutMemory: (change: Partial<SidebarLayoutMemory>) => void;
  open: boolean;
  /** `remember: false` folds or opens for the layout without replacing the person's stored choice. */
  setOpen: (open: boolean, options?: { remember?: boolean }) => void;
  openMobile: boolean;
  setOpenMobile: (open: boolean) => void;
  isMobile: boolean;
  previewOnHover: boolean;
  toggleSidebar: () => void;
};

const SidebarContext = React.createContext<SidebarContextProps | null>(null);

function useSidebar() {
  const context = React.useContext(SidebarContext);
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider.');
  }

  return context;
}

function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const [openMobile, setOpenMobile] = React.useState(false);
  const layoutMemory = React.useRef<SidebarLayoutMemory>({
    collapsed: false,
    reopenOnWiden: false,
    personWidth: storedSidebarWidth(),
  });
  const readLayoutMemory = React.useCallback(() => layoutMemory.current, []);
  const updateLayoutMemory = React.useCallback((change: Partial<SidebarLayoutMemory>) => {
    Object.assign(layoutMemory.current, change);
    if (change.personWidth != null) {
      window.sessionStorage.setItem(SIDEBAR_WIDTH_KEY, String(change.personWidth));
    } else if (change.personWidth === null) {
      window.sessionStorage.removeItem(SIDEBAR_WIDTH_KEY);
    }
  }, []);

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen);
  const open = openProp ?? _open;
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean), options?: { remember?: boolean }) => {
      const openState = typeof value === 'function' ? value(open) : value;
      if (setOpenProp) {
        setOpenProp(openState);
      } else {
        _setOpen(openState);
      }

      if (options?.remember === false) return;
      // This sets the cookie to keep the sidebar state.
      document.cookie = `${SIDEBAR_COOKIE_NAME}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
    },
    [setOpenProp, open],
  );

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open);
  }, [isMobile, setOpen, setOpenMobile]);

  // The left-pocket key (Ctrl B, ⌘B) from the shared shortcut registry.
  useShortcut('left-pocket', toggleSidebar, { allowInTextField: true });

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? 'expanded' : 'collapsed';

  React.useEffect(() => {
    const onSchoolSidebar = (event: Event) => {
      const want = (event as CustomEvent<{ open: boolean }>).detail?.open;
      if (typeof want !== 'boolean') return;
      if (isMobile) setOpenMobile(want);
      else setOpen(want, { remember: false });
    };
    window.addEventListener('clio:school-sidebar', onSchoolSidebar);
    return () => window.removeEventListener('clio:school-sidebar', onSchoolSidebar);
  }, [isMobile, setOpen]);

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      readLayoutMemory,
      updateLayoutMemory,
      open,
      setOpen,
      isMobile,
      previewOnHover: false,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    }),
    [
      state,
      readLayoutMemory,
      updateLayoutMemory,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    ],
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        data-slot="sidebar-wrapper"
        style={
          {
            '--sidebar-width': SIDEBAR_WIDTH,
            '--sidebar-width-icon': SIDEBAR_WIDTH_ICON,
            ...style,
          } as React.CSSProperties
        }
        className={cn(
          'group/sidebar-wrapper flex h-full min-h-0 w-full has-data-[variant=inset]:bg-sidebar',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

// The pointer is still over the navigation when it is over the preview panel
// or over a popup (menu, dialog) that one of its controls has open.
function pointerStillOverSidebar(
  element: HTMLElement,
  { clientX, clientY }: { clientX: number; clientY: number },
  over: EventTarget | null,
) {
  const target = over instanceof Node ? over : null;
  if (target && element.contains(target)) return true;
  for (const trigger of element.querySelectorAll('[aria-expanded="true"][aria-controls]')) {
    const popup = document.getElementById(trigger.getAttribute('aria-controls')!);
    if (target && popup?.contains(target)) return true;
  }
  const panel = element.querySelector('[data-slot="sidebar-container"]') ?? element;
  const bounds = panel.getBoundingClientRect();
  return (
    clientX > bounds.left &&
    clientX < bounds.right &&
    clientY > bounds.top &&
    clientY < bounds.bottom
  );
}

function Sidebar({
  side = 'left',
  variant = 'sidebar',
  collapsible = 'offcanvas',
  contained = false,
  className,
  children,
  dir,
  ...props
}: React.ComponentProps<'div'> & {
  side?: 'left' | 'right';
  variant?: 'sidebar' | 'floating' | 'inset';
  collapsible?: 'offcanvas' | 'icon' | 'none';
  contained?: boolean;
}) {
  const context = useSidebar();
  const { isMobile, state, openMobile, setOpenMobile } = context;
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  // A modal menu or overlay opened from the preview disables pointer events
  // under a pointer that has not moved, so the sidebar reports a leave.
  // Collapsing then moves the menu's anchor and can drop the menu under the
  // pointer, which re-enters through the portal: the preview oscillates.
  // Such a leave waits until the pointer really moves away.
  const [leaveDeferred, setLeaveDeferred] = React.useState(false);
  const containedRef = React.useRef<HTMLDivElement>(null);
  const pointerFocus = React.useRef(false);
  React.useEffect(() => {
    const keyboardNavigation = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || event.key.startsWith('Arrow')) pointerFocus.current = false;
    };
    document.addEventListener('keydown', keyboardNavigation, true);
    return () => document.removeEventListener('keydown', keyboardNavigation, true);
  }, []);
  // Hover intent: a pointer passing over the strip, or aiming straight at one
  // of its icons, acts on the strip as it is instead of reflowing it first.
  const hoverTimer = React.useRef<number | undefined>(undefined);
  const cancelHover = React.useCallback(() => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = undefined;
  }, []);
  React.useEffect(() => cancelHover, [cancelHover]);
  React.useEffect(() => {
    cancelHover();
    setHovered(false);
    setFocused(false);
    setLeaveDeferred(false);
  }, [state, isMobile, cancelHover]);
  // A menu the preview opened is portaled, so React never reports leaving the
  // sidebar for it, nor a leave when it closes outside the panel. While a
  // hover preview is open, any move away from the panel and its popups ends it.
  React.useEffect(() => {
    const element = containedRef.current;
    if (!hovered || !element) return;
    const move = (event: PointerEvent) => {
      if (pointerStillOverSidebar(element, event, event.target)) return;
      setHovered(false);
      setLeaveDeferred(false);
    };
    document.addEventListener('pointermove', move, true);
    return () => document.removeEventListener('pointermove', move, true);
  }, [leaveDeferred, hovered]);
  const preview =
    contained && collapsible === 'icon' && state === 'collapsed' && (hovered || focused);
  const displayState = preview ? 'expanded' : state;

  if (collapsible === 'none') {
    return (
      <div
        data-slot="sidebar"
        className={cn(
          'flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    );
  }

  if (isMobile) {
    const inSchoolTour =
      typeof document !== 'undefined' && document.documentElement.hasAttribute('data-clio-tour');
    return (
      <Sheet modal={!inSchoolTour} open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          dir={dir}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className="max-w-none bg-sidebar p-0 text-sidebar-foreground data-[side=left]:w-[min(var(--sidebar-width),calc(100vw-1rem))] data-[side=right]:w-[min(var(--sidebar-width),calc(100vw-1rem))]"
          style={
            {
              '--sidebar-width': SIDEBAR_WIDTH_MOBILE,
            } as React.CSSProperties
          }
          side={side}
          onInteractOutside={(event) => {
            if (document.documentElement.hasAttribute('data-clio-tour')) {
              event.preventDefault();
            }
          }}
          onFocusOutside={(event) => {
            if (document.documentElement.hasAttribute('data-clio-tour')) {
              event.preventDefault();
            }
          }}
          onCloseAutoFocus={(event) => {
            // A dialog opened from the sheet closes it first; keep that dialog's focus.
            const active = document.activeElement;
            if (
              active &&
              active !== document.body &&
              active.closest('[role="dialog"],[role="alertdialog"]')
            )
              event.preventDefault();
          }}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>{t`Sidebar`}</SheetTitle>
            <SheetDescription>{t`Displays the mobile sidebar.`}</SheetDescription>
          </SheetHeader>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    );
  }

  if (contained) {
    return (
      <div
        ref={containedRef}
        className={cn(
          'group relative flex h-full min-w-0 w-full text-sidebar-foreground',
          preview && 'z-50',
        )}
        data-state={displayState}
        data-collapsible={displayState === 'collapsed' ? collapsible : ''}
        data-preview={preview || undefined}
        data-variant={variant}
        data-side={side}
        data-slot="sidebar"
        tabIndex={-1}
        onPointerEnter={() => setLeaveDeferred(false)}
        // Intent starts on real movement: a layout shift under a still pointer
        // reports an enter, and must not slide the preview over the page.
        onPointerMove={(event) => {
          if (state !== 'collapsed' || event.pointerType === 'touch') return;
          if (hovered || hoverTimer.current !== undefined) return;
          hoverTimer.current = window.setTimeout(() => {
            hoverTimer.current = undefined;
            setHovered(true);
          }, SIDEBAR_HOVER_INTENT_MS);
        }}
        onPointerLeave={(event) => {
          cancelHover();
          if (preview && pointerStillOverSidebar(event.currentTarget, event, event.relatedTarget))
            setLeaveDeferred(true);
          else setHovered(false);
        }}
        onPointerDownCapture={() => {
          cancelHover();
          pointerFocus.current = true;
          setFocused(false);
        }}
        onFocusCapture={(event) => {
          if (
            state === 'collapsed' &&
            event.target !== event.currentTarget &&
            !pointerFocus.current
          )
            setFocused(true);
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
        onKeyDown={(event) => {
          // Portaled menus/dialogs handle their own Escape. A tooltip on a
          // navigation control must not prevent dismissing the whole preview.
          if (
            event.key !== 'Escape' ||
            !preview ||
            !event.currentTarget.contains(event.target as Node)
          )
            return;
          event.preventDefault();
          setHovered(false);
          setFocused(false);
          event.currentTarget.focus();
        }}
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-container"
          data-side={side}
          className={cn(
            'relative flex size-full min-w-0 border-sidebar-border bg-sidebar',
            preview &&
              'absolute inset-y-0 w-(--sidebar-width) shadow-xl ring-1 ring-sidebar-border',
            preview && (side === 'left' ? 'left-0' : 'right-0'),
            side === 'left' ? 'border-r' : 'border-l',
            variant === 'floating' || variant === 'inset' ? 'p-2' : null,
            className,
          )}
          {...props}
        >
          <div
            data-sidebar="sidebar"
            data-slot="sidebar-inner"
            className="flex size-full min-w-0 flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=inset]:rounded-lg group-data-[variant=floating]:shadow-sm group-data-[variant=inset]:shadow-sm group-data-[variant=floating]:ring-1 group-data-[variant=inset]:ring-1 group-data-[variant=floating]:ring-sidebar-border group-data-[variant=inset]:ring-sidebar-border"
          >
            <SidebarContext.Provider
              value={{ ...context, state: displayState, previewOnHover: true }}
            >
              {children}
            </SidebarContext.Provider>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="group peer hidden text-sidebar-foreground md:block"
      data-state={state}
      data-collapsible={state === 'collapsed' ? collapsible : ''}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          'relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-linear',
          'group-data-[collapsible=offcanvas]:w-0',
          'group-data-[side=right]:rotate-180',
          variant === 'floating' || variant === 'inset'
            ? 'group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]'
            : 'group-data-[collapsible=icon]:w-(--sidebar-width-icon)',
        )}
      />
      <div
        data-slot="sidebar-container"
        data-side={side}
        className={cn(
          'fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex',
          // Adjust the padding for floating and inset variants.
          variant === 'floating' || variant === 'inset'
            ? 'p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]'
            : 'group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l',
          className,
        )}
        {...props}
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          className="flex size-full flex-col bg-sidebar group-data-[variant=floating]:rounded-lg group-data-[variant=floating]:shadow-sm group-data-[variant=floating]:ring-1 group-data-[variant=floating]:ring-sidebar-border"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function SidebarTrigger({ className, onClick, ...props }: React.ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar();

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(className)}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar();
      }}
      {...props}
      // After the spread: a tooltip trigger (asChild) would otherwise replace the slot.
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
    >
      <PanelLeftIcon />
      <span className="sr-only">{t`Toggle Sidebar`}</span>
    </Button>
  );
}

function SidebarRail({ className, ...props }: React.ComponentProps<'button'>) {
  const { toggleSidebar } = useSidebar();

  return (
    <button
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label={t`Toggle Sidebar`}
      tabIndex={-1}
      onClick={toggleSidebar}
      data-hint={t`Toggle Sidebar`}
      className={cn(
        'absolute inset-y-0 z-20 hidden w-4 transition-all ease-linear group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2',
        'in-data-[side=left]:cursor-w-resize in-data-[side=right]:cursor-e-resize',
        '[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize',
        'group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full hover:group-data-[collapsible=offcanvas]:bg-sidebar',
        '[[data-side=left][data-collapsible=offcanvas]_&]:-right-2',
        '[[data-side=right][data-collapsible=offcanvas]_&]:-left-2',
        className,
      )}
      {...props}
    />
  );
}

function SidebarInset({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<'main'> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'main';
  return (
    <Comp
      data-slot="sidebar-inset"
      className={cn(
        'relative flex w-full flex-1 flex-col bg-background md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2',
        className,
      )}
      {...props}
    />
  );
}

function SidebarInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  return (
    <Input
      data-slot="sidebar-input"
      data-sidebar="input"
      className={cn('h-8 w-full bg-background shadow-none', className)}
      {...props}
    />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn('flex shrink-0 flex-col gap-2 p-2', className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn('flex shrink-0 flex-col gap-2 p-2', className)}
      {...props}
    />
  );
}

function SidebarSeparator({ className, ...props }: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn('mx-2 w-auto bg-sidebar-border', className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(
        'clio-scrollbar [scrollbar-gutter:auto]! flex min-h-0 flex-1 flex-col gap-0 overflow-y-auto overflow-x-hidden group-data-[collapsible=icon]:overflow-hidden',
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn('relative flex w-full min-w-0 flex-col p-2', className)}
      {...props}
    />
  );
}

function SidebarGroupLabel({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<'div'> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'div';

  return (
    <Comp
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={cn(
        'flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70 ring-sidebar-ring outline-hidden transition-[margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:-mt-8 group-data-[collapsible=icon]:opacity-0 focus-visible:ring-2 [&>svg]:size-4 [&>svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroupAction({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="sidebar-group-action"
      data-sidebar="group-action"
      className={cn(
        'absolute top-3.5 right-3 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroupContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-group-content"
      data-sidebar="group-content"
      className={cn('w-full text-sm', className)}
      {...props}
    />
  );
}

function SidebarMenu({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn('flex w-full min-w-0 flex-col gap-0', className)}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<'li'>) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn('group/menu-item relative', className)}
      {...props}
    />
  );
}

// The icon rail snaps to its width, so a button lands on the rail's centre line
// at once (`transition-none`) instead of sliding its icon in from the expanded
// row's padding while its label still takes up the leftover width.
const sidebarMenuButtonVariants = cva(
  'peer/menu-button group/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm ring-sidebar-ring outline-hidden transition-[width,height,padding] group-has-data-[sidebar=menu-action]/menu-item:pr-8 group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:transition-none group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-2! hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-open:hover:bg-sidebar-accent data-open:hover:text-sidebar-accent-foreground data-active:bg-sidebar-accent data-active:font-medium data-active:text-sidebar-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate',
  {
    variants: {
      variant: {
        default: 'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        outline:
          'bg-background shadow-[0_0_0_1px_var(--sidebar-border)] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:shadow-[0_0_0_1px_var(--sidebar-accent)]',
      },
      size: {
        default: 'h-8 text-sm',
        sm: 'h-7 text-xs',
        lg: 'h-12 text-sm group-data-[collapsible=icon]:p-0!',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function SidebarMenuButton({
  asChild = false,
  isActive = false,
  variant = 'default',
  size = 'default',
  tooltip,
  className,
  ...props
}: React.ComponentProps<'button'> & {
  asChild?: boolean;
  isActive?: boolean;
  tooltip?: string | React.ComponentProps<typeof TooltipContent>;
} & VariantProps<typeof sidebarMenuButtonVariants>) {
  const Comp = asChild ? Slot.Root : 'button';
  const { isMobile, state, previewOnHover } = useSidebar();
  const [tooltipOpen, setTooltipOpen] = React.useState(false);
  const tooltipEnabled = !isMobile && !previewOnHover && state === 'collapsed';
  React.useEffect(() => {
    if (!tooltipEnabled) setTooltipOpen(false);
  }, [tooltipEnabled]);

  const button = (
    <Comp
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-size={size}
      data-active={isActive}
      className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
      {...props}
    />
  );

  if (!tooltip || isMobile) {
    return button;
  }

  if (typeof tooltip === 'string') {
    tooltip = {
      children: tooltip,
    };
  }

  return (
    <Tooltip
      open={tooltipEnabled && tooltipOpen}
      onOpenChange={(open) => setTooltipOpen(tooltipEnabled && open)}
    >
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent
        side="right"
        align="center"
        {...tooltip}
        className={cn('pointer-events-none', tooltip.className)}
      />
    </Tooltip>
  );
}

function SidebarMenuAction({
  className,
  asChild = false,
  showOnHover = false,
  ...props
}: React.ComponentProps<'button'> & {
  asChild?: boolean;
  showOnHover?: boolean;
}) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="sidebar-menu-action"
      data-sidebar="menu-action"
      className={cn(
        'absolute top-1.5 right-1 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1 after:absolute after:-inset-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 md:after:hidden [&>svg]:size-4 [&>svg]:shrink-0',
        showOnHover &&
          'group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 peer-data-active/menu-button:text-sidebar-accent-foreground aria-expanded:opacity-100 md:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuBadge({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-menu-badge"
      data-sidebar="menu-badge"
      className={cn(
        'pointer-events-none absolute right-1 flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-xs font-medium text-sidebar-foreground tabular-nums select-none group-data-[collapsible=icon]:hidden peer-hover/menu-button:text-sidebar-accent-foreground peer-data-[size=default]/menu-button:top-1.5 peer-data-[size=lg]/menu-button:top-2.5 peer-data-[size=sm]/menu-button:top-1 peer-data-active/menu-button:text-sidebar-accent-foreground',
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuSkeleton({
  className,
  showIcon = false,
  ...props
}: React.ComponentProps<'div'> & {
  showIcon?: boolean;
}) {
  // Random width between 50 to 90%.
  const [width] = React.useState(() => {
    return `${Math.floor(Math.random() * 40) + 50}%`;
  });

  return (
    <div
      data-slot="sidebar-menu-skeleton"
      data-sidebar="menu-skeleton"
      className={cn('flex h-8 items-center gap-2 rounded-md px-2', className)}
      {...props}
    >
      {showIcon && <Skeleton className="size-4 rounded-md" data-sidebar="menu-skeleton-icon" />}
      <Skeleton
        className="h-4 max-w-(--skeleton-width) flex-1"
        data-sidebar="menu-skeleton-text"
        style={
          {
            '--skeleton-width': width,
          } as React.CSSProperties
        }
      />
    </div>
  );
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      className={cn(
        'mx-3.5 flex min-w-0 translate-x-px flex-col gap-1 border-l border-sidebar-border px-2.5 py-0.5 group-data-[collapsible=icon]:hidden',
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<'li'>) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      data-sidebar="menu-sub-item"
      className={cn('group/menu-sub-item relative', className)}
      {...props}
    />
  );
}

function SidebarMenuSubButton({
  asChild = false,
  size = 'md',
  isActive = false,
  className,
  ...props
}: React.ComponentProps<'a'> & {
  asChild?: boolean;
  size?: 'sm' | 'md';
  isActive?: boolean;
}) {
  const Comp = asChild ? Slot.Root : 'a';

  return (
    <Comp
      data-slot="sidebar-menu-sub-button"
      data-sidebar="menu-sub-button"
      data-size={size}
      data-active={isActive}
      className={cn(
        'flex h-7 min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-md px-2 text-sidebar-foreground ring-sidebar-ring outline-hidden group-data-[collapsible=icon]:hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 active:bg-sidebar-accent active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[size=md]:text-sm data-[size=sm]:text-xs data-active:bg-sidebar-accent data-active:text-sidebar-accent-foreground [&>span:last-child]:truncate [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-accent-foreground',
        className,
      )}
      {...props}
    />
  );
}

export {
  storedSidebarOpen,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
};
