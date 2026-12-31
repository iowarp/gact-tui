import { memo, type ReactNode } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@clio/view-kit/react/toggle-group';
import { cn } from '@clio/view-kit/react/cn';
import { NamedTooltip } from './icon-button.js';

export interface SegmentedOption<Value extends string> {
  value: Value;
  label: string;
  icon?: ReactNode;
  /** Catalog id of the key that picks this option. */
  shortcut?: string;
  disabled?: boolean;
  /** A count beside the icon of an icon-only option ("3" running); the name stays the hover name. */
  count?: number;
  /** A small count after the label (Under review 4). Part of the name. */
  badge?: ReactNode;
  /**
   * Why this option can't be chosen yet. It stays focusable and named
   * (`aria-disabled`), dims only its label or icon and says why on hover.
   */
  unavailable?: string;
  /** A small mark on the segment's top-right corner (WIP). */
  corner?: ReactNode;
}

export interface SegmentedControlProps<Value extends string> {
  /** Names the choice for assistive technology ("View"). */
  label: string;
  options: readonly SegmentedOption<Value>[];
  value: Value;
  onValueChange: (value: Value) => void;
  /**
   * Icons only, each with its name on hover (the frame bar's mode toggle).
   * `others` keeps the current option's name and folds the rest to icons.
   */
  iconOnly?: boolean | 'others';
  /** Labels wrap between words rather than pushing past a narrow row. */
  wrap?: boolean;
  /** Full width, equal segments with centred labels (a question's answers). */
  fill?: boolean;
  /** `mode`: the pocket header's 20px icon toggle. */
  size?: 'default' | 'mode';
  /** Read as a radio group ("Mode") rather than a group of toggles. */
  radiogroup?: boolean;
  className?: string;
}

/**
 * Peer modes of one thing (Render / Source / Lineage). Exactly one is always
 * on; clicking the current one keeps it. Navigation between places uses tabs.
 */
function SegmentedControlImpl<Value extends string>({
  label,
  options,
  value,
  onValueChange,
  iconOnly = false,
  wrap = false,
  fill = false,
  size = 'default',
  radiogroup = false,
  className,
}: SegmentedControlProps<Value>) {
  const mode = size === 'mode';
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      role={radiogroup ? 'radiogroup' : undefined}
      value={value}
      spacing={0}
      onValueChange={(next) => {
        if (!next || options.some((option) => option.value === next && option.unavailable)) return;
        onValueChange(next as Value);
      }}
      data-slot="segmented-control"
      className={cn(
        'h-7 shrink-0 gap-px rounded-[7px] bg-muted p-[2px]',
        // Folded or wrapped: options wrap cleanly rather than pushing past a narrow row.
        (iconOnly === 'others' || wrap) && 'h-auto min-h-7 max-w-full shrink flex-wrap',
        fill && 'flex h-8 w-full',
        mode && 'h-5 gap-0 rounded-[8px] p-0',
        className,
      )}
    >
      {options.map((option) => {
        const bare = iconOnly === true || (iconOnly === 'others' && option.value !== value);
        const wraps = (iconOnly === 'others' || wrap) && !bare;
        const item = (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            aria-label={
              bare
                ? option.count === undefined
                  ? option.label
                  : `${option.label}, ${option.count}`
                : undefined
            }
            disabled={option.disabled}
            aria-disabled={option.unavailable ? true : undefined}
            data-segment-value={option.value}
            data-unavailable={option.unavailable ? '' : undefined}
            // A tooltip trigger replaces data-state, so the selected look also keys on aria-checked.
            className={cn(
              'h-6 min-w-0 gap-1.5 rounded-[5px]! border-0 px-2.5 text-meta font-normal whitespace-nowrap text-muted-foreground shadow-none hover:bg-hover hover:text-foreground focus-visible:z-10 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset data-[state=on]:bg-popover data-[state=on]:text-foreground data-[state=on]:shadow-xs dark:data-[state=on]:bg-menu-highlight dark:data-[state=on]:shadow-none aria-checked:bg-popover aria-checked:text-foreground aria-checked:shadow-xs dark:aria-checked:bg-menu-highlight dark:aria-checked:shadow-none [&_svg:not([class*=size-])]:size-3.5',
              bare && (option.count === undefined ? 'w-[27px] px-0' : 'gap-1 px-1.5'),
              wraps &&
                // auto-phrase: Japanese wraps between words ("メモリーの/エクスポート").
                'h-auto min-h-6 min-w-min shrink whitespace-normal [word-break:auto-phrase] [line-break:strict]',
              // Folded names also tighten and start-align; `wrap` keeps a one-line label's metrics.
              wraps && iconOnly === 'others' && 'py-0.5 text-left leading-tight',
              fill && 'h-7 flex-1 basis-0 justify-center px-2 text-menu',
              mode &&
                'relative h-5 w-[30px] rounded-[8px]! px-0 aria-checked:bg-menu-highlight aria-checked:shadow-[inset_0_0_0_1px_var(--input)] dark:aria-checked:shadow-[inset_0_0_0_1px_var(--input)] [&_svg:not([class*=size-])]:size-[15px]',
              // Only the label or icon dims, so the tooltip and corner mark stay opaque.
              option.unavailable &&
                'cursor-default hover:bg-transparent hover:text-muted-foreground [&>[data-segment-face]]:opacity-45 [&>svg]:opacity-45',
            )}
          >
            {option.icon}
            {bare ? null : (
              <span className={wraps ? undefined : 'truncate'} data-segment-face="">
                {option.label}
              </span>
            )}
            {bare && option.count !== undefined ? (
              <span aria-hidden="true" className="tabular-nums">
                {option.count}
              </span>
            ) : null}
            {bare ? null : option.badge}
            {option.corner}
          </ToggleGroupItem>
        );
        return bare || option.unavailable ? (
          <NamedTooltip
            key={option.value}
            label={option.unavailable ?? option.label}
            shortcut={option.shortcut}
          >
            {item}
          </NamedTooltip>
        ) : (
          item
        );
      })}
    </ToggleGroup>
  );
}

export const SegmentedControl = memo(SegmentedControlImpl) as typeof SegmentedControlImpl;
