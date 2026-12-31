import { cn } from '@clio/view-kit/react/cn';

const STATIC_BAR_LEVELS = [0.28, 0.52, 0.78, 0.44, 0.9, 0.6, 0.36, 0.7, 0.32];

/**
 * 9-bar microphone level meter shared by the composer listening bar and
 * Settings -> Test microphone. Honors `prefers-reduced-motion` by showing a
 * calm static indicator instead of animating bar heights.
 */
export function VoiceLevelMeter({
  levels,
  active = true,
  className,
}: {
  levels: readonly number[];
  active?: boolean;
  className?: string;
}) {
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const bars = reduced ? STATIC_BAR_LEVELS : levels.length === 9 ? levels : STATIC_BAR_LEVELS;

  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex h-4 items-center gap-[2px]', className)}
      data-slot="voice-level-meter"
    >
      {bars.map((raw, index) => {
        const clamped = active ? Math.max(0.12, Math.min(1, raw)) : 0.14;
        const heightPct = Math.round(20 + clamped * 80);
        return (
          <span
            key={index}
            className={cn(
              'w-[2px] rounded-full bg-primary/85',
              !reduced && 'transition-[height] duration-75 ease-out',
              !active && 'bg-muted-foreground/35',
            )}
            style={{ height: `${heightPct}%` }}
          />
        );
      })}
    </span>
  );
}
