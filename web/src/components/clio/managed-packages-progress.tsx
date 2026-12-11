import type { ServiceIntegrationHealth } from '@clio/core/v3';
import {
  type PackagePreparation,
  preparationFromHealth,
} from '@/lib/managed-packages-preparation';
import { useNow } from '@/hooks/use-now';
import { formatDuration } from '@/lib/format';
import { cn } from '@/lib/utils';
import { RingSpinner } from './primitives/ring-spinner';
import { StateView } from './primitives/state-view';
import { StepList, type StepListStep } from './primitives/step-list';
import { TechnicalDetails } from './technical-details';
import { t, ph } from '@lingui/core/macro';

const STEP_STATE: Record<PackagePreparation['components'][number]['status'], StepListStep['state']> =
  {
    pending: 'todo',
    preparing: 'current',
    ready: 'done',
    skipped: 'done',
  };

/** "2 of 5 ready, 34s so far": how far the preparation has got, as one plain line. */
function usePreparationProgressLine(preparation: PackagePreparation): string | undefined {
  const now = useNow(preparation.state === 'preparing' && preparation.startedAt !== undefined);
  const elapsed =
    preparation.startedAt === undefined
      ? undefined
      : formatDuration(Math.max(0, now - preparation.startedAt), 'short');
  const { completed, total } = preparation;
  const counted = completed !== undefined && total !== undefined && total > 0;
  if (counted && elapsed !== undefined) return t`${completed} of ${ph({ total })} ready, ${elapsed} so far`;
  if (counted) return t`${completed} of ${ph({ total })} ready`;
  return elapsed === undefined ? undefined : t`${elapsed} so far`;
}

/** A health row's one-line progress while Office prepares, else its fallback. */
export function PreparationProgressLine({
  integration,
  fallback,
}: {
  integration: ServiceIntegrationHealth;
  fallback?: string;
}) {
  const preparation = preparationFromHealth(integration);
  if (preparation?.state !== 'preparing') return fallback ? <>{fallback}</> : null;
  return <PreparingLine preparation={preparation} />;
}

function PreparingLine({ preparation }: { preparation: PackagePreparation }) {
  const progress = usePreparationProgressLine(preparation);
  return <span className="tabular-nums">{progress ?? preparation.step}</span>;
}

/**
 * A health row's opened progress while Office prepares: the step, how far (unless the
 * row beside it already says so) and the parts.
 */
export function PreparationProgress({
  integration,
  withProgress = false,
  className,
}: {
  integration: ServiceIntegrationHealth;
  withProgress?: boolean;
  className?: string;
}) {
  const preparation = preparationFromHealth(integration);
  if (preparation?.state !== 'preparing') return null;
  return (
    <div className={cn('grid min-w-0 gap-1.5', className)}>
      <p className="text-foreground/90">{preparation.step}</p>
      {withProgress ? <PreparingProgress preparation={preparation} /> : null}
      <PreparationComponents preparation={preparation} />
    </div>
  );
}

function PreparingProgress({ preparation }: { preparation: PackagePreparation }) {
  const progress = usePreparationProgressLine(preparation);
  return progress ? (
    <p className="text-meta text-muted-foreground tabular-nums">{progress}</p>
  ) : null;
}

/**
 * The parts Office preparation sets up, each with its state in words. `fit` hides
 * the list where it would crowd a narrow or short viewer; the step line stays.
 */
export function PreparationComponents({
  preparation,
  fit = false,
  className,
}: {
  preparation: PackagePreparation;
  fit?: boolean;
  className?: string;
}) {
  if (!preparation.components.length) return null;
  const steps = preparation.components.map(
    (part): StepListStep => ({
      id: part.key,
      label: part.label,
      state: preparation.state === 'preparing' ? STEP_STATE[part.status] : failedState(part),
    }),
  );
  return (
    <StepList
      className={cn(fit && '[@media(max-height:34rem)]:hidden', className)}
      label={t`Parts being set up`}
      steps={steps}
    />
  );
}

function failedState(part: PackagePreparation['components'][number]): StepListStep['state'] {
  if (part.status === 'ready' || part.status === 'skipped') return 'done';
  return part.status === 'preparing' ? 'failed' : 'todo';
}

/**
 * A document viewer's body while Office prepares in the background: a calm wait with
 * the current step, how far it has got and its parts. When the preparation failed or
 * stopped: the service's plain reason, what to do and a way to try again.
 */
export function OfficePreparationState({
  preparation,
  onRetry,
}: {
  preparation: PackagePreparation;
  onRetry: () => void;
}) {
  const progress = usePreparationProgressLine(preparation);
  if (preparation.state !== 'preparing')
    return (
      <StateView
        action={{ label: t`Retry`, onClick: onRetry }}
        detail={preparation.summary}
        kind="error"
        size="viewer"
        title={preparation.step}
      >
        {preparation.nextAction ? (
          <p className="max-w-[min(100%,22rem)] text-meta leading-normal text-balance text-foreground/90">
            {preparation.nextAction}
          </p>
        ) : null}
        {preparation.technical ? (
          <TechnicalDetails
            className="flex max-w-[min(100%,28rem)] flex-col items-center text-meta"
            contentClassName="mt-1.5 max-h-40 overflow-auto rounded-md bg-muted/60 p-2 text-left font-mono text-caption break-all whitespace-pre-wrap text-muted-foreground"
            title={t`Technical details`}
          >
            {preparation.technical}
          </TechnicalDetails>
        ) : null}
      </StateView>
    );
  return (
    <StateView
      detail={t`This happens once. The preview opens by itself when Office is ready.`}
      glyph={<RingSpinner className="size-[22px] border-[2.5px]" />}
      kind="unavailable"
      size="viewer"
      title={t`Office is getting ready`}
    >
      <div aria-live="off" className="flex max-w-full flex-col items-center gap-1">
        <p className="max-w-[min(100%,22rem)] text-meta text-balance text-foreground/90">
          {preparation.step}
        </p>
        {progress ? (
          <p className="text-caption text-muted-foreground tabular-nums">{progress}</p>
        ) : null}
      </div>
      <PreparationComponents
        className="mt-1 w-auto max-w-full min-w-[11rem] text-left"
        fit
        preparation={preparation}
      />
    </StateView>
  );
}
