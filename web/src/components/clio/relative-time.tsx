import { useSyncExternalStore, type HTMLAttributes } from 'react';
import {
  RelativeTime,
  RelativeTimeZone,
  RelativeTimeZoneDate,
  RelativeTimeZoneDisplay,
} from '@/components/kibo-ui/relative-time';
import { formatFullTimestamp } from '@/lib/full-timestamp';
import { formatCompactRelativeTime } from '@/lib/relative-time';
import { cn } from '@/lib/utils';
import { t } from '@lingui/core/macro';

interface ClioRelativeTimeProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  timestamp: string;
  compact?: boolean;
  label?: string;
}

/** CLIO presentation for a server timestamp, composed from Kibo Relative Time. */
export function ClioRelativeTime({
  timestamp,
  compact = false,
  label = t`Last interaction`,
  className,
  ...props
}: ClioRelativeTimeProps) {
  const time = new Date(timestamp);
  const valid = !Number.isNaN(time.getTime());
  // Every compact label reads one shared coarse clock and re-renders only when its text changes.
  const compactText = useSyncExternalStore(subscribeClock, () =>
    compact && valid ? formatCompactRelativeTime(time, clockNow()) : '',
  );
  if (!valid) {
    return <span className={className}>{t`Unavailable`}</span>;
  }

  const fullLabel = formatFullTimestamp(time);

  if (compact) {
    return (
      <time
        aria-label={`${label} ${fullLabel}`}
        className={cn('shrink-0 text-[0.625rem] tabular-nums text-muted-foreground', className)}
        dateTime={timestamp}
        data-hint={`${label} ${fullLabel}`}
        {...props}
      >
        {compactText}
      </time>
    );
  }

  const timeZone = LOCAL_TIME_ZONE;
  return (
    <RelativeTime
      aria-label={`${label} ${fullLabel}`}
      className={cn('gap-0', className)}
      dateFormatOptions={{ month: 'short', day: 'numeric', year: 'numeric' }}
      time={time}
      timeFormatOptions={{ hour: 'numeric', minute: '2-digit' }}
      data-hint={`${label} ${fullLabel}`}
      {...props}
    >
      <RelativeTimeZone className="justify-start gap-1.5" zone={timeZone}>
        <RelativeTimeZoneDate className="truncate" />
        <RelativeTimeZoneDisplay className="p-0" />
      </RelativeTimeZone>
    </RelativeTime>
  );
}

const LOCAL_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// One coarse clock for every compact label: it ticks only while one is mounted.
const CLOCK_TICK_MS = 30_000;
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | undefined;
let clockAt = Date.now();

function clockNow(): number {
  return clockTimer === undefined ? Date.now() : clockAt;
}

function subscribeClock(listener: () => void): () => void {
  clockListeners.add(listener);
  if (clockTimer === undefined) {
    clockAt = Date.now();
    clockTimer = setInterval(() => {
      clockAt = Date.now();
      for (const notify of clockListeners) notify();
    }, CLOCK_TICK_MS);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer !== undefined) {
      clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
}
