import type { ComputeJob, ComputeJobResultItem } from '@clio/core/v3';
import { plural, t } from '@lingui/core/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  Loader2Icon,
  SquareIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@clio/view-kit/react/button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { ClockedTime, JobCard } from '@/components/clio/job-card';
import { RunProgressBar, RunStatusMark } from '@/components/clio/run-list-row';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { KeyValueGrid, type KeyValueItem } from '@/components/clio/primitives/key-value-grid';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import {
  computeJobRunState,
  computeJobStateLabel,
  effectiveComputeJobState,
  formatChargedUnits,
  formatComputeJobStep,
  formatJobTimeUsage,
  isComputeJobActive,
  isComputeJobUnchecked,
} from '@/lib/compute-job-helpers';
import { CloseIcon, HelpIcon } from '@clio/view-kit/react/icon-vocabulary';
import { readJob } from '@/lib/job-snapshot';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@clio/view-kit/react/cn';

function conversationHref(job: ComputeJob): string | null {
  if (!job.workspace_id || !job.session_id) return null;
  return `/workspaces/${encodeURIComponent(job.workspace_id)}/sessions/${encodeURIComponent(job.session_id)}`;
}

export function StopComputeJobButton({
  job,
  onStopped,
}: {
  job: ComputeJob;
  size?: 'xs' | 'sm';
  onStopped?: () => void;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { scope, endpoint, captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const cancelMutation = useMutation({
    onMutate: captureOrigin,
    mutationFn: () =>
      repository.cancelComputeJob(job.operation_id, {
        site: job.site_id || undefined,
        job_id: job.job_id || undefined,
        handle: job.handle || undefined,
      }),
    onSuccess: (_result, _variables, origin) => {
      const targetEndpoint = origin?.endpoint ?? endpoint;
      const targetScope = origin?.scope ?? scope;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('compute-jobs', targetEndpoint, targetScope),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('tasks', targetEndpoint, targetScope),
      });
      if (canApplyLiveUi(origin)) {
        setConfirmOpen(false);
        onStopped?.();
      }
    },
  });

  if (!isComputeJobActive(job)) return null;

  return (
    <>
      <TooltipProvider disableHoverableContent>
        <IconButton
          className="size-8 shrink-0 cursor-pointer text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
          disabled={cancelMutation.isPending}
          icon={
            cancelMutation.isPending ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <SquareIcon className="size-3.5" />
            )
          }
          label={t`Stop job`}
          onClick={(event) => {
            event.stopPropagation();
            setConfirmOpen(true);
          }}
          size="default"
          type="button"
          variant="ghost"
        />
      </TooltipProvider>
      <AlertDialog onOpenChange={setConfirmOpen} open={confirmOpen}>
        <AlertDialogContent onClick={(event) => event.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Stop cluster job?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {job.site_label
                ? t`This cancels "${job.label}" on ${job.site_label}. Unsaved progress on the cluster may be lost.`
                : t`This cancels "${job.label}". Unsaved progress on the cluster may be lost.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">{t`Keep running`}</AlertDialogCancel>
            <AlertDialogAction
              className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
            >
              {cancelMutation.isPending ? t`Stopping…` : t`Stop job`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function ComputeJobRow({
  job,
  displayLabel,
  statusOverride,
  selected = false,
  showSite = true,
  showConversation = true,
  onSelect,
}: {
  job: ComputeJob;
  displayLabel?: string;
  statusOverride?: string;
  selected?: boolean;
  showSite?: boolean;
  showConversation?: boolean;
  onSelect: (job: ComputeJob) => void;
}) {
  const effectiveState = effectiveComputeJobState(job);
  const runState = computeJobRunState(effectiveState);
  const stateLabel = statusOverride ?? computeJobStateLabel(effectiveState);
  const timeUsage = formatJobTimeUsage(job.time_used_s, job.time_limit_s);
  const units = formatChargedUnits(job.charged_units, job.charged_unit_label);
  const active = isComputeJobActive(job);
  const unchecked = isComputeJobUnchecked(job);
  const stepText = formatComputeJobStep(job.step, job);
  const label = displayLabel ?? job.label;

  return (
    <div
      className={cn(
        'group flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-md border border-transparent px-3 py-2.5 transition-colors hover:bg-hover',
        selected && 'border-border bg-accent/50',
      )}
      onClick={() => onSelect(job)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(job);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        {unchecked ? (
          <HelpIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        ) : effectiveState === 'not_submitted' ? (
          <CircleDashedIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <RunStatusMark
            cancelRequested={false}
            className="size-3.5 shrink-0"
            row={{ state: runState, jobOutcome: job.outcome ?? undefined }}
          />
        )}
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-foreground">
          {label}
        </span>
        <span
          className={cn(
            'shrink-0 text-meta font-medium',
            active
              ? 'text-accent-foreground'
              : effectiveState === 'failed' || effectiveState === 'timed_out'
                ? 'text-destructive-text'
                : 'text-muted-foreground',
          )}
        >
          {stateLabel}
        </span>
        <StopComputeJobButton job={job} />
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-caption text-muted-foreground">
        {job.job_id ? (
          <span className="font-mono tabular-nums">#{job.job_id}</span>
        ) : effectiveState !== 'not_submitted' ? (
          <span>{t`Not submitted`}</span>
        ) : null}
        {showSite && job.site_label ? (
          <span className="truncate">{job.site_label}</span>
        ) : null}
        {showConversation && job.session_title ? (
          <span className="truncate">{job.session_title}</span>
        ) : null}
        {timeUsage ? <span className="tabular-nums">{timeUsage}</span> : null}
        {units ? <span className="tabular-nums">{units}</span> : null}
        {job.results.length > 0 ? (
          <span>
            {plural(job.results.length, {
              one: '# output file',
              other: '# output files',
            })}
          </span>
        ) : null}
      </div>

      {job.progress ? (
        <div className="flex items-center gap-2 pl-6">
          <RunProgressBar className="max-w-44 flex-1" percent={job.progress.percent} />
          <span className="text-caption text-muted-foreground tabular-nums">
            {job.progress.percent}%
          </span>
          {stepText ? (
            <span className="min-w-0 truncate text-caption text-muted-foreground">{stepText}</span>
          ) : null}
        </div>
      ) : stepText ? (
        <div className="truncate pl-6 text-caption text-muted-foreground">{stepText}</div>
      ) : null}
    </div>
  );
}

export function ComputeJobDetail({
  job,
  displayLabel,
  onClose,
  onBack,
  backLabel,
  onShowAllJobs,
}: {
  job: ComputeJob;
  displayLabel?: string;
  onClose?: () => void;
  onBack?: () => void;
  backLabel?: string;
  onShowAllJobs?: () => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const { captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  const [pulledResult, setPulledResult] = useState<{
    label: string;
    content: string;
  } | null>(null);
  const [pullError, setPullError] = useState<string | null>(null);

  const jobLogQuery = useQuery({
    queryKey: queryKeys.key(
      'run-log',
      settings.endpoint,
      scope,
      'compute-job-log',
      job.operation_id,
      job.job_id ?? '',
      job.log ?? '',
    ),
    enabled: Boolean(job.log),
    queryFn: async ({ signal }) => {
      const response = await repository.pullComputeJobResults(
        job.operation_id,
        {
          site: job.site_id || undefined,
          path: job.log || undefined,
          job_id: job.job_id || undefined,
          handle: job.handle || undefined,
        },
        signal,
      );
      if (typeof response.content === 'string') return response.content;
      const structured = response.structured;
      if (structured && typeof structured.text === 'string') return structured.text;
      throw new Error(t`The job log could not be read.`);
    },
    retry: false,
  });

  const pullMutation = useMutation({
    onMutate: captureOrigin,
    mutationFn: (item: ComputeJobResultItem) =>
      repository.pullComputeJobResults(job.operation_id, {
        site: job.site_id || undefined,
        path: item.path || undefined,
        job_id: job.job_id || undefined,
        handle: job.handle || undefined,
      }),
    onSuccess: (response, item, origin) => {
      if (!canApplyLiveUi(origin)) return;
      setPullError(null);
      const text =
        response.content ??
        (response.structured ? JSON.stringify(response.structured, null, 2) : t`No content returned.`);
      setPulledResult({ label: item.label, content: text });
    },
    onError: (err, _item, origin) => {
      if (!canApplyLiveUi(origin)) return;
      setPullError(err instanceof Error ? err.message : t`Could not pull result.`);
    },
  });

  const snapshot = job.snapshot ? readJob(job.snapshot) : null;
  const href = conversationHref(job);
  const effectiveState = effectiveComputeJobState(job);
  const timeUsage = formatJobTimeUsage(job.time_used_s, job.time_limit_s);
  const units = formatChargedUnits(job.charged_units, job.charged_unit_label);
  const stepText = formatComputeJobStep(job.step, job);
  const siteLabel = job.site_label || job.site_id || undefined;
  const clocks = job.clocks ?? snapshot?.clocks ?? null;
  const schedulerState = job.native_state ?? snapshot?.native_state ?? null;
  const jarvisState = job.jarvis_state ?? snapshot?.jarvis_state ?? null;

  const facts: KeyValueItem[] = [
    { label: t`State`, value: computeJobStateLabel(effectiveState) },
    ...(schedulerState ? [{ label: t`Scheduler state`, value: schedulerState, mono: true }] : []),
    ...(jarvisState ? [{ label: t`JARVIS state`, value: jarvisState }] : []),
    ...(job.job_id ? [{ label: t`Job`, value: `#${job.job_id}`, mono: true }] : []),
    ...(job.site_label ? [{ label: t`Site`, value: job.site_label }] : []),
    ...(job.scheduler ? [{ label: t`Scheduler`, value: job.scheduler }] : []),
    ...(job.partition ? [{ label: t`Queue`, value: job.partition }] : []),
    ...(job.account ? [{ label: t`Account`, value: job.account }] : []),
    ...(job.submitted_at
      ? [
          {
            label: t`Submitted`,
            value: (
              <ClockedTime
                clock={clocks?.submitted_at}
                iso={job.submitted_at}
                siteLabel={siteLabel}
              />
            ),
          },
        ]
      : []),
    ...(job.started_at
      ? [
          {
            label: t`Started`,
            value: (
              <ClockedTime
                clock={clocks?.started_at}
                iso={job.started_at}
                siteLabel={siteLabel}
              />
            ),
          },
        ]
      : []),
    ...(job.ended_at
      ? [
          {
            label: t`Ended`,
            value: (
              <ClockedTime clock={clocks?.ended_at} iso={job.ended_at} siteLabel={siteLabel} />
            ),
          },
        ]
      : []),
    ...(timeUsage ? [{ label: t`Time`, value: timeUsage }] : []),
    ...(units ? [{ label: t`Charged units`, value: units }] : []),
  ];

  const titleText = displayLabel ?? job.label;
  const handleBack = onBack ?? onClose;

  return (
    <div className="clio-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4 sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        {handleBack ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button
                className="cursor-pointer gap-1.5"
                data-slot="compute-job-back"
                onClick={handleBack}
                size="sm"
                type="button"
                variant="ghost"
              >
                <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
                <span>{backLabel ?? t`Back to Compute`}</span>
              </Button>
              <nav
                aria-label={t`Job location`}
                className="hidden min-w-0 items-center gap-1 text-caption text-muted-foreground sm:flex"
              >
                <span>{t`Compute`}</span>
                {siteLabel ? (
                  <>
                    <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
                    <span className="truncate">{siteLabel}</span>
                  </>
                ) : null}
                <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate font-medium text-foreground">{titleText}</span>
              </nav>
            </div>
            {onShowAllJobs ? (
              <Button
                className="cursor-pointer"
                onClick={onShowAllJobs}
                size="xs"
                type="button"
                variant="outline"
              >
                {t`All jobs on Compute`}
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isComputeJobUnchecked(job) ? (
                <HelpIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <RunStatusMark
                  cancelRequested={false}
                  className="size-4 shrink-0"
                  row={{ state: computeJobRunState(effectiveState) }}
                />
              )}
              <h2 className="truncate font-heading text-h2 font-semibold text-foreground">
                {titleText}
              </h2>
            </div>
            {stepText ? (
              <p className="mt-1 text-caption text-muted-foreground">{stepText}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <StopComputeJobButton job={job} size="sm" />
            {href ? (
              <Button asChild className="cursor-pointer gap-1" size="sm" variant="outline">
                <Link to={href}>
                  <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                  <span>{t`Conversation`}</span>
                </Link>
              </Button>
            ) : null}
            {!onBack && onClose ? (
              <Button
                aria-label={t`Close job details`}
                className="cursor-pointer"
                onClick={onClose}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <CloseIcon aria-hidden="true" className="size-4" />
              </Button>
            ) : null}
          </div>
        </div>

        {snapshot ? (
          <div>
            <JobCard job={snapshot} />
          </div>
        ) : null}

        <div>
          <KeyValueGrid items={facts} />
        </div>

        {job.log ? (
          <section className="grid gap-2" data-slot="compute-job-log">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-heading text-h3 font-semibold text-foreground">{t`Log`}</h3>
              {jobLogQuery.isError ? (
                <Button
                  className="cursor-pointer"
                  disabled={jobLogQuery.isFetching}
                  onClick={() => void jobLogQuery.refetch()}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  {t`Retry`}
                </Button>
              ) : null}
            </div>
            {jobLogQuery.isPending ? (
              <p className="text-caption text-muted-foreground">{t`Reading the log`}</p>
            ) : jobLogQuery.isError ? (
              <p className="text-caption text-destructive-text">
                {t`The log could not be read: ${jobLogQuery.error.message}`}
              </p>
            ) : jobLogQuery.data?.trim() ? (
              <pre className="clio-scrollbar max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-caption whitespace-pre-wrap wrap-anywhere text-foreground">
                {jobLogQuery.data}
              </pre>
            ) : (
              <p className="text-caption text-muted-foreground">{t`No output recorded`}</p>
            )}
          </section>
        ) : null}

        <section className="grid gap-2">
          <h3 className="font-heading text-h3 font-semibold text-foreground">{t`Results`}</h3>
          {job.results.length === 0 ? (
            <p className="text-caption text-muted-foreground">
              {t`No result files reported for this job yet.`}
            </p>
          ) : (
            <ul className="grid gap-1.5">
              {job.results.map((item) => (
                <li
                  className="flex min-w-0 items-center justify-between gap-2 rounded-md border px-3 py-2"
                  key={item.artifact_id || item.path || item.label}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <FolderOpenIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-ui font-medium text-foreground">
                        {item.label}
                      </div>
                      {item.path && item.path !== item.label ? (
                        <div className="truncate text-caption text-muted-foreground">
                          {item.path}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  {item.pullable ? (
                    <Button
                      className="shrink-0 cursor-pointer gap-1.5"
                      disabled={pullMutation.isPending}
                      onClick={() => pullMutation.mutate(item)}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      {pullMutation.isPending ? (
                        <Loader2Icon aria-hidden="true" className="size-3 animate-spin" />
                      ) : (
                        <DownloadIcon aria-hidden="true" className="size-3" />
                      )}
                      <span>{t`Pull`}</span>
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {pullError ? (
            <p className="text-caption text-destructive-text" role="alert">
              {pullError}
            </p>
          ) : null}
          {pulledResult ? (
            <div className="mt-2 rounded-md border bg-muted/40 p-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="truncate text-caption font-medium text-foreground">
                  {pulledResult.label}
                </span>
                <Button
                  className="cursor-pointer"
                  onClick={() => setPulledResult(null)}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  {t`Close`}
                </Button>
              </div>
              <pre className="max-h-72 overflow-auto text-caption whitespace-pre-wrap text-foreground">
                {pulledResult.content}
              </pre>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
