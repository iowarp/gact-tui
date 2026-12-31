import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useState, type ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { cn } from '@clio/view-kit/react/cn';

interface InfoTipProps {
  /** Names what the tip explains, for the icon's accessible name ("About API keys"). */
  label: string;
  children: ReactNode;
  className?: string;
  /**
   * `false` renders a hover-only icon instead of a button -- for a label that
   * sits inside a listbox (a picker section heading), where a focusable
   * control is not allowed. The owning element must carry the same text as
   * its accessible description.
   */
  focusable?: boolean;
}

/**
 * The on-hover info icon that carries explanatory text (owner's v15 rule: a
 * surface shows labels and state; any explanation lives here, for the people
 * who want it). Focusable, so the tip also opens from the keyboard.
 */
export function InfoTip({ label, children, className, focusable = true }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const iconClass = cn(
    'inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
    className,
  );
  return (
    <TooltipProvider>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          {focusable ? (
            <button
              aria-label={label}
              className={iconClass}
              data-slot="info-tip"
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setOpen(true);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
              }}
            >
              <InfoIcon aria-hidden="true" className="size-3.5" />
            </button>
          ) : (
            <span aria-hidden="true" className={iconClass} data-slot="info-tip">
              <InfoIcon className="size-3.5" />
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent className="block max-w-xs break-words leading-[1.4]" side="top">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
