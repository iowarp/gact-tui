import { cn } from './cn.js';

export type KeyCapSize = 'md' | 'row' | 'sm';

/**
 * One key cap: `Ctrl`, `⌘`, `L`. `row` is the ↵ on a menu's highlighted row
 * (the spec's `.lr .ret .kk`); `sm` is the menu footer's and search row's cap.
 */
export function KeyCap({
  children,
  size = 'md',
  className,
}: {
  children: string;
  size?: KeyCapSize;
  className?: string;
}) {
  return (
    <kbd
      data-slot="key-cap"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-[5px] border border-b-2 border-key-border bg-key font-mono leading-none font-normal whitespace-nowrap text-foreground',
        size === 'sm'
          ? 'h-[18px] min-w-[18px] px-1 text-[0.625rem]'
          : size === 'row'
            ? 'h-5 min-w-5 px-1.5 text-caption'
            : 'h-[22px] min-w-[22px] px-1.5 text-caption',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
