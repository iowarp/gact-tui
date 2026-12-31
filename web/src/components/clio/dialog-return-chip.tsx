import { Undo2Icon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@clio/view-kit/react/button';
import { useOverlayContainer } from '@clio/view-kit/react/overlay-container';
import { cn } from '@clio/view-kit/react/cn';
import { returnDialogs, useUnhostedDialogReturn } from './dialog-aside-store';
import { t } from '@lingui/core/macro';

/**
 * The way back to a dialog that stepped aside for a page it opened. It takes
 * focus when the dialog's leaving left focus nowhere, and again when a modal
 * that covered it (the phone's workbench sheet) closes and leaves focus
 * nowhere. A long title wraps rather than being cut.
 */
export function DialogReturnChip({ title, className }: { title: string; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The leaving dialog drops or restores focus after its exit animation,
    // often onto the body; keep catching that until the person acts themselves.
    let frame = 0;
    let until = 0;
    const claim = () => {
      const active = document.activeElement;
      if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
      if (performance.now() < until) frame = requestAnimationFrame(claim);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', stop, true);
      document.removeEventListener('keydown', stop, true);
    };
    const arm = () => {
      stop();
      until = performance.now() + 1500;
      document.addEventListener('pointerdown', stop, true);
      document.addEventListener('keydown', stop, true);
      frame = requestAnimationFrame(claim);
    };
    // A view that held focus over the chip (the phone's workbench sheet) can
    // close by leaving the document, which drops focus on the body; catch it.
    let lastFocused: Element | null = document.activeElement;
    const onFocusIn = (event: FocusEvent) => {
      lastFocused = event.target instanceof Element ? event.target : null;
    };
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      if (!lastFocused || lastFocused.isConnected) return;
      lastFocused = null;
      arm();
    });
    document.addEventListener('focusin', onFocusIn, true);
    observer.observe(document.body, { childList: true, subtree: true });
    arm();
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      observer.disconnect();
      stop();
    };
  }, []);
  const label = t`Back to ${title}`;
  return (
    <Button
      className={cn(
        'h-auto min-h-7 max-w-full gap-[7px] py-1 text-left whitespace-normal',
        className,
      )}
      data-slot="dialog-return"
      onClick={returnDialogs}
      ref={ref}
      type="button"
      variant="raised"
    >
      <Undo2Icon aria-hidden="true" />
      <span className="line-clamp-2 min-w-0 break-words">{label}</span>
    </Button>
  );
}

/** The way back where no view places it in its own layout: the foot of the window. */
export function UnhostedDialogReturnChip() {
  const container = useOverlayContainer();
  const title = useUnhostedDialogReturn();
  if (!title) return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[110] flex justify-center">
      <DialogReturnChip
        className="pointer-events-auto max-w-[min(40rem,100%)] shadow-lg"
        title={title}
      />
    </div>,
    container ?? document.body,
  );
}
