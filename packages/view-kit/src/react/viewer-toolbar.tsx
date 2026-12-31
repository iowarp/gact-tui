import { useContext, useRef, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Button } from './button.js';
import { TooltipProvider } from './tooltip.js';
import { cn } from './cn.js';
import { useFrameTool } from './frame-modes.js';
import { IconButton, type IconButtonProps } from './icon-button.js';
import { ViewerToolbarHost } from './viewer-toolbar-context.js';

/**
 * A compact viewer action: the shared IconButton (required name, hover name
 * with its key, inside focus ring) at the toolbar's 14px icon size. In a frame
 * bar's Format it is one of the renderer's icons, which move into the bar's …
 * menu first as the bar narrows (see `useFrameTool`).
 */
export function ToolbarAction({
  label,
  className,
  children,
  size,
  primary = false,
  ofView = false,
  ...props
}: Omit<IconButtonProps, 'icon' | 'size'> & {
  children: ReactNode;
  /** Toolbar actions are 28px; only `icon-xs` asks for the 22px dense size. */
  size?: ComponentProps<typeof Button>['size'];
  /** Primary viewer controls (like PDF zoom) stay out of the early `tools` fold. */
  primary?: boolean;
  /** A plugin page's own button: it folds before Copy and Download do. */
  ofView?: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const pressed = props['aria-pressed'];
  // A menu or popover trigger (`asChild` gives it a ref) stays in the bar: a
  // row clicking its hidden button could not anchor what it opens. A primary
  // control stays through the early `tools` fold and joins the … menu once the
  // bar folds its zoom.
  const trigger = 'ref' in props && Boolean(props.ref);
  const stayInBar = trigger || primary;
  useFrameTool(
    button,
    trigger
      ? null
      : {
          label,
          icon: children,
          disabled: Boolean(props.disabled) || Boolean(props.disabledReason),
          reason: props.disabledReason,
          checked: pressed === undefined ? undefined : pressed === true || pressed === 'true',
          fold: primary ? 'zoom' : ofView ? 'view' : 'tools',
        },
  );
  return (
    <TooltipProvider>
      <IconButton
        ref={button}
        data-frame-tool={stayInBar ? undefined : ofView ? 'view' : ''}
        label={label}
        icon={children}
        size={size === 'icon-xs' ? 'sm' : 'default'}
        className={cn('shrink-0 [&_svg]:size-3.5', className)}
        {...props}
      />
    </TooltipProvider>
  );
}

/** Renderers contribute controls to the shared file toolbar instead of adding headers. */
export function ViewerToolbarContent({
  children,
  inline = false,
}: {
  children: ReactNode;
  inline?: boolean;
}) {
  const host = useContext(ViewerToolbarHost);
  return host && !inline ? createPortal(children, host) : children;
}
