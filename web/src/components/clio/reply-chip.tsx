import type { HTMLAttributes, MouseEvent, ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { cn } from '@clio/view-kit/react/cn';
import { t } from '@lingui/core/macro';

export interface ReplyChipProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  label: string;
  openAriaLabel?: string;
  tooltipDetail?: ReactNode;
  leading: ReactNode;
  hasThumbnail?: boolean;
  trailing?: ReactNode;
  onOpen?: (event: MouseEvent<HTMLButtonElement>) => void;
  dataSlot?: string;
}

/**
 * Shared 30 px clickable chip for assistant reply deliverables (files, browser tabs).
 */
export function ReplyChip({
  label,
  openAriaLabel,
  tooltipDetail,
  leading,
  hasThumbnail = false,
  trailing,
  onOpen,
  dataSlot = 'reply-chip',
  className,
  ...rest
}: ReplyChipProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          {...rest}
          className={cn(
            'group/chip relative inline-flex h-[30px] max-w-[240px] min-w-0 items-center gap-1.5 rounded-[7px] border border-border bg-card text-xs text-foreground transition-[background-color,border-color]',
            hasThumbnail ? 'pl-1 pr-1.5' : 'pl-2 pr-1.5',
            onOpen && 'hover:border-primary/50 hover:bg-hover',
            className,
          )}
          data-slot={dataSlot}
        >
          {leading}
          {onOpen ? (
            <button
              aria-label={openAriaLabel ?? t`Open ${label}`}
              className="min-w-0 flex-1 truncate text-left font-medium leading-[1.35] text-foreground outline-none after:absolute after:inset-0 after:z-10 after:cursor-pointer after:rounded-[7px] after:content-[''] group-hover/chip:text-primary focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              onClick={onOpen}
              type="button"
            >
              {label}
            </button>
          ) : (
            <span className="min-w-0 flex-1 truncate font-medium leading-[1.35] text-foreground">
              {label}
            </span>
          )}
          {trailing}
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <div className="flex flex-col gap-0.5">
          <span className="font-medium [overflow-wrap:anywhere]">{label}</span>
          {tooltipDetail ? <span className="opacity-80">{tooltipDetail}</span> : null}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
