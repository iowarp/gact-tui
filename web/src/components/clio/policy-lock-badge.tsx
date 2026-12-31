import { LockIcon } from 'lucide-react';
import { t, ph } from '@lingui/core/macro';
import { cn } from '@clio/view-kit/react/cn';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';

interface PolicyLockBadgeProps {
  reason?: string | null;
  organizationName?: string | null;
  contactEmail?: string | null;
  className?: string;
}

/** Shared indicator for a setting locked by an organization policy. */
export function PolicyLockBadge({
  reason,
  organizationName,
  contactEmail,
  className,
}: PolicyLockBadgeProps) {
  const parts: string[] = [];
  if (organizationName) {
    parts.push(t`Managed by ${ph({ org: organizationName })}`);
  } else {
    parts.push(t`Managed by organization policy`);
  }
  if (reason && (!organizationName || !reason.includes(organizationName))) {
    parts.push(reason);
  }
  if (contactEmail) parts.push(t`Contact ${ph({ email: contactEmail })}`);
  const hoverText = parts.join('. ');

  return (
    <StatusIndicator
      className={cn('shrink-0', className)}
      hoverName={hoverText}
      icon={<LockIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />}
      label={t`Locked by policy`}
      tone="info"
    />
  );
}
