import { ChevronDownIcon } from 'lucide-react';
import { memo, useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@clio/view-kit/react/cn';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';

export interface TextTab<Value extends string> {
  value: Value;
  label: string;
  /** Shown before the label; it is the whole tab when the strip is compact. */
  icon?: ReactNode;
  /** Results or items behind the tab, right of the label in tabular figures. Zero hides it. */
  count?: number;
  /** A tab that gathers several kinds ("More") carries a chevron after its label. */
  gathers?: boolean;
}

export interface TextTabsProps<Value extends string> {
  /** Names the tab strip ("Result type"). */
  label: string;
  tabs: readonly TextTab<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
  /** Icons only, each with its name and count on hover (narrow windows). */
  compact?: boolean;
  /** The panel the tabs control, for `aria-controls`. */
  controls?: string;
  /** Keep focus where it is (a search field) when a tab is pressed. */
  keepFocus?: boolean;
  className?: string;
}

/**
 * Text tabs that move between places or result types (All, Conversations,
 * Files). Each tab is one line; counts never wrap and sit in fixed figures.
 * Peer modes of one thing use `SegmentedControl` instead.
 */
function TextTabsImpl<Value extends string>({
  label,
  tabs,
  value,
  onValueChange,
  compact = false,
  controls,
  keepFocus = false,
  className,
}: TextTabsProps<Value>) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value, tabs.length]);

  const handleKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (keepFocus || tabs.length < 2) return;
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    onValueChange(nextTab.value);
    requestAnimationFrame(() => {
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      buttons?.[nextIndex]?.focus();
    });
  };

  return (
    <div
      ref={listRef}
      aria-label={label}
      className={cn(
        'flex min-h-8 min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] whitespace-nowrap',
        className,
      )}
      data-slot="text-tabs"
      role="tablist"
    >
      {tabs.map((tab, index) => {
        const selected = tab.value === value;
        // A count shows only where there are results.
        const count = tab.count === 0 ? undefined : tab.count;
        // A tab without results fades its name until it is pointed at, focused or chosen.
        // "More" gathers other kinds and keeps its tone.
        const empty = tab.count === 0 && !selected && !tab.gathers;
        const name = count === undefined ? tab.label : `${tab.label}, ${count}`;
        // Compact strips draw icons only, but the chosen tab keeps its name.
        const iconOnly = compact && Boolean(tab.icon) && !selected;
        const button = (
          <button
            aria-controls={controls}
            aria-label={compact ? name : undefined}
            aria-selected={selected}
            className={cn(
              'relative inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-[7px] border border-transparent px-2.5 text-menu font-normal text-muted-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
              'data-[state=inactive]:hover:bg-menu-highlight/65 data-[state=inactive]:hover:text-foreground dark:data-[state=inactive]:hover:bg-muted/85',
              empty && 'text-faint focus-visible:text-muted-foreground',
              selected &&
                'border-input bg-popover font-semibold text-foreground shadow-xs dark:bg-menu-highlight dark:shadow-none',
              '[&_svg]:size-3.5 [&_svg]:shrink-0',
            )}
            data-empty={empty || undefined}
            data-state={selected ? 'active' : 'inactive'}
            key={tab.value}
            onClick={() => onValueChange(tab.value)}
            onKeyDown={handleKeyDown(index)}
            onMouseDown={keepFocus ? (event) => event.preventDefault() : undefined}
            role="tab"
            tabIndex={keepFocus ? -1 : selected ? 0 : -1}
            type="button"
          >
            {tab.icon}
            {iconOnly ? null : <span>{tab.label}</span>}
            {tab.gathers && !iconOnly ? (
              <ChevronDownIcon className="-ml-1 size-3! text-muted-foreground" />
            ) : null}
            {count === undefined ? null : (
              <span className="font-mono text-[0.65625rem] text-muted-foreground tabular-nums">
                {count}
              </span>
            )}
          </button>
        );
        return compact && tab.icon ? (
          <NamedTooltip key={tab.value} label={name}>
            {button}
          </NamedTooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}

export const TextTabs = memo(TextTabsImpl) as typeof TextTabsImpl;
