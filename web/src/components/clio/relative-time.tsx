import type { HTMLAttributes } from 'react';
import {
  RelativeTime,
  RelativeTimeZone,
  RelativeTimeZoneDate,
  RelativeTimeZoneDisplay,
} from '@/components/kibo-ui/relative-time';
import { formatFullTimestamp } from '@/lib/full-timestamp';
import { useCompactRelativeTime } from '@/lib/relative-time';
import { cn } from '@clio/view-kit/react/cn';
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
  const compactText = useCompactRelativeTime(compact && valid ? time : undefined);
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
