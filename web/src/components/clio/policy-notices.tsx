import { t } from '@lingui/core/macro';
import type { PolicyNotice } from '@clio/core/v3';
import { AlertTriangleIcon } from 'lucide-react';
import { healthSummary } from '@/lib/health-messages';

/** What to know about this computer's managed policy; nothing when there is nothing to say. */
export function PolicyNotices({ notices }: { notices: readonly PolicyNotice[] | undefined }) {
  if (!notices?.length) return null;
  return (
    <ul aria-label={t`About the managed policy`} className="grid gap-2 text-xs">
      {notices.map((notice) => (
        <li className="flex min-w-0 items-start gap-1.5" key={`${notice.reason}:${notice.path}`}>
          <AlertTriangleIcon
            aria-hidden="true"
            className="mt-px size-3.5 shrink-0 text-warning"
          />
          <div className="grid min-w-0 gap-0.5">
            <span className="text-foreground">
              {healthSummary({
                summary: notice.message,
                summary_key: `health.managed_policy.${notice.reason}`,
              })}
            </span>
            {notice.path && notice.path !== 'os_mdm' ? (
              <span className="break-all font-mono text-muted-foreground">{notice.path}</span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
