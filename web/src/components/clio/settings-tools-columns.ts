import type { ToolCallers, ToolPermission } from '@clio/core/v3';
import {
  ArrowLeftRightIcon,
  BotIcon,
  CircleCheckIcon,
  CodeIcon,
  OctagonXIcon,
  type LucideIcon,
} from 'lucide-react';
import { HelpIcon } from '@/lib/icon-vocabulary';

export const PERMISSION_ICON: Record<ToolPermission, LucideIcon> = {
  allow: CircleCheckIcon,
  ask: HelpIcon,
  deny: OctagonXIcon,
};

export const CALLERS_ICON: Record<ToolCallers, LucideIcon> = {
  direct: BotIcon,
  code: CodeIcon,
  both: ArrowLeftRightIcon,
};

export const PERMISSIONS = ['allow', 'ask', 'deny'] as const;
export const CALLERS = ['direct', 'code', 'both'] as const;

/*
 * One column template for every row, folding as the table narrows: below
 * 32rem each row is one summary row (the name over its values and any
 * differing outcomes, and › opening one picker for both choices); from
 * 32rem: Tool | Permission | Called by | status.
 */
export const COLUMNS =
  'grid items-center gap-x-2.5 grid-cols-[20px_minmax(0,1fr)_24px] @min-[32rem]/tools:grid-cols-[20px_minmax(0,1fr)_16.5rem_11.5rem_24px]';
/** Cells a summary row (below 32rem) folds into its sub line and picker. */
export const WIDE = 'hidden @min-[32rem]/tools:flex';
/** Parts of the sub line only a summary row shows. */
export const NARROW_ONLY = '@min-[32rem]/tools:hidden';

/** The table's fold: 0 summary rows (<32rem), 1 full layout with pickers (>=32rem). */
export type ToolsFold = 0 | 1;

/** The fold the container queries above choose at a content-box width. */
export function toolsFold(width: number, remPx: number): ToolsFold {
  return width >= 32 * remPx ? 1 : 0;
}
