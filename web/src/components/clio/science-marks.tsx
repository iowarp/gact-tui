import { CheckIcon, CircleDashedIcon } from 'lucide-react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useRef } from 'react';
import { HelpIcon, RemoveIcon as FailedIcon } from '@/lib/icon-vocabulary';
import { hintProps } from '@/lib/hover-hint';
import { cn } from '@/lib/utils';
import { outcomeLabel, type CheckTone } from './science-study-view';
import { t } from '@lingui/core/macro';

const TONE_TEXT: Record<CheckTone | 'plain', string> = {
  good: 'text-primary',
  bad: 'text-destructive',
  warn: 'text-warning',
  muted: 'text-muted-foreground',
  plain: 'text-muted-foreground',
};

export const TONE_BORDER: Record<CheckTone | 'plain', string> = {
  good: 'border-primary/50',
  bad: 'border-destructive/50',
  warn: 'border-warning/60',
  muted: 'border-border',
  plain: 'border-border',
};

export function toneText(tone: CheckTone | 'plain'): string {
  return TONE_TEXT[tone];
}

/** An outcome as a mark that also says what it is. */
export function OutcomeMark({ value, className }: { value: string; className?: string }) {
  const Icon =
    value === 'pass'
      ? CheckIcon
      : value === 'fail'
        ? FailedIcon
        : value === 'inconclusive'
          ? HelpIcon
          : CircleDashedIcon;
  const tone = value === 'pass' ? 'good' : value === 'fail' ? 'bad' : value ? 'warn' : 'muted';
  return (
    <span
      aria-label={outcomeLabel(value)}
      className={cn('inline-flex shrink-0 align-[-2px]', TONE_TEXT[tone], className)}
      role="img"
      {...hintProps(outcomeLabel(value))}
    >
      <Icon aria-hidden="true" className="size-3.5" />
    </span>
  );
}

/** A state as a bordered word, never colour alone. */
export function StateTag({
  label,
  tone,
  className,
}: {
  label: string;
  tone: CheckTone | 'plain';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex min-w-[5.5rem] shrink-0 items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        TONE_BORDER[tone],
        tone === 'good' && 'bg-primary/10 text-primary',
        tone === 'bad' && 'bg-destructive/10 text-destructive',
        tone === 'warn' && 'bg-warning/10 text-warning',
        (tone === 'muted' || tone === 'plain') && 'text-muted-foreground',
        className,
      )}
      data-state-tag
    >
      {label}
    </span>
  );
}

const KEY_STEP = 16;

/**
 * A line between two panes of the tab. Drag it, arrow it when focused (Shift for a
 * larger step), Home and End for its limits, double click to restore it.
 *
 * `direction` says which way a larger size lies: `right` and `down` grow as the
 * pointer moves that way, `left` and `up` the other way.
 */
export function PaneResizeHandle({
  label,
  orientation,
  grows,
  size,
  min,
  max,
  onResize,
  onReset,
  className,
  slot,
}: {
  label: string;
  orientation: 'vertical' | 'horizontal';
  grows: 'right' | 'left' | 'down' | 'up';
  size: number;
  min: number;
  max: number;
  onResize: (size: number) => void;
  onReset: () => void;
  className?: string;
  slot: string;
}) {
  const drag = useRef<{ start: number; size: number } | null>(null);
  const sign = grows === 'right' || grows === 'down' ? 1 : -1;
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const at = (event: PointerEvent<HTMLDivElement>) =>
    orientation === 'vertical' ? event.clientX : event.clientY;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    drag.current = { start: at(event), size };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    onResize(clamp(drag.current.size + sign * (at(event) - drag.current.start)));
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const more = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
    const less = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    let next: number | undefined;
    if (event.key === more) next = size + sign * step;
    else if (event.key === less) next = size - sign * step;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    else if (event.key === 'Enter') {
      event.preventDefault();
      onReset();
      return;
    }
    if (next === undefined) return;
    event.preventDefault();
    onResize(clamp(next));
  };

  return (
    <div
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={Math.round(size)}
      className={cn(
        'group/pane-resize relative z-10 flex shrink-0 touch-none items-center justify-center outline-none',
        orientation === 'vertical'
          ? 'w-2 cursor-col-resize border-l border-border hover:bg-primary/10 focus-visible:bg-primary/15'
          : 'h-3 cursor-row-resize border-t border-border bg-muted/20 hover:bg-primary/10 focus-visible:bg-primary/15',
        className,
      )}
      data-slot={slot}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
      onPointerCancel={end}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      role="separator"
      tabIndex={0}
      {...hintProps(t`Drag to resize. Arrow keys move it, Home and End go to its limits, double click restores it.`)}
    >
      <span
        className={cn(
          'rounded-full bg-border transition-colors group-hover/pane-resize:bg-primary/70 group-focus-visible/pane-resize:bg-primary',
          orientation === 'vertical' ? 'h-9 w-1' : 'h-1 w-9',
        )}
      />
    </div>
  );
}
