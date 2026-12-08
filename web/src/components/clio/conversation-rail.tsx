import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2Icon } from 'lucide-react';
import { useEvidenceDisclosure } from '@/hooks/use-evidence-disclosures';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { ShortcutKeys } from '@/components/clio/primitives/key-chip';
import { ConnectedSourcePicker } from './connected-source-picker';
import { useConversationRailDock } from './conversation-rail-dock';
import { SessionRailContent } from './session-rail-content';
import type { ClioObservabilityDockProps } from './observability-dock-shell';
import { t } from '@lingui/core/macro';

export interface ConversationRailControl {
  open: boolean;
  setOpen: (open: boolean) => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
  panelId: string;
  /** The rail's content, for focusing a section after opening it from the keyboard. */
  panelRef: RefObject<HTMLDivElement | null>;
}

/**
 * The "This conversation" rail. Two modes based on available conversation width:
 * - When there is room (right pocket closed and conversation keeps its minimum
 *   width), it renders as a permanent right column beside the transcript, hidden
 *   only by its button, its key, Escape inside it, or when opening a pocket or
 *   narrowing the window drops below the dock threshold.
 * - Otherwise it overlays the transcript as a popover, and any click outside hides it.
 */
export function ConversationRail({
  evidence,
  children,
}: {
  evidence: ClioObservabilityDockProps;
  children: (control: ConversationRailControl) => ReactNode;
}) {
  const [pinned, setPinned] = useEvidenceDisclosure('conversation-rail', false);
  const dock = useConversationRailDock();
  const canDock = dock.dockable && dock.host !== null;
  // Overlay mode is transient: clicking outside hides it, and dropping out of
  // docked mode folds the column away until the person opens the overlay or room returns.
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [promoteToDock, setPromoteToDock] = useState(false);
  if (canDock && overlayOpen) {
    setOverlayOpen(false);
    if (!pinned) setPromoteToDock(true);
  }
  if ((!canDock || pinned) && promoteToDock) setPromoteToDock(false);
  useEffect(() => {
    if (promoteToDock) setPinned(true);
  }, [promoteToDock, setPinned]);
  const docked = canDock && (pinned || promoteToDock);
  const floating = !canDock && overlayOpen;
  const open = docked || floating;
  const [selectedSource, setSelectedSource] = useState<{ workspaceId: string; id: string }>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // The rail hangs from the bar holding its button, not from the button, so the
  // gap under the bar is the same whatever the button's height.
  const anchorRef = useRef({
    getBoundingClientRect: (): DOMRect => {
      const button = buttonRef.current;
      const rect = button?.getBoundingClientRect();
      const bar = button?.closest('header')?.getBoundingClientRect();
      if (!rect || !bar) return rect ?? ({} as DOMRect);
      return {
        x: rect.x,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        y: bar.top,
        top: bar.top,
        bottom: bar.bottom,
        height: bar.height,
        toJSON: () => undefined,
      };
    },
    // Lets the positioner follow the button when the canvas opens and the bar reflows.
    get contextElement() {
      return buttonRef.current ?? undefined;
    },
  });
  // The rail is anchored, not triggered, so Radix has no trigger to refocus on close.
  const returnFocus = useRef(false);
  const outsideDismiss = useRef(false);
  const setOpen = (next: boolean) => {
    if (!next) {
      const returnToButton =
        !outsideDismiss.current && !!panelRef.current?.contains(document.activeElement);
      outsideDismiss.current = false;
      returnFocus.current = returnToButton;
      setOverlayOpen(false);
      setPromoteToDock(false);
      if (docked) {
        setPinned(false);
        // A docked rail unmounts without Radix's close hook, so focus returns here.
        if (returnToButton) {
          returnFocus.current = false;
          requestAnimationFrame(() => buttonRef.current?.focus());
        }
      }
      return;
    }
    outsideDismiss.current = false;
    if (canDock) setPinned(true);
    else setOverlayOpen(true);
  };
  const panelId = useId();
  const content = (
    <SessionRailContent
      evidence={evidence}
      onOpenSource={(source) =>
        setSelectedSource({ workspaceId: evidence.workspaceId!, id: source.id })
      }
      header={(customize) => (
        <div className="flex h-9 shrink-0 items-center gap-1 pl-3 pr-1.5">
          <h2 className="mr-auto truncate text-meta font-normal text-muted-foreground">
            {t`This conversation`}
          </h2>
          <ShortcutKeys id="conversation-runs" variant="caps" />
          {customize}
          {evidence.onOpenCanvas ? (
            <IconButton
              size="sm"
              label={t`Open full view`}
              icon={<Maximize2Icon aria-hidden="true" />}
              onClick={() => {
                // The full view opens the pocket, which folds a docked rail away until
                // the pocket closes; an overlay steps aside for it.
                setOverlayOpen(false);
                evidence.onOpenCanvas?.();
              }}
            />
          ) : null}
        </div>
      )}
    />
  );
  const closeOnEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // Menus inside the rail portal out; their Escape closes only themselves.
    if (!panelRef.current?.contains(event.target as Node)) return;
    event.preventDefault();
    setOpen(false);
  };
  return (
    <>
      <Popover open={floating} onOpenChange={setOpen} modal={false}>
        {children({ open, setOpen, buttonRef, panelId, panelRef })}
        <PopoverAnchor virtualRef={anchorRef} />
        <PopoverContent
          ref={panelRef}
          id={panelId}
          role="region"
          aria-label={t`This conversation`}
          side="bottom"
          align="end"
          sideOffset={10}
          collisionPadding={8}
          data-slot="conversation-rail"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            // Only return focus to the button when it left from inside the rail.
            event.preventDefault();
            if (returnFocus.current) buttonRef.current?.focus();
            returnFocus.current = false;
          }}
          onInteractOutside={(event) => {
            // Let the toggle button close the overlay itself instead of closing on
            // pointerdown and immediately reopening on click.
            const target = event.detail.originalEvent.target;
            if (target instanceof Node && buttonRef.current?.contains(target)) {
              event.preventDefault();
              return;
            }
            outsideDismiss.current = true;
          }}
          collisionBoundary={
            floating ? document.querySelector('[data-slot="conversation-surface"]') : undefined
          }
          // A maximized canvas, or the canvas sheet on a narrow window, covers the
          // conversation, so the rail hides with it.
          className="clio-scrollbar [body[data-canvas-maximized]_&]:hidden [body[data-canvas-sheet]_&]:hidden max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] gap-0 overflow-y-auto overscroll-contain p-0"
        >
          {floating ? content : null}
        </PopoverContent>
      </Popover>
      {docked
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              role="region"
              aria-label={t`This conversation`}
              data-slot="conversation-rail"
              data-docked=""
              onKeyDown={closeOnEscape}
              className="clio-scrollbar flex h-full w-[max(17.5rem,22vw)] flex-col overflow-y-auto overscroll-contain border-l border-border bg-background"
            >
              {content}
            </div>,
            dock.host!,
          )
        : null}
      {evidence.workspaceId ? (
        <ConnectedSourcePicker
          workspaceId={evidence.workspaceId}
          manageOnly
          initialSourceId={selectedSource?.id}
          open={selectedSource?.workspaceId === evidence.workspaceId}
          onOpenChange={(next) => {
            if (!next) setSelectedSource(undefined);
          }}
        />
      ) : null}
    </>
  );
}
