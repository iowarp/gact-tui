import { Undo2Icon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { useOverlayContainer } from '@/components/ui/overlay-container';
import { cn } from '@/lib/utils';
import { returnDialogs, useUnhostedDialogReturn } from './dialog-aside-store';
import { t } from '@lingui/core/macro';

/**
 * The way back to a dialog that stepped aside for a page it opened. It takes
 * focus when the dialog's leaving left focus nowhere, and a long title wraps
 * rather than being cut.
 */
export function DialogReturnChip({ title, className }: { title: string; className?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The leaving dialog drops or restores focus after its exit animation,
    // often onto the body; keep catching that until the person acts themselves.
    let frame = 0;
    const until = performance.now() + 1500;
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
    document.addEventListener('pointerdown', stop, true);
    document.addEventListener('keydown', stop, true);
    frame = requestAnimationFrame(claim);
    return stop;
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
      title={label}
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
      <DialogReturnChip className="pointer-events-auto shadow-lg" title={title} />
    </div>,
    container ?? document.body,
  );
}
