import type { ToolCallers, ToolPermission } from '@clio/core/v3';
import {
  ArrowLeftRightIcon,
  BotIcon,
  CircleCheckIcon,
  CodeIcon,
  OctagonXIcon,
  type LucideIcon,
} from 'lucide-react';
import { HelpIcon } from '@clio/view-kit/react/icon-vocabulary';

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
 * One column template for every row: stays a full table with inline Permission
 * and Called by columns down to 32rem (so opening a tool's detail beside the
 * table at desktop widths never collapses it into compact rows). Below 32rem
 * (e.g. phone or inside a narrow detail pane) each row folds into a summary
 * row with › opening one picker for both choices.
 */
export const COLUMNS =
  'grid items-center gap-x-2 grid-cols-[20px_minmax(0,1fr)_24px] @min-[32rem]/tools:grid-cols-[20px_minmax(0,1fr)_13.5rem_10.5rem_24px] @min-[48rem]/tools:gap-x-2.5 @min-[48rem]/tools:grid-cols-[20px_minmax(0,1fr)_17rem_11.5rem_24px]';
/** Cells a summary row (below 32rem) folds into its sub line and picker. */
export const WIDE = 'hidden @min-[32rem]/tools:flex';
/** Parts of the sub line only a summary row shows. */
export const NARROW_ONLY = '@min-[32rem]/tools:hidden';

/** The table's fold: 0 summary rows (<32rem), 1 full table with inline pickers (>=32rem). */
export type ToolsFold = 0 | 1;

/** The fold the container queries above choose at a content-box width. */
export function toolsFold(width: number, remPx: number): ToolsFold {
  return width >= 32 * remPx ? 1 : 0;
}
