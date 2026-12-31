import { useRef } from 'react';
import { PopoverAnchor } from '@clio/view-kit/react/popover';
import { cn } from '@clio/view-kit/react/cn';
import { MachinesPopover } from './machines/machines-menu';
import { useMachinesMenuState } from './machines/use-machines-menu-state';

/**
 * The machines menu on a page without the left bar (Infrastructure, the
 * Settings window): Alt Space, or a request such as the native Switch agent,
 * opens it from an unseen anchor at the frame's top-left. Place the anchor
 * with `className` inside a positioned frame.
 */
export function FrameClioMenu({
  className,
  covered,
}: {
  className?: string;
  /** Another frame's menu takes the key while this one is covered. */
  covered?: () => boolean;
}) {
  const menu = useMachinesMenuState(covered);
  const returnFocus = useRef<HTMLElement | null>(null);
  const onOpenChange = (open: boolean) => {
    if (open && !menu.open) {
      returnFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    menu.onOpenChange(open);
  };
  return (
    <MachinesPopover
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const target = returnFocus.current;
        returnFocus.current = null;
        if (target?.isConnected) target.focus({ preventScroll: true });
      }}
      onOpenChange={onOpenChange}
      open={menu.open}
      request={menu.request}
      requestKey={menu.requestKey}
    >
      <PopoverAnchor asChild>
        <span
          aria-hidden="true"
          className={cn('pointer-events-none absolute size-0', className)}
          tabIndex={-1}
        />
      </PopoverAnchor>
    </MachinesPopover>
  );
}
