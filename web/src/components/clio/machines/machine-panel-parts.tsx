import { ChevronLeftIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@clio/view-kit/react/cn';
import { IconButton, NamedTooltip } from '@clio/view-kit/react/icon-button';
import { t } from '@lingui/core/macro';

/** The scrolling body every machines view shares. */
export const MACHINE_VIEW_BODY =
  'clio-scrollbar flex max-h-[min(560px,calc(100dvh-120px))] min-h-0 flex-col overflow-y-auto overscroll-contain';

/** A sub-view's title row: Back (Esc does the same) and the view's name. */
export function MachineViewHeader({
  title,
  onBack,
  trailing,
}: {
  title: string;
  onBack: () => void;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
      <IconButton
        icon={<ChevronLeftIcon />}
        label={t`Back`}
        onClick={onBack}
        shortcut="menu-back"
        size="toolbar"
      />
      <h2
        className="min-w-0 flex-1 truncate text-ui font-semibold text-foreground"
        data-slot="machine-view-title"
      >
        {title}
      </h2>
      {trailing}
    </div>
  );
}

/** A small section label inside the popover ("Your machines", "rf6 can reach"). */
export function MachineSectionLabel({
  children,
  trailing,
  className,
}: {
  children: ReactNode;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex h-7 items-center gap-2 px-3 pt-1', className)}>
      <h3 className="min-w-0 flex-1 truncate text-caption font-medium text-muted-foreground">
        {children}
      </h3>
      {trailing}
    </div>
  );
}

/**
 * A menu row at the foot of a view (Reconnect, Report a problem, Remove machine).
 * An unavailable row stays focusable and says why on hover.
 */
export function MachineMenuRow({
  icon,
  label,
  onSelect,
  destructive,
  unavailable,
  dataSlot = 'machine-menu-row',
}: {
  icon: ReactNode;
  label: string;
  onSelect: () => void;
  destructive?: boolean;
  unavailable?: string;
  dataSlot?: string;
}) {
  const row = (
    <button
      aria-disabled={unavailable ? true : undefined}
      aria-description={unavailable}
      className={cn(
        'flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-menu outline-none transition-colors',
        'hover:bg-hover focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0',
        destructive ? 'text-destructive-text' : 'text-foreground [&_svg]:text-muted-foreground',
        unavailable && 'cursor-not-allowed hover:bg-transparent [&>*]:opacity-50',
      )}
      data-slot={dataSlot}
      onClick={unavailable ? undefined : onSelect}
      type="button"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
  if (!unavailable) return row;
  return (
    <NamedTooltip label={unavailable} side="top">
      {row}
    </NamedTooltip>
  );
}

/** One fact of a machine's details: the name left, the value right, cut with its full text on hover. */
export function MachineFact({
  label,
  value,
  mono,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  return (
    <div
      className="flex h-7 min-w-0 items-center gap-3 px-3 text-menu"
      data-slot="machine-fact"
      data-truncation-scope=""
    >
      <dt className="w-24 shrink-0 truncate text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'min-w-0 flex-1 truncate text-right text-foreground',
          mono && 'font-mono text-caption',
        )}
      >
        {value}
      </dd>
    </div>
  );
}
