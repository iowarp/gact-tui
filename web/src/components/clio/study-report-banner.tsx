import { AlertTriangleIcon, LoaderCircleIcon } from 'lucide-react';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { useContext } from 'react';
import { useWriteStudyReport } from '@/hooks/use-science-log';
import type { StudyReportHeader } from '@/lib/study-report';
import { useHasConnection } from '@/providers/connection-provider';
import { formatDuration } from '@/lib/format';
import { useSharedNow } from '@/lib/shared-clock';
import { PresentationNavigation } from './presentation-navigation';
import { plural, t } from '@lingui/core/macro';

/**
 * Shown at the top of a compiled study report (`studies/<study>/report.md`) when
 * newer entries have been added to the session's science log since the report was
 * written. Lets the reader regenerate the report in place.
 */
export function StudyReportOutOfDateBar({
  meta,
  workspaceId,
}: {
  meta: StudyReportHeader;
  workspaceId?: string;
}) {
  const hasConnection = useHasConnection();
  const navigation = useContext(PresentationNavigation);
  const sessionId = navigation?.sessionId ?? '';
  const targetWorkspaceId = workspaceId ?? navigation?.workspaceId;
  if (!hasConnection || !sessionId) return null;
  return (
    <ConnectedStudyReportOutOfDateBar
      meta={meta}
      sessionId={sessionId}
      workspaceId={targetWorkspaceId}
    />
  );
}

function ConnectedStudyReportOutOfDateBar({
  meta,
  sessionId,
  workspaceId,
}: {
  meta: StudyReportHeader;
  sessionId: string;
  workspaceId?: string;
}) {
  const writeReport = useWriteStudyReport(sessionId, workspaceId);
  const { log, active: writing, startedAt, error } = writeReport;
  const now = useSharedNow(writing);
  if (!log.data?.in_study) return null;
  if (meta.study && log.data.study && log.data.study !== meta.study) return null;

  const report = log.data.report;
  const serverCount =
    report?.out_of_date &&
    report.newer_entries > 0 &&
    (meta.version === undefined || report.version == null || report.version === meta.version)
      ? report.newer_entries
      : 0;
  const localCount =
    meta.entriesAtWrite !== undefined ? Math.max(0, log.data.entries.length - meta.entriesAtWrite) : 0;
  const newerEntries = Math.max(serverCount, localCount);
  if (newerEntries <= 0) return null;

  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-warning/30 bg-warning/10 px-4 py-2 text-ui"
      data-slot="study-report-out-of-date"
      role="status"
    >
      <AlertTriangleIcon aria-hidden="true" className="size-4 shrink-0 text-warning" />
      <strong className="font-semibold text-foreground">{t`Out of date`}</strong>
      <span className="min-w-0 flex-1 text-muted-foreground">
        {plural(newerEntries, {
          one: '# entry was added to the log after this was written',
          other: '# entries were added to the log after this was written',
        })}
      </span>
      {error ? <span className="text-destructive [overflow-wrap:anywhere]">{error}</span> : null}
      <button
        className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60"
        data-slot="write-report-again"
        disabled={writing}
        onClick={writeReport.start}
        type="button"
      >
        {writing ? (
          <LoaderCircleIcon aria-hidden="true" className="size-3.5 animate-spin" />
        ) : (
          <RetryIcon aria-hidden="true" className="size-3.5" />
        )}
        {writing ? t`Writing report…` : error ? t`Retry` : t`Write again`}
        {writing && startedAt ? formatDuration(now - startedAt, 'short') : null}
      </button>
    </div>
  );
}
