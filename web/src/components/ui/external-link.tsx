import * as React from 'react';
import { openLink } from '@/lib/open-link';
import { cn } from '@/lib/utils';

export interface ExternalLinkProps
  extends Omit<React.ComponentPropsWithoutRef<'a'>, 'target' | 'rel'> {
  href: string;
  /**
   * Reports a failed open outside CLIO (the in-app Browser shows its own).
   * Defaults to a toast; pass this to surface the error inline (e.g. next to
   * the control that triggered it) instead.
   *
   * Named `onOpenError`, not `onError`: anchors already carry a native
   * `onError` handler in React's DOM typings, and that isn't what fires here.
   */
  onOpenError?: (error: unknown) => void;
}

/**
 * The one link component for a page outside CLIO: it opens through `openLink`,
 * in the conversation's in-app Browser on a plain click and in a new Browser
 * tab (or the person's browser where the view has no tabs) on Shift, Ctrl or
 * Cmd and the middle button. With no conversation on screen the person's
 * browser opens it, with a note. The real `href` stays, so copying the link
 * and the context menu still work.
 *
 * It always calls `preventDefault`: the desktop shell's opener plugin injects
 * a click listener that intercepts `target="_blank"` (and ctrl/shift-click)
 * anchors and re-dispatches them through its own scoped `open_url` command,
 * and it leaves a handled event alone.
 */
export const ExternalLink = React.forwardRef<HTMLAnchorElement, ExternalLinkProps>(
  function ExternalLink(
    { children, className, href, onAuxClick, onClick, onOpenError, ...props },
    ref,
  ) {
    const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      openLink(href, {
        newTab: event.shiftKey || event.ctrlKey || event.metaKey,
        onOpenError,
      });
    };
    // The middle button asks for a new tab, as in a browser.
    const handleAuxClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
      onAuxClick?.(event);
      if (event.defaultPrevented || event.button !== 1) return;
      event.preventDefault();
      openLink(href, { newTab: true, onOpenError });
    };

    return (
      <a
        {...props}
        className={cn(className)}
        href={href}
        onAuxClick={handleAuxClick}
        onClick={handleClick}
        ref={ref}
        rel="noreferrer"
        target="_blank"
      >
        {children}
      </a>
    );
  },
);
