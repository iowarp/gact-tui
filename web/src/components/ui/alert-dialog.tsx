import * as React from 'react';
import { useOverlayContainer } from '@clio/view-kit/react/overlay-container';
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui';

import { cn } from '@clio/view-kit/react/cn';
import { useModalFocusReturn } from '@clio/view-kit/react/modal-focus';
import { DismissToastsOnOpen } from '@clio/view-kit/react/dismiss-toasts';
import { Button } from '@clio/view-kit/react/button';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';

function AlertDialog({ ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />;
}

function AlertDialogTrigger({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
}

function AlertDialogPortal({ ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Portal>) {
  return <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />;
}

function AlertDialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
  return (
    <AlertDialogPrimitive.Overlay
      data-slot="alert-dialog-overlay"
      className={cn(
        'fixed inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0 z-50 bg-scrim duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
        className,
      )}
      {...props}
    />
  );
}

/** Set while the content carries its own dismiss ×, so the title keeps clear of it. */
const AlertDialogDismissContext = React.createContext(false);

function AlertDialogContent({
  className,
  overlayClassName,
  layer,
  onBackdropClick,
  dismiss,
  size = 'default',
  children,
  ref,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content> & {
  size?: 'default' | 'sm';
  overlayClassName?: string;
  layer?: 'task-confirmation';
  onBackdropClick?: React.MouseEventHandler<HTMLDivElement>;
  /**
   * A × in the corner that cancels the dialog. The title then reserves the ×'s
   * width at every length and in every language instead of running under it.
   */
  dismiss?: { label: string; disabled?: boolean };
}) {
  const focusReturn = useModalFocusReturn({ ref, onCloseAutoFocus });
  return (
    <AlertDialogPortal container={useOverlayContainer()}>
      <AlertDialogOverlay
        className={overlayClassName}
        data-overlay-layer={layer}
        onClick={onBackdropClick}
      />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        data-size={size}
        data-overlay-layer={layer}
        className={cn(
          'group/alert-dialog-content fixed top-[calc(var(--app-banner-offset,0px)+1rem)] left-1/2 z-50 grid max-h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)] w-[calc(100%-2rem)] min-w-0 -translate-x-1/2 gap-4 overflow-y-auto rounded-xl bg-popover p-4 text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none data-[size=default]:max-w-xs data-[size=sm]:max-w-xs data-[size=default]:sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
          className,
        )}
        {...props}
        {...focusReturn}
      >
        <DismissToastsOnOpen />
        {dismiss ? (
          <AlertDialogCancel
            aria-label={dismiss.label}
            className="absolute end-2 top-2 text-muted-foreground"
            data-slot="alert-dialog-dismiss"
            disabled={dismiss.disabled}
            size="icon-sm"
            variant="ghost"
          >
            <CloseIcon aria-hidden="true" className="size-4" />
          </AlertDialogCancel>
        ) : null}
        <AlertDialogDismissContext.Provider value={Boolean(dismiss)}>
          {children}
        </AlertDialogDismissContext.Provider>
      </AlertDialogPrimitive.Content>
    </AlertDialogPortal>
  );
}

function AlertDialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        'grid min-w-0 grid-rows-[auto_1fr] place-items-center gap-1.5 text-center has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-4 sm:group-data-[size=default]/alert-dialog-content:place-items-start sm:group-data-[size=default]/alert-dialog-content:text-left sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]',
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        '-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2 sm:flex-row sm:justify-end',
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogMedia({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "mb-2 inline-flex size-10 items-center justify-center rounded-md bg-muted sm:group-data-[size=default]/alert-dialog-content:row-span-2 *:[svg:not([class*='size-'])]:size-6",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  const dismissible = React.useContext(AlertDialogDismissContext);
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        'min-w-0 font-heading text-base font-medium [overflow-wrap:anywhere] sm:group-data-[size=default]/alert-dialog-content:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2',
        // A centred title keeps equal room on both sides; a start-aligned one only at the ×.
        dismissible && 'px-8 sm:group-data-[size=default]/alert-dialog-content:ps-0',
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn(
        'min-w-0 text-sm text-balance text-muted-foreground [overflow-wrap:anywhere] md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogAction({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Action> &
  Pick<React.ComponentProps<typeof Button>, 'variant' | 'size'>) {
  return (
    <Button variant={variant} size={size} asChild>
      <AlertDialogPrimitive.Action
        data-slot="alert-dialog-action"
        className={cn(className)}
        {...props}
      />
    </Button>
  );
}

function AlertDialogCancel({
  className,
  variant = 'outline',
  size = 'default',
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Cancel> &
  Pick<React.ComponentProps<typeof Button>, 'variant' | 'size'>) {
  return (
    <Button variant={variant} size={size} asChild>
      <AlertDialogPrimitive.Cancel
        data-slot="alert-dialog-cancel"
        className={cn(className)}
        {...props}
      />
    </Button>
  );
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
};
