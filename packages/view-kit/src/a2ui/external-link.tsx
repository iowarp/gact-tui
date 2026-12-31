import * as React from 'react';
import { a2uiHost } from './host.js';
import { cn } from '../react/cn.js';

export interface ExternalLinkProps
  extends Omit<React.ComponentPropsWithoutRef<'a'>, 'target' | 'rel'> {
  href: string;
  /**
   * Sign-in links show hover text mentioning saved passwords when explaining
   * Shift-click to open in the person's own browser.
   */
  signIn?: boolean;
  /**
   * Suppress the native `title` attribute when a parent already provides a
   * shared Tooltip (for example, source cards).
   */
  suppressTitle?: boolean;
  /**
   * Reports a failed open outside CLIO (the in-app Browser shows its own).
   * Defaults to a toast; pass this to surface the error inline (e.g. next to
   * the control that triggered it) instead.
   *
   * Named `onOpenError`, not `onError`: anchors already carry a native
   * `onError` handler in React's DOM typings, and that isn't what fires here.
   */
  onOpenError?: (error: unknown) => void;
  /** Hover hint; defaults to how the link opens. A `title` (from rendered markdown) is used the same way. */
  'data-hint'?: string;
}

/**
 * The one link component for a page outside CLIO: it opens through the host's `openLink`,
 * in the conversation's in-app Browser on a plain click, in the person's own
 * browser on Shift-click, and in a new Browser tab (or the person's browser
 * where the view has no tabs) on Ctrl/Cmd-click and the middle button. With no
 * conversation on screen the person's browser opens it, with a note. The real
 * `href` stays, so copying the link and the context menu still work.
 *
 * It always calls `preventDefault`: the desktop shell's opener plugin injects
 * a click listener that intercepts `target="_blank"` (and ctrl/shift-click)
 * anchors and re-dispatches them through its own scoped `open_url` command,
 * and it leaves a handled event alone.
 */
export const ExternalLink = React.forwardRef<HTMLAnchorElement, ExternalLinkProps>(
  function ExternalLink(
    {
      children,
      className,
      href,
      onAuxClick,
      onClick,
      onOpenError,
      signIn,
      suppressTitle,
      title,
      'data-hint': hint,
      ...props
    },
    ref,
  ) {
    const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (event.shiftKey) {
        a2uiHost().openLink(href, { external: true, onOpenError });
        return;
      }
      a2uiHost().openLink(href, {
        newTab: event.ctrlKey || event.metaKey,
        onOpenError,
      });
    };
    // The middle button asks for a new tab, as in a browser.
    const handleAuxClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
      onAuxClick?.(event);
      if (event.defaultPrevented || event.button !== 1) return;
      event.preventDefault();
      a2uiHost().openLink(href, { newTab: true, onOpenError });
    };
    const hoverHint = suppressTitle
      ? undefined
      : (hint ?? title ?? (signIn ? a2uiHost().linkHint('sign-in') : a2uiHost().linkHint('link')));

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
        data-hint={hoverHint}
      >
        {children}
      </a>
    );
  },
);
