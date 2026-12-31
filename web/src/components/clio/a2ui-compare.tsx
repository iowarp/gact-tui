import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { isClioReference } from '@clio/core/v3';
import { ChevronsLeftRightIcon, ChevronsUpDownIcon } from 'lucide-react';
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { z } from 'zod';
import { Skeleton } from '@clio/view-kit/react/skeleton';
import { cn } from '@clio/view-kit/react/cn';
import { referenceFailure } from '@/lib/a2ui/reference-failure';
import { useA2uiReference } from '@/lib/a2ui/use-a2ui-reference';
import { useA2uiUrlGuard } from '@/lib/a2ui/url-guard';
import { a2uiAccessibilityLabel } from './a2ui-accessibility';
import { A2uiExternalMedia, A2uiMediaNotice } from './a2ui-media';
import { LoadingFeedback } from './loading-feedback';
import { SurfaceFullScreenHost, useSurfaceFullScreen } from './surface-full-screen';
import { SurfaceToolbar, type SurfaceCapabilities } from './surface-toolbar';
import { t } from '@lingui/core/macro';

// oxlint-disable-next-line react/only-export-components
export const compareSchema = z
  .object({
    before: CommonSchemas.DynamicString.describe(
      // i18n-ignore: agent-facing A2UI schema description
      'Artifact or workspace file URI for the before image.',
    ),
    after: CommonSchemas.DynamicString.describe(
      // i18n-ignore: agent-facing A2UI schema description
      'Artifact or workspace file URI for the after image.',
    ),
    beforeLabel: CommonSchemas.DynamicString.optional().describe(
      // i18n-ignore: agent-facing A2UI schema description
      'Short label for the before image (defaults to "Before").',
    ),
    afterLabel: CommonSchemas.DynamicString.optional().describe(
      // i18n-ignore: agent-facing A2UI schema description
      'Short label for the after image (defaults to "After").',
    ),
    title: CommonSchemas.DynamicString.optional().describe(
      // i18n-ignore: agent-facing A2UI schema description
      'Optional heading describing what changed between the two images.',
    ),
    caption: CommonSchemas.DynamicString.optional().describe(
      // i18n-ignore: agent-facing A2UI schema description
      'Optional note shown below the comparison.',
    ),
    initialPosition: z
      .number()
      .min(0)
      .max(100)
      .optional()
      // i18n-ignore: agent-facing A2UI schema description
      .describe('Starting divider position as a percentage from 0 to 100 (default 50).'),
    orientation: z
      .enum(['horizontal', 'vertical'])
      .optional()
      // i18n-ignore: agent-facing A2UI schema description
      .describe('Split direction: "horizontal" (left/right, default) or "vertical" (top/bottom).'),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  })
  .strict()
  .describe(
    // i18n-ignore: agent-facing A2UI schema description
    'Interactive before/after image comparison with a draggable split divider and keyboard slider. Use for website redesigns, UI changes, visual diffs, or any before-and-after image pair.',
  );

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, value));
}

export interface CompareViewProps {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel: string;
  afterLabel: string;
  title?: string;
  caption?: string;
  initialPosition?: number;
  orientation?: 'horizontal' | 'vertical';
  accessibilityLabel?: string;
  onImageError?: (side: 'before' | 'after') => void;
  fullscreen?: boolean;
}

export function CompareImageStage({
  beforeSrc,
  afterSrc,
  beforeLabel,
  afterLabel,
  title,
  caption,
  initialPosition = 50,
  orientation = 'horizontal',
  accessibilityLabel,
  onImageError,
  fullscreen = false,
}: CompareViewProps) {
  const [position, setPosition] = useState(() => clampPercent(initialPosition));
  const [dragging, setDragging] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<number>(16 / 10);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const horizontal = orientation === 'horizontal';

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (horizontal) {
        if (rect.width <= 0) return;
        setPosition(clampPercent(((clientX - rect.left) / rect.width) * 100));
      } else {
        if (rect.height <= 0) return;
        setPosition(clampPercent(((clientY - rect.top) / rect.height) * 100));
      }
    },
    [horizontal],
  );

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    updateFromPointer(event.clientX, event.clientY);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateFromPointer(event.clientX, event.clientY);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 2;
    let next: number | undefined;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        next = position - step;
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        next = position + step;
        break;
      case 'PageDown':
        next = position - 10;
        break;
      case 'PageUp':
        next = position + 10;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = 100;
        break;
      default:
        return;
    }
    event.preventDefault();
    setPosition(clampPercent(next));
  };

  const rounded = Math.round(position);
  const afterRounded = 100 - rounded;
  const sliderLabel =
    accessibilityLabel ??
    (title ? t`${title}: ${beforeLabel} vs ${afterLabel}` : t`Compare ${beforeLabel} and ${afterLabel}`);
  const sliderValueText = t`${rounded}% ${beforeLabel}, ${afterRounded}% ${afterLabel}`;
  const clipPath = horizontal
    ? `inset(0 ${100 - position}% 0 0)`
    : `inset(0 0 ${100 - position}% 0)`;

  return (
    <figure
      className={cn(
        'flex w-full flex-col gap-2',
        fullscreen && 'h-full min-h-0 justify-center',
      )}
      data-slot="a2ui-compare"
      data-position={rounded}
    >
      {title && !fullscreen ? (
        <div className="flex items-center justify-between gap-2 pr-10">
          <h4 className="text-sm font-medium text-foreground">{title}</h4>
        </div>
      ) : null}
      <div
        ref={stageRef}
        className={cn(
          'relative mx-auto overflow-hidden rounded-lg border border-border/70 bg-muted/30 select-none touch-none',
          horizontal ? 'cursor-ew-resize' : 'cursor-ns-resize',
          fullscreen
            ? 'h-full max-h-[82vh] w-full max-w-full'
            : 'w-full max-h-[min(480px,58vh)]',
        )}
        data-slot="a2ui-compare-stage"
        onPointerCancel={onPointerUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ aspectRatio: String(aspectRatio) }}
      >
        <img
          alt={afterLabel}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
          draggable={false}
          onDragStart={(event) => event.preventDefault()}
          onError={() => onImageError?.('after')}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) {
              setAspectRatio(naturalWidth / naturalHeight);
            }
          }}
          src={afterSrc}
        />
        <img
          alt={beforeLabel}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
          draggable={false}
          onDragStart={(event) => event.preventDefault()}
          onError={() => onImageError?.('before')}
          src={beforeSrc}
          style={{ clipPath }}
        />

        {/* Corner labels */}
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-2.5 left-2.5 rounded-md border border-border/60 bg-background/85 px-2 py-0.5 text-xs font-medium text-foreground shadow-xs backdrop-blur-sm transition-opacity',
            rounded < 10 && 'opacity-0',
          )}
          data-slot="a2ui-compare-before-label"
        >
          {beforeLabel}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute rounded-md border border-border/60 bg-background/85 px-2 py-0.5 text-xs font-medium text-foreground shadow-xs backdrop-blur-sm transition-opacity',
            horizontal ? 'top-2.5 right-2.5' : 'bottom-2.5 left-2.5',
            rounded > 90 && 'opacity-0',
          )}
          data-slot="a2ui-compare-after-label"
        >
          {afterLabel}
        </span>

        {/* Divider rail */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute bg-media-foreground/95 shadow-[0_0_0_1px_color-mix(in_oklab,var(--media-backdrop)_40%,transparent)]',
            horizontal ? 'inset-y-0 w-0.5 -translate-x-1/2' : 'inset-x-0 h-0.5 -translate-y-1/2',
          )}
          style={horizontal ? { left: `${position}%` } : { top: `${position}%` }}
        />

        {/* Keyboard-accessible drag handle */}
        <div
          aria-label={sliderLabel}
          aria-orientation={orientation}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={rounded}
          aria-valuetext={sliderValueText}
          className={cn(
            'absolute flex size-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border/80 bg-background/95 text-foreground shadow-md outline-none transition-transform',
            'hover:scale-105 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background',
            dragging && 'scale-105 ring-2 ring-primary',
          )}
          data-slot="a2ui-compare-handle"
          onKeyDown={onKeyDown}
          role="slider"
          style={
            horizontal
              ? { left: `${position}%`, top: '50%' }
              : { left: '50%', top: `${position}%` }
          }
          tabIndex={0}
        >
          {horizontal ? (
            <ChevronsLeftRightIcon aria-hidden="true" className="size-4" />
          ) : (
            <ChevronsUpDownIcon aria-hidden="true" className="size-4" />
          )}
        </div>
      </div>
      {caption ? (
        <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>
      ) : null}
    </figure>
  );
}

function ReferenceCompare({
  beforeUrl,
  afterUrl,
  beforeLabel,
  afterLabel,
  title,
  caption,
  initialPosition,
  orientation,
  accessibilityLabel,
}: {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel: string;
  afterLabel: string;
  title?: string;
  caption?: string;
  initialPosition?: number;
  orientation?: 'horizontal' | 'vertical';
  accessibilityLabel?: string;
}) {
  const beforeState = useA2uiReference(beforeUrl);
  const afterState = useA2uiReference(afterUrl);
  const [failedUrl, setFailedUrl] = useState<string>();
  const [fullscreen, setFullscreen] = useSurfaceFullScreen();

  const failure =
    beforeState.failure ??
    afterState.failure ??
    (failedUrl && (failedUrl === beforeState.objectUrl || failedUrl === afterState.objectUrl)
      ? referenceFailure('undisplayable')
      : undefined);

  if (failure) {
    return <A2uiMediaNotice failure={failure} kind="image" />;
  }

  if (beforeState.pending || afterState.pending || !beforeState.objectUrl || !afterState.objectUrl) {
    return (
      <div className="rounded-md border bg-muted/20 p-3" data-slot="a2ui-compare-loading">
        <LoadingFeedback label={t`Loading comparison images…`} variant="skeleton">
          <Skeleton className="aspect-video w-full" />
        </LoadingFeedback>
      </div>
    );
  }

  const capabilities: SurfaceCapabilities = {
    fullScreen: { isOpen: fullscreen, onToggle: () => setFullscreen(!fullscreen) },
  };
  const displayTitle = title ?? t`${beforeLabel} vs ${afterLabel}`;

  const renderStage = (isFullscreen: boolean) => (
    <CompareImageStage
      accessibilityLabel={accessibilityLabel}
      afterLabel={afterLabel}
      afterSrc={afterState.objectUrl!}
      beforeLabel={beforeLabel}
      beforeSrc={beforeState.objectUrl!}
      caption={caption}
      fullscreen={isFullscreen}
      initialPosition={initialPosition}
      onImageError={(side) =>
        setFailedUrl(side === 'before' ? beforeState.objectUrl : afterState.objectUrl)
      }
      orientation={orientation}
      title={title}
    />
  );

  return (
    <div className="group relative w-full" data-slot="a2ui-compare-host">
      <SurfaceToolbar capabilities={capabilities} />
      <SurfaceFullScreenHost
        fullscreen={fullscreen}
        headerExtra={<SurfaceToolbar capabilities={capabilities} floating={false} />}
        layout="media"
        onOpenChange={setFullscreen}
        title={displayTitle}
      >
        {renderStage(fullscreen)}
      </SurfaceFullScreenHost>
    </div>
  );
}

const ClioCompareApi = {
  name: 'clio.compare.v1',
  schema: compareSchema,
} as const;

// oxlint-disable-next-line react/only-export-components
export const ClioCompareCatalogComponent = createComponentImplementation(
  ClioCompareApi,
  ({ props, context }) => {
    const beforeUrl = typeof props.before === 'string' ? props.before : '';
    const afterUrl = typeof props.after === 'string' ? props.after : '';
    const beforeGuard = useA2uiUrlGuard(context.componentModel.id, 'before', beforeUrl);
    const afterGuard = useA2uiUrlGuard(context.componentModel.id, 'after', afterUrl);

    if (!beforeGuard.ok) {
      return (
        <A2uiMediaNotice
          failure={{ code: 'url_blocked', message: beforeGuard.message }}
          kind="image"
          title={t`Image blocked`}
        />
      );
    }
    if (!afterGuard.ok) {
      return (
        <A2uiMediaNotice
          failure={{ code: 'url_blocked', message: afterGuard.message }}
          kind="image"
          title={t`Image blocked`}
        />
      );
    }
    if (!isClioReference(beforeUrl)) {
      return <A2uiExternalMedia kind="image" url={beforeUrl} />;
    }
    if (!isClioReference(afterUrl)) {
      return <A2uiExternalMedia kind="image" url={afterUrl} />;
    }

    const beforeLabel =
      typeof props.beforeLabel === 'string' && props.beforeLabel.trim().length > 0
        ? props.beforeLabel
        : t`Before`;
    const afterLabel =
      typeof props.afterLabel === 'string' && props.afterLabel.trim().length > 0
        ? props.afterLabel
        : t`After`;
    const title = typeof props.title === 'string' ? props.title : undefined;
    const caption = typeof props.caption === 'string' ? props.caption : undefined;
    const orientation = props.orientation === 'vertical' ? 'vertical' : 'horizontal';

    return (
      <div
        className="w-full min-w-0"
        style={typeof props.weight === 'number' ? { flex: props.weight, minWidth: 0 } : undefined}
      >
        <ReferenceCompare
          accessibilityLabel={a2uiAccessibilityLabel(props.accessibility)}
          afterLabel={afterLabel}
          afterUrl={afterUrl}
          beforeLabel={beforeLabel}
          beforeUrl={beforeUrl}
          caption={caption}
          initialPosition={typeof props.initialPosition === 'number' ? props.initialPosition : 50}
          orientation={orientation}
          title={title}
        />
      </div>
    );
  },
);
