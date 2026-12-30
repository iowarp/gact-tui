import type { ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

/**
 * A window with something long to read about a plugin: wide and tall, the whole screen on a
 * phone. Its title and what is decided in it stay in view while the rest scrolls.
 */
export function PluginWindow({
  title,
  description,
  footer,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  description: string;
  /** The answers to the question it was opened from. */
  footer?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden p-0 max-sm:top-[var(--app-banner-offset,0px)] max-sm:h-[calc(100dvh-var(--app-banner-offset,0px))] max-sm:max-h-none max-sm:w-screen max-sm:max-w-none max-sm:rounded-none sm:max-w-4xl">
        <DialogHeader className="min-w-0 shrink-0 border-b p-4">
          <DialogTitle className="leading-tight">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div
          className="clio-scrollbar grid min-h-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain p-4 text-menu"
          data-slot="plugin-window-body"
          // What is read here scrolls with the keyboard too.
          tabIndex={0}
        >
          {children}
        </div>
        {footer ? (
          <div className="@container/ask shrink-0 border-t px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
