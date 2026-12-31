import type { ComponentType, ReactNode } from 'react';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { TruncatedText } from './primitives/truncate';
import { t } from '@lingui/core/macro';

export type NoticeStripTone = 'warning' | 'critical';

/**
 * The app-wide warning strip above every page: an icon, what is wrong, the
 * wrapping detail that says why or what to do, and the strip's own actions.
 */
export function NoticeStrip({
  actions,
  detail,
  dismissLabel,
  icon: Icon,
  info,
  label,
  onDismiss,
  slot,
  title,
  tone = 'warning',
  wrapTitle = false,
}: {
  actions?: ReactNode;
  /** Wraps rather than truncating: the cause or next step is the point of the strip. */
  detail?: ReactNode;
  /** Accessible name and tooltip for the optional dismiss button. */
  dismissLabel?: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
  /** Optional InfoTip rendered beside the title for deeper explanation on hover/focus. */
  info?: ReactNode;
  label: string;
  /** When supplied, renders a shared close (X) button with tooltip and pointer cursor. */
  onDismiss?: () => void;
  slot: string;
  title: string;
  tone?: NoticeStripTone;
  wrapTitle?: boolean;
}) {
  const critical = tone === 'critical';
  return (
    <section
      aria-label={label}
      className={cn(
        'flex shrink-0 flex-wrap gap-x-2.5 gap-y-1.5 border-b py-2 pr-2 pl-3 text-menu',
        detail ? 'items-start sm:items-center' : 'items-center',
        critical
          ? 'border-b-destructive/30 border-l-[3px] border-l-destructive bg-destructive/10'
          : 'border-l-2 border-l-warning bg-warning/10',
      )}
      data-slot={slot}
      data-tone={tone}
      role="alert"
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'size-4 shrink-0',
          detail && 'mt-0.5 sm:mt-0',
          critical ? 'text-destructive' : 'text-warning',
        )}
      />
      <div className="min-w-0 flex-1 basis-[min(100%,20rem)]">
        {wrapTitle ? (
          <p
            className={cn(
              'min-w-0 text-pretty break-words',
              critical ? 'font-semibold text-destructive-text' : 'font-medium text-foreground',
            )}
          >
            <span>{title}</span>
            {info ? <span className="ml-1.5 inline-flex align-middle">{info}</span> : null}
          </p>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            <TruncatedText
              className={cn(
                critical ? 'font-semibold text-destructive-text' : 'font-medium text-foreground',
              )}
            >
              {title}
            </TruncatedText>
            {info}
          </div>
        )}
        {detail ? (
          <p
            className={cn(
              'text-pretty break-words',
              critical ? 'text-foreground/90' : 'text-muted-foreground',
            )}
          >
            {detail}
          </p>
        ) : null}
      </div>
      {actions || onDismiss ? (
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
          {actions}
          {onDismiss ? (
            <IconButton
              className="cursor-pointer"
              data-slot="notice-strip-dismiss"
              icon={<CloseIcon />}
              label={dismissLabel ?? t`Dismiss notice`}
              onClick={onDismiss}
              size="sm"
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
