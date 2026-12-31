import { cn } from '@clio/view-kit/react/cn';

/**
 * The spec's `.spin`: a teal arc turning on its own faint track, 12px by
 * default. Decorative; the words beside it say what is in progress. It turns
 * on its own compositor layer, so an idle wait does not repaint the page. With
 * reduced motion it holds still, and the arc on its track still reads as busy.
 */
export function RingSpinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-slot="ring-spinner"
      className={cn(
        'block size-3 shrink-0 rounded-full border-2 border-spin-track border-t-primary motion-safe:animate-spin motion-safe:will-change-transform',
        className,
      )}
    />
  );
}

/**
 * The spinner's determinate twin, while a download or unpack counts: the same
 * 12px faint track, filled clockwise from the top by `fraction` (0 to 1).
 * Decorative; the words beside it, or its hover name, say how far.
 */
export function ProgressRing({ fraction, className }: { fraction: number; className?: string }) {
  const filled = Math.max(0, Math.min(1, fraction));
  return (
    <svg
      aria-hidden="true"
      data-slot="progress-ring"
      className={cn('block size-3 shrink-0 -rotate-90', className)}
      viewBox="0 0 12 12"
    >
      <circle className="stroke-spin-track" cx="6" cy="6" fill="none" r="5" strokeWidth="2" />
      <circle
        className="stroke-primary motion-safe:transition-[stroke-dashoffset] motion-safe:duration-300"
        cx="6"
        cy="6"
        fill="none"
        pathLength={100}
        r="5"
        strokeDasharray="100"
        strokeDashoffset={100 - filled * 100}
        strokeWidth="2"
      />
    </svg>
  );
}
