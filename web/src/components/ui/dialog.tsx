import * as React from 'react';
import { useOverlayContainer } from '@clio/view-kit/react/overlay-container';
import { Dialog as DialogPrimitive } from 'radix-ui';

import { cn } from '@clio/view-kit/react/cn';
import { DismissToastsOnOpen } from '@/components/ui/sonner';
import { Button } from '@clio/view-kit/react/button';
import { XIcon } from 'lucide-react';
import { useModalFocusReturn } from './modal-focus';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { pressKeepsDialog } from '@/lib/school/live-host';
import { t } from '@lingui/core/macro';

function Dialog({ modal, ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const inPractice = usePracticeLayer();
  return <DialogPrimitive.Root data-slot="dialog" modal={modal ?? !inPractice} {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  const inPractice = usePracticeLayer();
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        inPractice
          ? 'absolute inset-0'
          : 'fixed inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0',
        'isolate z-50 bg-scrim duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
        className,
      )}
      {...props}
    />
  );
}

/** Closing or answering a toast that appeared over a dialog acts on that toast, not the dialog. */
function pressKeepsDialogOpen(target: EventTarget | null): boolean {
  return (
    pressKeepsDialog(target) ||
    (target instanceof Element && Boolean(target.closest('[data-sonner-toaster]')))
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ref,
  onCloseAutoFocus,
  onFocusOutside,
  onInteractOutside,
  onPointerDownOutside,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
}) {
  const inPractice = usePracticeLayer();
  const focusReturn = useModalFocusReturn({ ref, onCloseAutoFocus });
  return (
    <DialogPortal container={useOverlayContainer()}>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          // Anchor content changes at the top; expanding fields must not move their trigger.
          inPractice
            ? 'absolute top-4 left-1/2 max-h-[calc(100%-2rem)]'
            : 'fixed top-[calc(var(--app-banner-offset,0px)+1rem)] left-1/2 max-h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)]',
          'z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 gap-4 overflow-y-auto rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
          showCloseButton && '[&>[data-slot=dialog-header]>[data-slot=dialog-title]]:pr-8',
          className,
        )}
        onFocusOutside={(event) => {
          if (inPractice) {
            event.preventDefault();
            return;
          }
          onFocusOutside?.(event);
        }}
        onInteractOutside={(event) => {
          if (pressKeepsDialogOpen(event.target)) {
            event.preventDefault();
            return;
          }
          onInteractOutside?.(event);
        }}
        onPointerDownOutside={(event) => {
          if (pressKeepsDialogOpen(event.target)) {
            event.preventDefault();
            return;
          }
          onPointerDownOutside?.(event);
        }}
        {...props}
        {...focusReturn}
      >
        <DismissToastsOnOpen />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button variant="ghost" className="absolute top-2 right-2" size="icon-sm">
              <XIcon />
              <span className="sr-only">{t`Close`}</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex min-w-0 flex-col gap-2', className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        '-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end',
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">{t`Close`}</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        'min-w-0 font-heading text-base leading-none font-medium [overflow-wrap:anywhere]',
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        'min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere] *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
