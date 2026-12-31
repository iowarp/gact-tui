import type { StudyReportStatus } from '@clio/core/v3';
import { plural, t } from '@lingui/core/macro';
import { AlertTriangleIcon, CheckIcon, CircleIcon, FileTextIcon, LoaderCircleIcon } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { formatDuration } from '@clio/view-kit/react/format';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useSharedNow } from '@clio/view-kit/react/shared-clock';
import { cn } from '@clio/view-kit/react/cn';

export interface ReportProgress {
  report?: StudyReportStatus | null;
  path: string;
  active: boolean;
  startedAt?: number;
  error?: string | null;
  ideas: number;
  runs: number;
  onWrite: () => void;
  onOpen?: (path: string) => void;
  onShowStatus: () => void;
}

const action = 'inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-meta hover:bg-hover';

function useReportInfo(progress: ReportProgress) {
  const { active, report, startedAt } = progress;
  const now = useSharedNow(active);
  const elapsed = formatDuration(startedAt ? now - startedAt : 0, 'short');
  const ideas = plural(progress.ideas, { one: '# idea', other: '# ideas' });
  const runs = plural(progress.runs, { one: '# run', other: '# runs' });
  const steps = [
    { phase: 'reading', label: t`Read the study and its runs` },
    { phase: 'drafting', label: t`Draft the report with citations` },
    { phase: 'compiling', label: t`Compile the Checks table from the log` },
    { phase: 'saving', label: t`Save the study report` },
  ];
  const phase = report?.writing ? report.phase : 'starting';
  const current = steps.findIndex((step) => step.phase === phase);
  const status = phase === 'starting' ? t`Starting the report writer…`
    : phase === 'copying' ? t`Preparing study context…`
    : steps[current]?.label ?? t`Writing report…`;
  return { elapsed, status, steps, current, summary: t`Synthesizing ${ideas} and ${runs} into the study report` };
}

export function ReportActions({ progress }: { progress: ReportProgress }) {
  const { active, report, onOpen, onShowStatus, onWrite, error } = progress;
  const { status, summary, elapsed } = useReportInfo(progress);
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-slot="study-report-actions">
      {report?.exists && onOpen ? (
        <button className={action} data-slot="open-report" onClick={() => onOpen(report.path)} type="button">
          <FileTextIcon aria-hidden="true" className="size-3.5" />
          {t`Open report`}
          {report.out_of_date ? <AlertTriangleIcon aria-label={t`Report is out of date`} className="size-3.5 text-warning" /> : null}
        </button>
      ) : null}
      {active || error ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={cn(action, error && 'border-destructive/40 text-destructive')}
              data-slot="report-status"
              onClick={onShowStatus}
              type="button"
            >
              {active ? (
                <>
                  <LoaderCircleIcon aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
                  {t`Writing report…`} <span className="min-w-[7ch] text-right tabular-nums">{elapsed}</span>
                </>
              ) : (
                <><AlertTriangleIcon aria-hidden="true" className="size-3.5" />{t`Report failed`}</>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent align="end" className="grid max-w-xs gap-1 [overflow-wrap:anywhere]" side="bottom">
            {active ? (
              <>
                <span className="font-medium">{status}</span>
                <span>{summary}</span>
                <span className="tabular-nums">{t`Elapsed: ${elapsed}`}</span>
              </>
            ) : null}
            {error ? <span>{error}</span> : null}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {!active && (error || !report?.exists || report.out_of_date) ? (
        <button className={action} data-slot={report?.exists ? 'rewrite-report' : 'write-report'} onClick={onWrite} type="button">
          {error || report?.exists ? <RetryIcon aria-hidden="true" className="size-3.5" /> : <FileTextIcon aria-hidden="true" className="size-3.5" />}
          {error ? t`Retry` : report?.exists ? t`Write again` : t`Write report`}
        </button>
      ) : null}
    </div>
  );
}

export function ReportPreview({ progress }: { progress: ReportProgress }) {
  const { report, active, error, onOpen, onWrite } = progress;
  const { elapsed, status, summary, steps, current } = useReportInfo(progress);
  return (
    <section className="clio-scrollbar min-h-0 flex-1 overflow-auto p-4 text-ui [overflow-wrap:anywhere]" data-slot="science-report-preview">
      <div className="mx-auto max-w-xl space-y-3 py-3">
        <h2 className="flex flex-wrap items-center gap-2 text-h3 font-semibold" role="status">
          {active ? (
            <><LoaderCircleIcon aria-hidden="true" className="size-4 text-primary motion-safe:animate-spin" />{status}</>
          ) : error ? t`Report failed` : t`Report ready`}
        </h2>
        {active ? (
          <>
            <p className="leading-relaxed text-muted-foreground">{summary}</p>
            <p className="text-meta tabular-nums">{t`Elapsed: ${elapsed}`}</p>
            <ol className="space-y-3 border-t border-border py-4">
              {steps.map(({ phase, label }, index) => (
                <li
                  aria-current={index === current ? 'step' : undefined}
                  className={cn('flex items-start gap-2', index === current ? 'text-primary' : 'text-muted-foreground')}
                  key={phase}
                >
                  {index < current ? <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                    : <CircleIcon className={cn('mt-1 size-3 shrink-0', index === current && 'fill-current')} />}
                  <span>{label}</span>
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {error ? <p className="whitespace-pre-wrap text-destructive" role="alert">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          {!active && error ? <button className={action} onClick={onWrite} type="button">{t`Retry`}</button> : null}
          {report?.exists && onOpen ? (
            <button className={action} onClick={() => onOpen(report.path)} type="button">
              <FileTextIcon aria-hidden="true" className="size-3.5" />
              {report.version ? t`Open version ${report.version}` : t`Open report`}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
