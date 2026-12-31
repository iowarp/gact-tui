import type { InfrastructureOperation, OperationStep, OperationStepState } from '@clio/core/v3';
import {
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  HistoryIcon,
  MinusIcon,
  CircleAlertIcon,
} from 'lucide-react';
import { Badge } from '@clio/view-kit/react/reui/badge';
import { Button } from '@clio/view-kit/react/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { Progress } from '@clio/view-kit/react/progress';
import { Spinner } from '@clio/view-kit/react/spinner';
import { useOperationStream } from '@/hooks/use-operation-stream';
import { cn } from '@clio/view-kit/react/cn';
import {
  operationProgressText,
  stepLabelText,
  stepMessageText,
} from '@/lib/infrastructure-operation-text';
import { formatElapsed } from './deploy-progress-model';
import { useNow } from '@/hooks/use-now';
import { InstallExpectation } from './install-expectation';
import type { InstallEstimate } from './install-expectation-model';
import { OperationLogTerminal } from './operation-log-terminal';
import {
  operationElapsedSeconds,
  reuseNote,
  skippedStepReason,
  stepCounter,
  stepFraction,
} from './operation-progress-model';
import { ph, plural, t } from '@lingui/core/macro';

const STEP_STATE_LABELS: Record<OperationStepState, string> = {
  pending: t`Waiting`,
  running: t`Running`,
  succeeded: t`Done`,
  reused: t`Reused`,
  skipped: t`Skipped`,
  failed: t`Failed`,
  cancelled: t`Cancelled`,
};

const OPERATION_STATE_LABELS: Record<InfrastructureOperation['state'], string> = {
  queued: t`Queued`,
  running: t`Running`,
  succeeded: t`Finished`,
  failed: t`Failed`,
  cancelled: t`Cancelled`,
};

function StepIcon({ state }: { state: OperationStepState }) {
  if (state === 'running') return <Spinner aria-hidden="true" className="size-3" />;
  if (state === 'succeeded') return <CheckIcon aria-hidden="true" className="size-3" />;
  if (state === 'reused') return <HistoryIcon aria-hidden="true" className="size-3" />;
  if (state === 'failed') return <CircleAlertIcon aria-hidden="true" className="size-3" />;
  if (state === 'cancelled') return <BanIcon aria-hidden="true" className="size-3" />;
  if (state === 'skipped') return <MinusIcon aria-hidden="true" className="size-3" />;
  return <CircleIcon aria-hidden="true" className="size-2" />;
}

/** A bar only as precise as the service measured: a fraction, or an honest "working". */
function StepBar({ step, label }: { step: OperationStep; label: string }) {
  const fraction = stepFraction(step);
  if (fraction !== undefined) {
    return (
      <Progress
        aria-label={t`${label} progress`}
        aria-valuetext={`${Math.round(fraction * 100)}%`}
        className="mt-1"
        data-determinate="true"
        value={fraction * 100}
      />
    );
  }
  return (
    <div
      aria-label={t`${label} progress`}
      aria-valuetext={t`In progress, amount unknown`}
      className="relative mt-1 h-1 w-full overflow-hidden rounded-full bg-muted"
      data-determinate="false"
      role="progressbar"
    >
      <div className="absolute inset-0 rounded-full bg-primary/40 motion-safe:animate-pulse" />
    </div>
  );
}

function stepElapsed(step: OperationStep, now: number): string | undefined {
  if (step.state === 'running' && step.started_at) {
    const started = Date.parse(step.started_at);
    if (Number.isFinite(started)) return formatElapsed(now - started);
  }
  return typeof step.elapsed_seconds === 'number'
    ? formatElapsed(step.elapsed_seconds * 1000)
    : undefined;
}

/**
 * Live progress of one long infrastructure operation: its ordered steps and
 * their states, a bar per running step (determinate only where measured),
 * elapsed time, what was reused instead of redone, and an expandable live log
 * fed by the operation's event stream (resumed with Last-Event-ID).
 */
export function OperationProgress({
  operationId,
  initial,
  title,
  fallbackProgress,
  expectation,
  onCancel,
  onReinstallFromScratch,
}: {
  operationId: string;
  /** The record already held (from the action or the inventory), shown until the stream answers. */
  initial?: InfrastructureOperation;
  title: string;
  /** The polled one-line progress, shown until (or unless) the live stream answers. */
  fallbackProgress?: string;
  /** For an install: how long to expect, shown while it runs (reuse comes from the operation). */
  expectation?: Omit<InstallEstimate, 'reused'>;
  onCancel?: () => void;
  /** Offered once the operation ended, for a fresh install that reuses nothing. */
  onReinstallFromScratch?: (finished?: InfrastructureOperation) => void;
}) {
  const stream = useOperationStream(operationId, initial);
  const operation = stream.operation ?? initial;
  const state = operation?.state ?? 'running';
  const progressText = (operation && operationProgressText(operation)) || fallbackProgress;
  const running = state === 'queued' || state === 'running';
  const now = useNow(running);
  const steps = operation?.steps ?? [];
  const reused = operation?.reused ?? [];
  const elapsed = operation ? operationElapsedSeconds(operation, now, running) : undefined;
  const currentStep = steps.find((step) => step.state === 'running');
  return (
    <section
      aria-label={title}
      className="space-y-3 rounded-lg border p-3"
      data-slot="operation-progress"
      data-state={state}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p aria-live="polite" className="min-w-0 text-sm" role="status">
            <span className="font-medium">{OPERATION_STATE_LABELS[state]}</span>
            {progressText ? (
              <>
                {' '}
                <span className="ml-1 text-muted-foreground">{progressText}</span>
              </>
            ) : null}
          </p>
          {operation?.from_scratch ? (
            <Badge size="sm" variant="outline">
              {t`From scratch`}
            </Badge>
          ) : null}
        </div>
        {elapsed !== undefined ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {t`Elapsed ${ph({ elapsed: formatElapsed(elapsed * 1000) })}`}
          </span>
        ) : null}
      </header>
      {running && expectation ? (
        <InstallExpectation {...expectation} reused={operation?.from_scratch ? [] : reused} />
      ) : null}
      {steps.length ? (
        <ol aria-label={t`Steps`} className="space-y-2">
          {steps.map((step, index) => {
            const label = stepLabelText(step);
            const message = stepMessageText(step);
            const counter = stepCounter(step.progress);
            const time = stepElapsed(step, now);
            const note =
              step.state === 'skipped'
                ? skippedStepReason(step, state)
                : [counter, message].filter(Boolean).join(', ');
            return (
              <li
                aria-label={`${label}: ${STEP_STATE_LABELS[step.state]}${
                  step.state === 'skipped' && note ? `. ${note}` : ''
                }`}
                className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-x-2"
                data-state={step.state}
                key={`${step.id}:${index}`}
              >
                <span
                  className={cn(
                    'mt-0.5 grid size-5 place-items-center rounded-full border bg-background',
                    (step.state === 'running' || step.state === 'succeeded') &&
                      'border-primary text-primary',
                    step.state === 'reused' && 'border-primary/60 text-primary',
                    step.state === 'failed' && 'border-destructive text-destructive',
                    (step.state === 'pending' || step.state === 'skipped') &&
                      'text-muted-foreground',
                  )}
                >
                  <StepIcon state={step.state} />
                </span>
                <div className="min-w-0">
                  <p
                    className={cn(
                      'text-sm',
                      (step.state === 'pending' || step.state === 'skipped') &&
                        'text-muted-foreground',
                      step.state === 'failed' && 'text-destructive',
                    )}
                  >
                    {label}{' '}
                    <span className="ml-1 text-xs text-muted-foreground">
                      {STEP_STATE_LABELS[step.state]}
                    </span>
                  </p>
                  {note ? <p className="truncate text-xs text-muted-foreground">{note}</p> : null}
                  {step.state === 'running' && running ? (
                    <StepBar label={label} step={step} />
                  ) : null}
                </div>
                <span className="text-xs tabular-nums text-muted-foreground">{time}</span>
              </li>
            );
          })}
        </ol>
      ) : running && !currentStep ? (
        <div
          aria-label={t`${title}: in progress`}
          aria-valuetext={t`In progress, amount unknown`}
          className="relative h-1 w-full overflow-hidden rounded-full bg-muted"
          data-determinate="false"
          role="progressbar"
        >
          <div className="absolute inset-0 rounded-full bg-primary/40 motion-safe:animate-pulse" />
        </div>
      ) : null}
      {reused.length ? (
        <ul aria-label={t`Reused instead of redone`} className="space-y-1">
          {reused.map((row) => (
            <li
              className="border-l-2 border-primary/50 pl-2 text-xs text-muted-foreground"
              data-slot="reuse-note"
              key={`${row.thing}:${row.identity}`}
            >
              {reuseNote(row)}
            </li>
          ))}
        </ul>
      ) : null}
      {state === 'failed' && operation?.error ? (
        <p className="text-sm text-destructive" role="alert">
          {operation.error}
        </p>
      ) : null}
      {(running && onCancel) || (!running && onReinstallFromScratch) ? (
        <div className="flex flex-wrap gap-2">
          {running && onCancel ? (
            <Button onClick={onCancel} size="sm" type="button" variant="ghost">
              {t`Cancel operation`}
            </Button>
          ) : null}
          {!running && onReinstallFromScratch ? (
            <Button
              onClick={() => onReinstallFromScratch(operation)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t`Reinstall from scratch`}
            </Button>
          ) : null}
        </div>
      ) : null}
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button
            className="group h-auto w-fit px-0 text-muted-foreground hover:text-foreground"
            size="sm"
            type="button"
            variant="link"
          >
            {stream.lines.length
              ? plural(stream.lines.length, {
                  one: 'Live log (# line)',
                  other: 'Live log (# lines)',
                })
              : t`Live log`}
            <ChevronDownIcon
              aria-hidden="true"
              className="transition-transform group-data-[state=open]:rotate-180"
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <OperationLogTerminal gap={stream.gap} label={t`${title} log`} lines={stream.lines} />
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
