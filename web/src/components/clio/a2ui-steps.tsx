import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { isClioReference } from '@clio/core/v3';
import {
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ListChecksIcon,
  SparklesIcon,
  TimerIcon,
} from 'lucide-react';
import { vocab } from '@/lib/brand-vocabulary';
import { RetryIcon } from '@/lib/icon-vocabulary';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { referenceFailure } from '@/lib/a2ui/reference-failure';
import { useA2uiReference } from '@/lib/a2ui/use-a2ui-reference';
import { useA2uiUrlGuard } from '@/lib/a2ui/url-guard';
import { useSharedNow } from '@/lib/shared-clock';
import { A2uiExternalMedia, A2uiMediaNotice } from './a2ui-media';
import type { ClioMeshViewport } from './a2ui-mesh-viewport';

// three.js loads only when a step actually shows a 3D model visual.
const LazyMeshViewport = lazy(() =>
  import('./a2ui-mesh-viewport').then((module) => ({ default: module.ClioMeshViewport })),
);
type MeshFormat = ComponentProps<typeof ClioMeshViewport>['format'];
type CameraState = NonNullable<ComponentProps<typeof ClioMeshViewport>['camera']>;
import { SurfaceFullScreenHost, useSurfaceFullScreen } from './surface-full-screen';
import { SurfaceToolbar, type SurfaceCapabilities } from './surface-toolbar';
import { plural, t, ph } from '@lingui/core/macro';
import { formatLocale } from '@/lib/locale-format';

const meshVectorSchema = z.tuple([z.number(), z.number(), z.number()]);
const meshCameraSchema = z
  .object({
    position: meshVectorSchema,
    target: meshVectorSchema,
    up: meshVectorSchema.optional(),
    fov: z.number().min(5).max(120).optional(),
    zoom: z.number().positive().optional(),
  })
  .strict();

const stepModelVisualSchema = z
  .object({
    kind: z.literal('model'),
    meshUri: z.string().min(1),
    format: z.enum(['glb', 'gltf', 'stl', 'obj', 'vtu', 'vtp', 'vtk', 'ply']).optional(),
    highlight: z.array(z.string().min(1).max(128)).max(128).optional(),
    camera: meshCameraSchema.optional(),
    assemble: z.boolean().optional(),
  })
  .strict();

const stepImageMarkSchema = z
  .object({
    shape: z.enum(['point', 'box', 'arrow']),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0).max(1).optional(),
    h: z.number().min(0).max(1).optional(),
    toX: z.number().min(0).max(1).optional(),
    toY: z.number().min(0).max(1).optional(),
    label: z.string().min(1).max(120).optional(),
  })
  .strict();

const stepImageVisualSchema = z
  .object({
    kind: z.literal('image'),
    uri: z.string().min(1),
    marks: z.array(stepImageMarkSchema).max(32).optional(),
  })
  .strict();

const stepVisualSchema = z.discriminatedUnion('kind', [
  stepModelVisualSchema,
  stepImageVisualSchema,
]);

const stepSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    detail: z.string().optional(),
    visual: stepVisualSchema.optional(),
    actor: z.enum(['person', 'agent']).optional(),
    durationSeconds: z.number().int().min(1).optional(),
    quantity: z.number().min(0).optional(),
    quantityUnit: z.string().optional(),
    quantityUnitPlural: z.string().optional(),
    warning: z.string().optional(),
  })
  .strict();
const ingredientSchema = z
  .object({
    name: z.string().min(1),
    quantity: z.number().min(0),
    unit: z.string().optional(),
    unitPlural: z.string().optional(),
    note: z.string().optional(),
  })
  .strict();
// oxlint-disable-next-line react/only-export-components
export const stepsSchema = z
  .object({
    title: z.string().min(1),
    steps: z.array(stepSchema).min(1).max(100),
    ingredients: z.array(ingredientSchema).max(100).optional(),
    scaleLabel: z.string().optional(),
    baseAmount: z.number().positive().optional(),
    progress: CommonSchemas.DynamicValue.optional(),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  })
  .strict();

type GuideProps = z.infer<typeof stepsSchema>;
type StepImageVisualProps = z.infer<typeof stepImageVisualSchema>;
type StepImageMark = z.infer<typeof stepImageMarkSchema>;
interface GuideProgress {
  completed: string[];
  deadlines: Record<string, number>;
  amount?: number;
}
const EMPTY_PROGRESS: GuideProgress = { completed: [], deadlines: {} };

function readProgress(value: unknown): GuideProgress {
  if (typeof value === 'string') {
    try {
      return readProgress(JSON.parse(value));
    } catch {
      return EMPTY_PROGRESS;
    }
  }
  if (!value || typeof value !== 'object') return EMPTY_PROGRESS;
  const raw = value as Record<string, unknown>;
  const completed = Array.isArray(raw.completed)
    ? raw.completed.filter((v): v is string => typeof v === 'string')
    : [];
  const deadlines: Record<string, number> = {};
  if (raw.deadlines && typeof raw.deadlines === 'object') {
    for (const [key, deadline] of Object.entries(raw.deadlines)) {
      if (typeof deadline === 'number' && Number.isFinite(deadline)) deadlines[key] = deadline;
    }
  }
  return { completed, deadlines, amount: typeof raw.amount === 'number' ? raw.amount : undefined };
}

function progressKey(storageId: string): string {
  return `clio:steps:${window.location.pathname}:${storageId}`;
}

function timerLabel(seconds: number): string {
  if (seconds < 60) return t`${seconds} sec timer`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return remainder === 0 ? t`${minutes} min timer` : t`${minutes} min ${remainder} sec timer`;
}

function quantityUnit(amount: number, singular?: string, plural?: string): string {
  if (!singular) return '';
  if (Math.abs(amount) === 1) return singular;
  if (plural) return plural;
  // Common recipe words read naturally without requiring a second property.
  // Explicit `unitPlural` / `quantityUnitPlural` still wins for irregular units.
  if (/^(?:g|kg|mg|µg|ml|l|oz|lb|tsp|tbsp|cm|mm|m|km|medium|small|large)$/i.test(singular)) {
    return singular;
  }
  if (singular.endsWith('s')) return singular;
  if (singular.endsWith('y')) return `${singular.slice(0, -1)}ies`;
  return `${singular}s`;
}

function stripLeadingStepNumber(title: string): string {
  const stripped = title.replace(/^\s*\d+[.):]\s+/, '');
  return stripped.length > 0 ? stripped : title;
}

function StepImageMarksOverlay({ marks }: { marks: readonly StepImageMark[] }) {
  const arrowMarkerId = useId();
  const arrows = marks
    .map((mark, index) => ({ mark, index }))
    .filter(({ mark }) => mark.shape === 'arrow' && mark.toX !== undefined && mark.toY !== undefined);

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {arrows.length > 0 ? (
        <svg className="absolute inset-0 size-full" preserveAspectRatio="none" viewBox="0 0 100 100">
          <defs>
            <marker
              id={arrowMarkerId}
              markerHeight="5"
              markerWidth="5"
              orient="auto-start-reverse"
              refX="4"
              refY="2.5"
            >
              <path d="M 0 0 L 5 2.5 L 0 5 z" fill="var(--primary)" />
            </marker>
          </defs>
          {arrows.map(({ mark, index }) => (
            <line
              key={`arrow-${index}`}
              markerEnd={`url(#${arrowMarkerId})`}
              stroke="var(--primary)"
              strokeLinecap="round"
              strokeWidth="0.9"
              x1={mark.x * 100}
              x2={(mark.toX ?? mark.x) * 100}
              y1={mark.y * 100}
              y2={(mark.toY ?? mark.y) * 100}
            />
          ))}
        </svg>
      ) : null}
      {marks.map((mark, index) => {
        const num = index + 1;
        if (mark.shape === 'box') {
          const width = Math.max(mark.w ?? 0.12, 0.02);
          const height = Math.max(mark.h ?? 0.08, 0.02);
          const labelBelow = mark.y < 0.14;
          const labelRightAligned = mark.x + width > 0.72;
          return (
            <div
              className="absolute rounded-md border-2 border-primary bg-primary/10 shadow-sm"
              key={`mark-${index}`}
              style={{
                left: `${mark.x * 100}%`,
                top: `${mark.y * 100}%`,
                width: `${width * 100}%`,
                height: `${height * 100}%`,
              }}
            >
              <span className="absolute -left-2.5 -top-2.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground shadow">
                {num}
              </span>
              {mark.label ? (
                <span
                  className={cn(
                    'absolute max-w-44 truncate whitespace-nowrap rounded bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground shadow',
                    labelBelow ? 'top-[calc(100%+6px)]' : 'bottom-[calc(100%+6px)]',
                    labelRightAligned ? 'right-0' : 'left-0',
                  )}
                >
                  {mark.label}
                </span>
              ) : null}
            </div>
          );
        }
        if (mark.shape === 'arrow') {
          const placeLeft = mark.x > 0.65 || (mark.toX !== undefined && mark.toX > mark.x);
          return (
            <div
              className="absolute size-0"
              key={`mark-${index}`}
              style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%` }}
            >
              <span className="absolute left-0 top-0 inline-flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground shadow">
                {num}
              </span>
              {mark.label ? (
                <span
                  className={cn(
                    'absolute top-0 max-w-40 -translate-y-1/2 truncate whitespace-nowrap rounded bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground shadow',
                    placeLeft ? 'right-4' : 'left-4',
                  )}
                >
                  {mark.label}
                </span>
              ) : null}
            </div>
          );
        }
        const placeLeft = mark.x > 0.65;
        return (
          <div
            className="absolute size-0"
            key={`mark-${index}`}
            style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%` }}
          >
            <span className="absolute left-0 top-0 size-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary/70 motion-safe:animate-ping" />
            <span className="absolute left-0 top-0 inline-flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-background bg-primary text-[11px] font-semibold text-primary-foreground shadow">
              {num}
            </span>
            {mark.label ? (
              <span
                className={cn(
                  'absolute top-0 max-w-44 -translate-y-1/2 truncate whitespace-nowrap rounded bg-background/95 px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm ring-1 ring-border/70',
                  placeLeft ? 'right-5' : 'left-5',
                )}
              >
                {mark.label}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function StepImageVisual({
  componentId,
  stepIndex,
  visual,
  stepTitle,
}: {
  componentId: string;
  stepIndex: number;
  visual: StepImageVisualProps;
  stepTitle: string;
}) {
  const isRef = isClioReference(visual.uri);
  const guard = useA2uiUrlGuard(componentId, `steps/${stepIndex}/visual/uri`, visual.uri);
  const resolved = useA2uiReference(visual.uri, { enabled: isRef && guard.ok });
  const [failedSrc, setFailedSrc] = useState<string | undefined>();

  if (!guard.ok) {
    return (
      <A2uiMediaNotice failure={{ code: 'url_blocked', message: guard.message }} kind="image" />
    );
  }
  if (!isRef) {
    return <A2uiExternalMedia kind="image" url={visual.uri} />;
  }
  const src = resolved.objectUrl;
  const failure =
    resolved.failure ??
    (failedSrc && src && failedSrc === src ? referenceFailure('undisplayable') : undefined);
  if (failure) {
    return <A2uiMediaNotice failure={failure} kind="image" />;
  }
  if (resolved.pending || !src) {
    return <Skeleton className="h-64 w-full rounded-lg" />;
  }

  return (
    <div
      className="flex w-full justify-center overflow-hidden rounded-lg border border-border/70 bg-muted/20"
      data-slot="a2ui-steps-image-visual"
    >
      <div className="relative inline-block max-w-full">
        <img
          alt={stepTitle}
          className="block max-h-[26rem] w-auto max-w-full"
          decoding="async"
          onError={() => setFailedSrc(src)}
          src={src}
        />
        {visual.marks?.length ? <StepImageMarksOverlay marks={visual.marks} /> : null}
      </div>
    </div>
  );
}

/** Visual walkthrough guide ("A, then B, then C") with persisted progress. */
export function ClioSteps({
  title,
  steps,
  ingredients = [],
  scaleLabel = t`Amount`,
  baseAmount = 1,
  progress,
  setProgress,
  componentId = 'clio.steps.v1',
  storageId,
}: GuideProps & {
  componentId?: string;
  storageId: string;
  setProgress?: (value: string) => void;
}) {
  const [local, setLocal] = useState<GuideProgress>(() => {
    if (progress) return readProgress(progress);
    try {
      return readProgress(JSON.parse(sessionStorage.getItem(progressKey(storageId)) ?? 'null'));
    } catch {
      return EMPTY_PROGRESS;
    }
  });
  const [activeIndex, setActiveIndex] = useState(() => {
    const firstIncomplete = steps.findIndex((step) => !local.completed.includes(step.id));
    return firstIncomplete >= 0 ? firstIncomplete : 0;
  });
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const [persistedCamera, setPersistedCamera] = useState<CameraState | undefined>();

  // A click starts a timer between clock ticks; read it from that instant.
  const [startedAt, setStartedAt] = useState(0);
  const clockNow = useSharedNow(Object.keys(local.deadlines).length > 0);
  const now = Math.max(clockNow, startedAt);
  const [fullscreen, setFullscreen] = useSurfaceFullScreen();

  useEffect(() => {
    // The producer's bound progress can arrive after the guide first mounts.
    // oxlint-disable-next-line react/set-state-in-effect
    if (progress) setLocal(readProgress(progress));
  }, [progress]);

  const safeIndex = Math.min(Math.max(0, activeIndex), Math.max(0, steps.length - 1));
  const currentStep = steps[safeIndex]!;

  const write = (next: GuideProgress) => {
    setLocal(next);
    try {
      sessionStorage.setItem(progressKey(storageId), JSON.stringify(next));
    } catch {
      /* data-model binding remains authoritative */
    }
    setProgress?.(JSON.stringify(next));
  };

  const goTo = useCallback(
    (index: number) => {
      setActiveIndex(Math.min(Math.max(0, index), steps.length - 1));
    },
    [steps.length],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'CANVAS' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goTo(safeIndex - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goTo(safeIndex + 1);
      }
    },
    [goTo, safeIndex],
  );

  const amount = local.amount ?? baseAmount;
  const completedCount = useMemo(
    () => steps.filter((step) => local.completed.includes(step.id)).length,
    [steps, local.completed],
  );
  const isCompleted = local.completed.includes(currentStep.id);
  const isAgentStep = currentStep.actor === 'agent';
  const deadline = local.deadlines[currentStep.id];
  const remaining =
    deadline === undefined ? undefined : Math.max(0, Math.ceil((deadline - now) / 1000));
  const progressPct = Math.round(((safeIndex + 1) / steps.length) * 100);
  const stepNumber = safeIndex + 1;
  const totalSteps = steps.length;

  const capabilities: SurfaceCapabilities = {
    fullScreen: { isOpen: fullscreen, onToggle: () => setFullscreen(!fullscreen) },
  };

  return (
    <SurfaceFullScreenHost
      fullscreen={fullscreen}
      headerExtra={<SurfaceToolbar capabilities={capabilities} floating={false} />}
      onOpenChange={setFullscreen}
      title={title}
    >
      <section
        aria-label={title}
        className={cn(
          'group relative space-y-4 rounded-xl border border-border/70 px-4 py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          fullscreen && 'mx-auto w-full max-w-4xl border-0',
        )}
        data-slot="a2ui-steps"
        onKeyDown={handleKeyDown}
        tabIndex={0}
      >
        {/* Header + progress */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className={cn('text-base font-semibold', fullscreen && 'sr-only')}>{title}</h3>
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span>{t`Step ${stepNumber} of ${totalSteps}`}</span>
                <span>
                  {plural(totalSteps, {
                    one: `${completedCount}/# step complete`,
                    other: `${completedCount}/# steps complete`,
                  })}
                </span>
              </p>
            </div>
            <div className="ms-auto flex items-center gap-2">
              {ingredients.length > 0 || steps.some((step) => step.quantity !== undefined) ? (
                <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
                  {scaleLabel}
                  <Input
                    aria-label={scaleLabel}
                    className="h-8 w-20 shrink-0"
                    min="0.01"
                    onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value) && value > 0) write({ ...local, amount: value });
                    }}
                    step="any"
                    type="number"
                    value={amount}
                  />
                </label>
              ) : null}
              {!fullscreen ? <SurfaceToolbar capabilities={capabilities} floating={false} /> : null}
            </div>
          </div>

          <div
            aria-label={t`Step ${stepNumber} of ${totalSteps}`}
            aria-valuemax={totalSteps}
            aria-valuemin={1}
            aria-valuenow={stepNumber}
            className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Hero visual for the current step */}
        {currentStep.visual?.kind === 'model' ? (
          <div className="relative" data-slot="a2ui-steps-model-visual">
            <Suspense
              fallback={<Skeleton aria-busy="true" className="h-80 rounded-lg" />}
            >
              <LazyMeshViewport
                assemble={currentStep.visual.assemble}
                assembleReplayKey={replayKey}
                camera={currentStep.visual.camera ?? persistedCamera}
                format={currentStep.visual.format as MeshFormat | undefined}
                height={fullscreen ? 460 : 360}
                highlight={currentStep.visual.highlight}
                meshUri={currentStep.visual.meshUri}
                setCamera={setPersistedCamera}
                title={currentStep.title}
              />
            </Suspense>
            {currentStep.visual.assemble ? (
              <div className="mt-2 flex items-center justify-end">
                <Button
                  data-slot="a2ui-steps-replay"
                  onClick={() => setReplayKey((k) => k + 1)}
                  size="xs"
                  type="button"
                  variant="outline"
                >
                  <RetryIcon aria-hidden="true" className="size-3.5" />
                  {t`Replay assembly`}
                </Button>
              </div>
            ) : null}
          </div>
        ) : currentStep.visual?.kind === 'image' ? (
          <StepImageVisual
            componentId={componentId}
            stepIndex={safeIndex}
            stepTitle={stripLeadingStepNumber(currentStep.title)}
            visual={currentStep.visual}
          />
        ) : null}

        {/* Current step text & action */}
        <div
          className="space-y-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3.5"
          data-slot="a2ui-steps-current"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold tabular-nums text-primary">
                  {stepNumber}
                </span>
                <h4 className="text-sm font-semibold text-foreground">
                  {stripLeadingStepNumber(currentStep.title)}
                </h4>
                {currentStep.quantity !== undefined ? (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {new Intl.NumberFormat(formatLocale(), {
                      maximumFractionDigits: 3,
                    }).format((currentStep.quantity * amount) / baseAmount)}{' '}
                    {quantityUnit(
                      (currentStep.quantity * amount) / baseAmount,
                      currentStep.quantityUnit,
                      currentStep.quantityUnitPlural,
                    )}
                  </span>
                ) : null}
              </div>
              {currentStep.detail ? (
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {currentStep.detail}
                </p>
              ) : null}
              {currentStep.warning ? (
                <p className="mt-2 text-xs font-medium text-warning-foreground">
                  {currentStep.warning}
                </p>
              ) : null}
            </div>

            <div className="shrink-0">
              {isAgentStep ? (
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
                    isCompleted
                      ? 'border-success/30 bg-success/10 text-success-foreground dark:text-success'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  {isCompleted ? (
                    <CheckCircle2Icon aria-hidden="true" className="size-3.5" />
                  ) : (
                    <SparklesIcon aria-hidden="true" className="size-3.5" />
                  )}
                  {isCompleted ? t`Done by ${ph({ agent: vocab.agent })}` : t`${ph({ agent: vocab.agent })} step`}
                </span>
              ) : (
                <Button
                  aria-pressed={isCompleted}
                  data-slot="a2ui-steps-confirm"
                  onClick={() => {
                    const nextCompleted = isCompleted
                      ? local.completed.filter((id) => id !== currentStep.id)
                      : [...new Set([...local.completed, currentStep.id])];
                    write({ ...local, completed: nextCompleted });
                    if (!isCompleted && safeIndex < steps.length - 1) {
                      goTo(safeIndex + 1);
                    }
                  }}
                  size="sm"
                  type="button"
                  variant={isCompleted ? 'secondary' : 'default'}
                >
                  {isCompleted ? <CheckIcon aria-hidden="true" className="size-4" /> : null}
                  {isCompleted ? t`Done` : t`I did this`}
                </Button>
              )}
            </div>
          </div>

          {currentStep.durationSeconds ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-2.5 text-xs">
              <TimerIcon aria-hidden="true" className="size-3.5" />
              <span aria-live={remaining === 0 ? 'polite' : 'off'}>
                {remaining === undefined
                  ? timerLabel(currentStep.durationSeconds)
                  : remaining === 0
                    ? t`Timer finished`
                    : t`${ph({ time: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` })} left`}
              </span>
              <Button
                onClick={() => {
                  const started = Date.now();
                  setStartedAt(started);
                  write({
                    ...local,
                    deadlines: {
                      ...local.deadlines,
                      [currentStep.id]: started + currentStep.durationSeconds! * 1000,
                    },
                  });
                }}
                size="xs"
                type="button"
                variant="secondary"
              >
                {remaining === undefined ? t`Start` : t`Restart`}
              </Button>
              {remaining !== undefined ? (
                <Button
                  aria-label={t`Clear timer for ${ph({ title: currentStep.title })}`}
                  onClick={() => {
                    const deadlines = { ...local.deadlines };
                    delete deadlines[currentStep.id];
                    write({ ...local, deadlines });
                  }}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <RetryIcon aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Walkthrough navigation + collapsible overview toggle */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <Button
              disabled={safeIndex === 0}
              onClick={() => goTo(safeIndex - 1)}
              size="sm"
              type="button"
              variant="outline"
            >
              <ChevronLeftIcon aria-hidden="true" className="size-4" />
              {t`Back`}
            </Button>
            <Button
              disabled={safeIndex >= steps.length - 1}
              onClick={() => goTo(safeIndex + 1)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t`Next`}
              <ChevronRightIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>

          <Button
            aria-expanded={overviewOpen}
            data-slot="a2ui-steps-overview-toggle"
            onClick={() => setOverviewOpen((open) => !open)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <ListChecksIcon aria-hidden="true" className="size-4" />
            {t`All steps`}
            {overviewOpen ? (
              <ChevronUpIcon aria-hidden="true" className="size-4" />
            ) : (
              <ChevronDownIcon aria-hidden="true" className="size-4" />
            )}
          </Button>
        </div>

        {/* Collapsible overview list */}
        {overviewOpen ? (
          <ol
            className="space-y-1 border-t border-border/60 pt-3"
            data-slot="a2ui-steps-overview"
          >
            {steps.map((step, index) => {
              const done = local.completed.includes(step.id);
              const isCurrent = index === safeIndex;
              const statusLabel = done
                ? t`Done`
                : isCurrent
                  ? t`Current`
                  : step.actor === 'agent'
                    ? vocab.agent
                    : t`Up next`;
              return (
                <li key={step.id}>
                  <button
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                      isCurrent
                        ? 'bg-primary/10 font-medium text-foreground'
                        : 'hover:bg-muted/50 text-foreground/90',
                    )}
                    onClick={() => goTo(index)}
                    type="button"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs tabular-nums',
                          done
                            ? 'bg-success/15 text-success-foreground dark:text-success'
                            : isCurrent
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {done ? <CheckIcon aria-hidden="true" className="size-3" /> : index + 1}
                      </span>
                      <span className={cn('truncate', done && 'text-muted-foreground line-through')}>
                        {stripLeadingStepNumber(step.title)}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{statusLabel}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : null}

        {/* Optional ingredients list (preserved when present) */}
        {ingredients.length > 0 ? (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t`Ingredients`}
            </h4>
            <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {ingredients.map((ingredient, index) => {
                const scaled = (ingredient.quantity * amount) / baseAmount;
                const unit = quantityUnit(scaled, ingredient.unit, ingredient.unitPlural);
                return (
                  <li
                    className="flex min-w-0 items-baseline justify-between gap-3 text-sm"
                    key={`${ingredient.name}-${index}`}
                  >
                    <span className="min-w-0">
                      {ingredient.name}
                      {ingredient.note ? (
                        <span className="text-muted-foreground">, {ingredient.note}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {new Intl.NumberFormat(formatLocale(), { maximumFractionDigits: 3 }).format(
                        scaled,
                      )}{' '}
                      {unit}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </section>
    </SurfaceFullScreenHost>
  );
}

// oxlint-disable-next-line react/only-export-components
export const ClioStepsCatalogComponent = createComponentImplementation(
  { name: 'clio.steps.v1', schema: stepsSchema },
  ({ props, context }) => (
    <ClioSteps
      {...props}
      componentId={context.componentModel.id}
      storageId={`${context.componentModel.id}:${props.title}:${props.steps.map((step) => step.id).join(',')}`}
      setProgress={props.setProgress as ((value: string) => void) | undefined}
    />
  ),
);
