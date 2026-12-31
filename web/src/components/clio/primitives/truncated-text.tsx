import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@clio/view-kit/react/cn';

export interface TruncatedTextProps extends HTMLAttributes<HTMLSpanElement> {
  children: ReactNode;
  /** Lines shown before the cut: 1 is an ellipsis, more is a line clamp. */
  lines?: number;
  /** The whole text, when the shown content is not it (a composed label). */
  fullText?: string;
  /** Whether the text shows whole instead of cut (an expanded notice). */
  expanded?: boolean;
}

/**
 * Text cut to `lines` with an ellipsis, readable whole through the app-wide
 * hover hint (`@clio/view-kit/react/hover-hints`); `expanded` lets a surface with its own Show more control
 * show it all.
 */
export const TruncatedText = forwardRef<HTMLSpanElement, TruncatedTextProps>(function TruncatedText(
  { children, className, expanded = false, fullText, lines = 1, style, ...rest },
  ref,
) {
  return (
    <span
      className={cn(
        'min-w-0',
        expanded
          ? 'break-words whitespace-normal'
          : lines === 1
            ? 'truncate'
            : 'overflow-hidden break-words whitespace-normal',
        className,
      )}
      data-full-text={fullText}
      data-slot="truncated-text"
      ref={ref}
      style={
        !expanded && lines > 1
          ? {
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: lines,
              ...style,
            }
          : style
      }
      {...rest}
    >
      {children}
    </span>
  );
});
