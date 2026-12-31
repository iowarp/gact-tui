import {
  CommonSchemas,
  ImageApi,
  VideoApi,
  AudioPlayerApi,
  childList,
  componentId,
} from '@a2ui/web_core/v0_9';
import type { ResolvedChildRef } from '@a2ui/web_core/v0_9';
import {
  Divider,
  List,
  Modal,
  Slider,
  createComponentImplementation,
  type ReactComponentImplementation,
} from '@a2ui/react/v0_9';
import { GitCompareArrowsIcon, ShieldAlertIcon } from 'lucide-react';
import { lazy, Suspense, type CSSProperties } from 'react';
import { z } from 'zod';
import { ClioDateTimeInput } from './a2ui-date-time-input.js';
import { ClioA2UIButton } from './a2ui-button.js';
import { ClioCard, ClioColumn, ClioRow } from './a2ui-layout.js';
import { ClioCheckBox } from './a2ui-checkbox.js';
import { ClioTextField } from './a2ui-text-field.js';
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle,
} from '../react/confirmation.js';
import { Alert, AlertDescription, AlertTitle } from '../react/alert.js';
import { Button } from '../react/button.js';
import { Progress } from '../react/progress.js';
import {
  a2uiAccessibilityLabel,
  a2uiAccessibilityProps,
  type A2UIAccessibility,
} from './a2ui-accessibility.js';
import { ClioArtifactCatalogComponent } from './a2ui-artifact.js';
import { A2uiMedia } from './a2ui-media.js';
import { ClioChoicePicker } from './a2ui-choice-picker.js';
import { refinedStrictObject } from './a2ui-refined-schema.js';
import { ClioChartCatalogComponent } from './a2ui-chart-catalog.js';
import { ClioDataTableCatalogComponent } from './a2ui-data-table-catalog.js';
import { ClioMapCatalogComponent } from './a2ui-map-catalog.js';
import { ClioTabs } from './a2ui-tabs.js';
import { ClioCarousel } from './a2ui-carousel.js';
import { ClioMessageDraftCatalogComponent } from './a2ui-message-draft.js';
import { ClioWeatherCatalogComponent } from './a2ui-weather.js';
import { ClioStepsCatalogComponent } from './a2ui-steps.js';
import { ClioCompareCatalogComponent } from './a2ui-compare.js';
import { ClioChoiceTableCatalogComponent } from './a2ui-choice-table.js';
import { ClioDialogCatalogComponent } from './a2ui-dialog.js';
import { ClioFactGroupsCatalogComponent } from './a2ui-fact-groups.js';
import { ClioMarkdownCatalogComponent } from './a2ui-markdown.js';
import { ClioPickerCatalogComponent } from './a2ui-picker.js';
import { ClioStepListCatalogComponent } from './a2ui-step-list.js';
import { ClioMermaidCatalogComponent } from './a2ui-mermaid-catalog.js';
import { ClioMeshViewportCatalogComponent } from './a2ui-mesh-viewport-catalog.js';
import { ClioRasterViewportCatalogComponent } from './a2ui-raster-viewport-catalog.js';
import { ClioLayeredMapCatalogComponent } from './a2ui-layered-map-catalog.js';
import { ClioSectionCatalogComponent } from './a2ui-section-catalog.js';
import { ClioProfileStackCatalogComponent } from './a2ui-profile-stack-catalog.js';
import { ClioSliderCatalogComponent } from './a2ui-slider-catalog.js';
import { ClioTimeSeriesFallbackCatalogComponent } from './a2ui-time-series-fallback.js';
import { ClioWorkflowCatalogComponent } from './a2ui-workflow-catalog.js';
import { useArtifactText } from './artifact-text-query.js';
import { ClioStatus, type ClioStatusProps } from '../react/status.js';
import { resolvedCardAction } from './kernel-catalog-card-actions.js';
import { KernelIcon } from './kernel-catalog-icon.js';
import { KernelText } from './kernel-catalog-text.js';
import { dataViewFlexStyle } from './data-view-layout.js';
import { MetricView } from './kernel-metric.js';
import { t, ph } from '@lingui/core/macro';

const ClioA2UICodeView = lazy(() =>
  import('./a2ui-code-view.js').then((module) => ({
    default: module.ClioA2UICodeView,
  })),
);

const accessibility = CommonSchemas.AccessibilityAttributes.optional();
const weight = z.number().optional();

const statusValues = new Set<ClioStatusProps['value']>([
  'connecting',
  'live',
  'reconnecting',
  'gapped',
  'offline',
  'queued',
  'running',
  'waiting_permission',
  'waiting_user',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'pending',
  'succeeded',
  'denied',
  'healthy',
  'degraded',
  'unavailable',
]);

function a2uiStatusValue(value: string): ClioStatusProps['value'] {
  return statusValues.has(value as ClioStatusProps['value'])
    ? (value as ClioStatusProps['value'])
    : 'unavailable';
}

/**
 * Resolves one `ChildList`-typed entry back to the plain id `buildChild`
 * (render-mode) expects. `childList()`/`componentId()` (0.11.x) make the
 * node layer's resolver track these as real child references — unmarked, an
 * unresolvable id renders nothing rather than being reported by name — but
 * the render-mode `buildChild` this file uses still only takes `(id,
 * basePath?)`, so a resolved `{id, basePath}` object is unwrapped here
 * instead of threaded through as an opaque node.
 */
function childRefId(child: string | ResolvedChildRef): string {
  return typeof child === 'string' ? child : child.id;
}
function childRefBasePath(child: string | ResolvedChildRef): string | undefined {
  return typeof child === 'string' ? undefined : child.basePath;
}

const Grid = createComponentImplementation(
  {
    name: 'Grid',
    schema: z
      .object({
        children: childList(),
        columns: z.number().int().min(1).max(12).optional(),
        gap: z.number().min(0).max(12).optional(),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ props, buildChild }) => (
    <div
      {...a2uiAccessibilityProps(props.accessibility)}
      className="a2ui-grid grid gap-3"
      role="group"
      style={{
        ...dataViewFlexStyle(props.weight),
        ['--a2ui-grid-columns' as string]: props.columns ?? 2,
        ...(props.gap === undefined ? {} : { gap: `${props.gap * 0.25}rem` }),
      }}
    >
      {props.children.map((child) => (
        <div className="min-w-0" key={childRefId(child)}>
          {buildChild(childRefId(child), childRefBasePath(child))}
        </div>
      ))}
    </div>
  ),
);

const Frame = createComponentImplementation(
  {
    name: 'Frame',
    schema: z
      .object({
        child: componentId(),
        title: CommonSchemas.DynamicString.optional(),
        description: CommonSchemas.DynamicString.optional(),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ props, buildChild }) => (
    <div
      {...a2uiAccessibilityProps(props.accessibility)}
      className="min-w-0 space-y-2"
      style={dataViewFlexStyle(props.weight)}
      data-slot="a2ui-frame"
      role="group"
    >
      {props.title || props.description ? (
        <div className="space-y-0.5">
          {props.title ? <h3 className="text-sm font-medium">{props.title}</h3> : null}
          {props.description ? (
            <p className="text-sm text-muted-foreground">{props.description}</p>
          ) : null}
        </div>
      ) : null}
      {buildChild(props.child)}
    </div>
  ),
);

const Status = createComponentImplementation(
  {
    name: 'clio.status.v1',
    schema: z
      .object({
        label: CommonSchemas.DynamicString,
        state: CommonSchemas.DynamicString,
        detail: CommonSchemas.DynamicString.optional(),
        elapsedMs: CommonSchemas.DynamicNumber.optional(),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ props }) => (
    <div
      {...a2uiAccessibilityProps(props.accessibility)}
      className="flex min-w-0 flex-wrap items-center gap-2"
      role="group"
    >
      <span className="text-sm font-medium">{props.label}</span>
      <ClioStatus
        detail={props.detail}
        label={props.state.replaceAll('_', ' ')}
        value={a2uiStatusValue(props.state)}
      />
      {props.elapsedMs !== undefined ? (
        <span className="font-mono text-xs text-muted-foreground">
          {Math.round(props.elapsedMs / 1000)}s
        </span>
      ) : null}
    </div>
  ),
);

const Metric = createComponentImplementation(
  {
    name: 'clio.metric.v1',
    schema: z
      .object({
        label: CommonSchemas.DynamicString,
        value: CommonSchemas.DynamicValue,
        unit: CommonSchemas.DynamicString.optional(),
        trend: CommonSchemas.DynamicString.optional(),
        detail: CommonSchemas.DynamicString.optional(),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ props }) => (
    <MetricView
      accessibility={props.accessibility}
      detail={props.detail}
      label={props.label}
      trend={props.trend}
      unit={props.unit}
      value={props.value}
      weight={props.weight}
    />
  ),
);

const ClioProgress = createComponentImplementation(
  {
    name: 'clio.progress.v1',
    schema: z
      .object({
        label: CommonSchemas.DynamicString,
        value: CommonSchemas.DynamicNumber.optional(),
        max: CommonSchemas.DynamicNumber.optional(),
        state: CommonSchemas.DynamicString.optional(),
        detail: CommonSchemas.DynamicString.optional(),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ props }) => {
    const determinate = props.value !== undefined && props.max !== undefined && props.max > 0;
    const state = props.state ?? 'running';
    return (
      <div {...a2uiAccessibilityProps(props.accessibility)} className="min-w-0" role="group">
        <div className="mb-3 flex items-center justify-between gap-3">
          <span className="text-sm font-medium">{props.label}</span>
          <ClioStatus label={state.replaceAll('_', ' ')} value={a2uiStatusValue(state)} />
        </div>
        {determinate ? (
          <Progress
            aria-label={props.label}
            value={Math.min(100, Math.max(0, (props.value! / props.max!) * 100))}
          />
        ) : (
          <div
            aria-label={t`${ph({ label: props.label })} indeterminate`}
            className="clio-activity-beam h-1.5 overflow-hidden rounded-full bg-muted"
          />
        )}
        {props.detail ? <p className="mt-2 text-xs text-muted-foreground">{props.detail}</p> : null}
      </div>
    );
  },
);

const Callout = createComponentImplementation(
  {
    name: 'clio.callout.v1',
    schema: z
      .object({
        title: CommonSchemas.DynamicString,
        body: CommonSchemas.DynamicString,
        severity: z.string(),
        action: CommonSchemas.Action.optional(),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ props }) => (
    <Alert
      {...a2uiAccessibilityProps(props.accessibility)}
      data-a2ui-callout="true"
      variant={props.severity === 'critical' ? 'destructive' : 'default'}
    >
      <AlertTitle>{props.title}</AlertTitle>
      <AlertDescription>{props.body}</AlertDescription>
      {props.action ? (
        <Button className="mt-3" onClick={() => void props.action?.()} size="sm">
          {t`Respond`}
        </Button>
      ) : null}
    </Alert>
  ),
);

function RenderedCode({
  accessibility: componentAccessibility,
  code,
  language,
  title,
}: {
  accessibility?: A2UIAccessibility;
  code: string;
  language: string;
  title?: string;
}) {
  return (
    <Suspense
      fallback={
        <div aria-busy="true" className="h-24 motion-safe:animate-pulse rounded-lg bg-muted" />
      }
    >
      <ClioA2UICodeView
        accessibility={componentAccessibility}
        code={code}
        language={language}
        title={title}
      />
    </Suspense>
  );
}

function ClioCodeArtifactSource({
  accessibility,
  dataUri,
  language,
  title,
}: {
  accessibility?: A2UIAccessibility;
  dataUri: string;
  language: string;
  title?: string;
}) {
  const { text, loading, error } = useArtifactText(dataUri);
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{t`Code unavailable`}</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (loading || text === undefined) {
    return <div className="h-24 motion-safe:animate-pulse rounded-lg bg-muted" />;
  }
  return (
    <RenderedCode accessibility={accessibility} code={text} language={language} title={title} />
  );
}

const codeDataProperties = {
  code: CommonSchemas.DynamicString.optional(),
  dataUri: z
    .string()
    .regex(/^artifact:\/\/artifact_[A-Za-z0-9_-]+$/u)
    .optional(),
  language: z.string(),
  title: CommonSchemas.DynamicString.optional(),
  accessibility,
  weight,
};
type CodeShape = z.infer<z.ZodObject<typeof codeDataProperties>>;
function checkCodeComponent(value: CodeShape, context: z.RefinementCtx): void {
  // Presence, not truthiness: `code: ''` is a legitimately provided (if
  // empty) inline code block, not an absent one — `Boolean('')` reading as
  // "not provided" would fail an old surface that deliberately sends an
  // empty snippet inline instead of a `dataUri`.
  if ((value.code !== undefined) === (value.dataUri !== undefined)) {
    // i18n-ignore: a validation message returned to the agent
    context.addIssue({ code: 'custom', message: 'Provide exactly one of code or dataUri' });
  }
}

const Code = createComponentImplementation(
  { name: 'clio.code.v1', schema: refinedStrictObject(codeDataProperties, checkCodeComponent) },
  ({ props }) =>
    props.dataUri ? (
      <ClioCodeArtifactSource
        accessibility={props.accessibility}
        dataUri={props.dataUri}
        language={props.language}
        title={props.title}
      />
    ) : (
      <RenderedCode
        accessibility={props.accessibility}
        code={props.code!}
        language={props.language}
        title={props.title}
      />
    ),
);

function ClioDiffView({
  accessibility,
  action,
  diff,
  path,
  status,
}: {
  accessibility?: A2UIAccessibility;
  action?: () => void;
  diff: string;
  path: string;
  status?: string;
}) {
  return (
    <div {...a2uiAccessibilityProps(accessibility)} className="grid gap-2" role="group">
      <RenderedCode accessibility={accessibility} code={diff} language="diff" title={path} />
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <GitCompareArrowsIcon aria-hidden="true" className="size-3.5" />
        <span>{status || t`Proposed change`}</span>
        {action ? (
          <Button className="ml-auto" onClick={() => void action()} size="sm" variant="outline">
            {t`Open diff`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ClioDiffArtifactSource({
  accessibility,
  action,
  dataUri,
  path,
  status,
}: {
  accessibility?: A2UIAccessibility;
  action?: () => void;
  dataUri: string;
  path: string;
  status?: string;
}) {
  const { text, loading, error } = useArtifactText(dataUri);
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{t`Diff unavailable`}</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (loading || text === undefined) {
    return <div className="h-24 motion-safe:animate-pulse rounded-lg bg-muted" />;
  }
  return (
    <ClioDiffView
      accessibility={accessibility}
      action={action}
      diff={text}
      path={path}
      status={status}
    />
  );
}

const diffDataProperties = {
  path: z.string(),
  diff: CommonSchemas.DynamicString.optional(),
  dataUri: z
    .string()
    .regex(/^artifact:\/\/artifact_[A-Za-z0-9_-]+$/u)
    .optional(),
  status: CommonSchemas.DynamicString.optional(),
  action: CommonSchemas.Action.optional(),
  accessibility,
  weight,
};
type DiffShape = z.infer<z.ZodObject<typeof diffDataProperties>>;
function checkDiffComponent(value: DiffShape, context: z.RefinementCtx): void {
  // Presence, not truthiness — see checkCodeComponent above: `diff: ''` is a
  // provided (empty) inline diff, not an absent one.
  if ((value.diff !== undefined) === (value.dataUri !== undefined)) {
    // i18n-ignore: a validation message returned to the agent
    context.addIssue({ code: 'custom', message: 'Provide exactly one of diff or dataUri' });
  }
}

const Diff = createComponentImplementation(
  { name: 'clio.diff.v1', schema: refinedStrictObject(diffDataProperties, checkDiffComponent) },
  ({ props }) =>
    props.dataUri ? (
      <ClioDiffArtifactSource
        accessibility={props.accessibility}
        action={props.action ? () => void props.action?.() : undefined}
        dataUri={props.dataUri}
        path={props.path}
        status={props.status}
      />
    ) : (
      <ClioDiffView
        accessibility={props.accessibility}
        action={props.action ? () => void props.action?.() : undefined}
        diff={props.diff!}
        path={props.path}
        status={props.status}
      />
    ),
);

const cardAction = z
  .object({
    label: z.string(),
    action: CommonSchemas.Action,
    tone: z.enum(['default', 'destructive']).optional(),
  })
  .strict();

const ActionCard = createComponentImplementation(
  {
    name: 'clio.action-card.v1',
    schema: z
      .object({
        title: CommonSchemas.DynamicString,
        body: CommonSchemas.DynamicString,
        severity: z.string(),
        actions: z.array(cardAction).max(6),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ context, props }) => (
    <Alert
      {...a2uiAccessibilityProps(props.accessibility)}
      variant={props.severity === 'critical' ? 'destructive' : 'default'}
    >
      <AlertTitle>{props.title}</AlertTitle>
      <AlertDescription>{props.body}</AlertDescription>
      <div className="mt-3 flex flex-wrap gap-2">
        {props.actions.map((item) => (
          <Button
            key={item.label}
            onClick={() => void resolvedCardAction(item.action, context)()}
            size="sm"
            variant={item.tone === 'destructive' ? 'destructive' : 'outline'}
          >
            {item.label}
          </Button>
        ))}
      </div>
    </Alert>
  ),
);

const Approval = createComponentImplementation(
  {
    name: 'clio.approval.v1',
    schema: z
      .object({
        title: CommonSchemas.DynamicString,
        reason: CommonSchemas.DynamicString,
        risk: CommonSchemas.DynamicString,
        actions: z.array(cardAction).min(1).max(4),
        accessibility,
        weight,
      })
      .strict(),
  },
  ({ context, props }) => (
    <div {...a2uiAccessibilityProps(props.accessibility)} role="group">
      <Confirmation approval={{ id: props.title }} state="approval-requested">
        <ShieldAlertIcon aria-hidden="true" className="size-4 text-warning" />
        <ConfirmationTitle>
          <span className="font-medium">{props.title}</span>
          <span className="mt-1 block text-sm text-muted-foreground">{props.reason}</span>
          <span className="mt-2 block text-xs">{t`Risk: ${ph({ risk: props.risk })}`}</span>
        </ConfirmationTitle>
        <ConfirmationRequest>
          <ConfirmationActions>
            {props.actions.map((item) => (
              <ConfirmationAction
                key={item.label}
                onClick={() => void resolvedCardAction(item.action, context)()}
                variant={item.tone === 'destructive' ? 'destructive' : 'outline'}
              >
                {item.label}
              </ConfirmationAction>
            ))}
          </ConfirmationActions>
        </ConfirmationRequest>
      </Confirmation>
    </div>
  ),
);

// --- Guarded media kernel components (owner decision 11) -----------------
// Image/Video/AudioPlayer reuse the OFFICIAL basic-catalog schemas
// (`@a2ui/web_core`'s `ImageApi`/`VideoApi`/`AudioPlayerApi`) so bound props
// resolve identically to the library's own components; only the render is
// CLIO's, so a resolved URL can be checked before anything is mounted.

const IMAGE_OBJECT_FIT: Record<string, NonNullable<CSSProperties['objectFit']>> = {
  contain: 'contain',
  cover: 'cover',
  fill: 'fill',
  none: 'none',
  scaleDown: 'scale-down',
};

// Every media URL renders through the ONE shared resolver (`A2uiMedia`): the
// guard, then a CLIO reference read with the connection's bearer as a `blob:`
// URL, or an explicit link for external media -- never a raw `src`.
const Image = createComponentImplementation(ImageApi, ({ props, context }) => (
  <A2uiMedia
    componentId={context.componentModel.id}
    kind="image"
    label={props.description}
    objectFit={IMAGE_OBJECT_FIT[props.fit ?? 'cover']}
    variant={props.variant}
    url={props.url}
  />
));

const Video = createComponentImplementation(VideoApi, ({ props, context }) => (
  <A2uiMedia
    componentId={context.componentModel.id}
    kind="video"
    label={a2uiAccessibilityLabel(props.accessibility)}
    url={props.url}
  />
));

const AudioPlayer = createComponentImplementation(AudioPlayerApi, ({ props, context }) => (
  <A2uiMedia
    componentId={context.componentModel.id}
    kind="audio"
    label={props.description}
    url={props.url}
  />
));

// --- Kernel maps ------------------------------------------------------------

const KERNEL_COMPONENT_LIST: ReactComponentImplementation[] = [
  KernelText,
  Image,
  KernelIcon,
  Video,
  AudioPlayer,
  ClioRow,
  ClioColumn,
  List,
  ClioCard,
  ClioTabs,
  ClioCarousel,
  Modal,
  Divider,
  ClioA2UIButton,
  ClioTextField,
  ClioCheckBox,
  ClioChoicePicker,
  Slider,
  ClioDateTimeInput,
  Grid,
  Frame,
  Status,
  Metric,
  ClioProgress,
  Callout,
  ClioDataTableCatalogComponent,
  ClioChartCatalogComponent,
  ClioMermaidCatalogComponent,
  ClioMapCatalogComponent,
  ClioMessageDraftCatalogComponent,
  ClioWeatherCatalogComponent,
  ClioStepsCatalogComponent,
  ClioCompareCatalogComponent,
  ClioChoiceTableCatalogComponent,
  ClioDialogCatalogComponent,
  ClioFactGroupsCatalogComponent,
  ClioMarkdownCatalogComponent,
  ClioPickerCatalogComponent,
  ClioStepListCatalogComponent,
  ClioMeshViewportCatalogComponent,
  ClioRasterViewportCatalogComponent,
  ClioLayeredMapCatalogComponent,
  ClioSectionCatalogComponent,
  ClioProfileStackCatalogComponent,
  ClioSliderCatalogComponent,
  ClioWorkflowCatalogComponent,
  ClioArtifactCatalogComponent,
  ClioTimeSeriesFallbackCatalogComponent,
  Code,
  Diff,
  ActionCard,
  Approval,
];

/**
 * Every kernel component implementation this renderer has, keyed by its own name. The app adds
 * the two that are its own (a connection card and an MCP App's frame).
 */
export const KERNEL_COMPONENTS: ReadonlyMap<string, ReactComponentImplementation> = new Map(
  KERNEL_COMPONENT_LIST.map((component) => [component.name, component]),
);

// Catalog function implementations (openUrl/openArtifact/selectData/
// focusWorkflow) live in kernel-catalog-functions.ts, split out purely for
// file size (the 800-line CI ratchet) — re-exported here so every existing
// `from './kernel-catalog.js'` import keeps working.
export { KERNEL_FUNCTIONS } from './kernel-catalog-functions.js';
