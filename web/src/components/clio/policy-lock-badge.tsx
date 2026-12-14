import { LockIcon } from 'lucide-react';
import { t, ph } from '@lingui/core/macro';
import { cn } from '@/lib/utils';
import { StatusIndicator } from './primitives/status-indicator';

interface PolicyLockBadgeProps {
  reason?: string | null;
  policyName?: string | null;
  contactEmail?: string | null;
  className?: string;
}

/** Shared indicator for a setting locked by an organization policy. */
export function PolicyLockBadge({
  reason,
  policyName,
  contactEmail,
  className,
}: PolicyLockBadgeProps) {
  const parts: string[] = [];
  if (policyName) {
    parts.push(t`Managed by ${ph({ policy: policyName })}`);
  } else {
    parts.push(t`Managed by organization policy`);
  }
  if (reason) parts.push(reason);
  if (contactEmail) parts.push(t`Contact ${ph({ email: contactEmail })}`);
  const hoverText = parts.join(' — ');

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
