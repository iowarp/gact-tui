import { a2uiHost } from './host.js';
import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { z } from 'zod';
import { Alert, AlertDescription, AlertTitle } from '../react/alert.js';
import { DOCUMENT_MARKDOWN_CLASS_NAME, READ_TYPE_SCALE } from './document-markdown.js';
import { cn } from '../react/cn.js';
import { a2uiAccessibilityProps, type A2UIAccessibility } from './a2ui-accessibility.js';
import { refinedStrictObject } from './a2ui-refined-schema.js';
import { useArtifactText } from './artifact-text-query.js';
import { t } from '@lingui/core/macro';

/*
 * `clio.markdown.v1`: renders a trusted Markdown document (such as a site
 * skill guide in a Compute pop-up) through CLIO's shared `ContentMarkdown`
 * renderer. Accepts either inline `markdown` or an artifact `dataUri`.
 */

const PANE_HEADINGS = '[&_h1]:!text-h2 [&_h2]:!text-h3 [&_h3]:!text-ui [&_h4]:!text-meta';

const markdownProperties = {
  markdown: CommonSchemas.DynamicString.optional(),
  dataUri: z
    .string()
    .regex(/^artifact:\/\/artifact_[A-Za-z0-9_-]+$/u)
    .optional(),
  title: z.string().min(1).optional(),
  source: z.string().optional(),
  meta: z.string().optional(),
  empty: z.string().optional(),
  accessibility: CommonSchemas.AccessibilityAttributes.optional(),
  weight: z.number().optional(),
};

type MarkdownShape = z.infer<z.ZodObject<typeof markdownProperties>>;

function checkMarkdownComponent(value: MarkdownShape, context: z.RefinementCtx): void {
  if ((value.markdown !== undefined) === (value.dataUri !== undefined)) {
    // i18n-ignore: a validation message returned to the agent
    context.addIssue({ code: 'custom', message: 'Provide exactly one of markdown or dataUri' });
  }
}

function RenderedMarkdownDocument({
  accessibility,
  markdown,
  title,
  source,
  meta,
  empty,
  weight,
}: {
  accessibility?: A2UIAccessibility;
  markdown: string;
  title?: string;
  source?: string;
  meta?: string;
  empty?: string;
  weight?: number;
}) {
  const hasHeader = Boolean(title || source || meta);
  const body = markdown.trim();
  const { Markdown } = a2uiHost().parts;
  return (
    <div
      {...a2uiAccessibilityProps(accessibility)}
      className="grid min-w-0 gap-2.5"
      data-slot="a2ui-markdown"
      role="region"
      style={typeof weight === 'number' ? { flex: weight, minWidth: 0 } : undefined}
    >
      {hasHeader ? (
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            {title ? <span className="font-medium text-foreground">{title}</span> : null}
            {meta ? <span className="break-all font-mono">{meta}</span> : null}
          </div>
          {source ? <span className="shrink-0">{source}</span> : null}
        </div>
      ) : null}
      {body ? (
        <div className="min-w-0 rounded-lg border border-border bg-card px-4 py-3.5">
          <Markdown
            className={cn(DOCUMENT_MARKDOWN_CLASS_NAME, READ_TYPE_SCALE, PANE_HEADINGS)}
          >
            {body}
          </Markdown>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">
          {empty || t`Nothing written yet.`}
        </p>
      )}
    </div>
  );
}

function MarkdownArtifactSource({
  accessibility,
  dataUri,
  title,
  source,
  meta,
  empty,
  weight,
}: {
  accessibility?: A2UIAccessibility;
  dataUri: string;
  title?: string;
  source?: string;
  meta?: string;
  empty?: string;
  weight?: number;
}) {
  const { text, loading, error } = useArtifactText(dataUri);
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{t`Document unavailable`}</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (loading || text === undefined) {
    return <div className="h-28 motion-safe:animate-pulse rounded-lg bg-muted" />;
  }
  return (
    <RenderedMarkdownDocument
      accessibility={accessibility}
      empty={empty}
      markdown={text}
      meta={meta}
      source={source}
      title={title}
      weight={weight}
    />
  );
}

export function ClioMarkdown({
  accessibility,
  markdown,
  dataUri,
  title,
  source,
  meta,
  empty,
  weight,
}: {
  accessibility?: A2UIAccessibility;
  markdown?: string;
  dataUri?: string;
  title?: string;
  source?: string;
  meta?: string;
  empty?: string;
  weight?: number;
}) {
  if (dataUri) {
    return (
      <MarkdownArtifactSource
        accessibility={accessibility}
        dataUri={dataUri}
        empty={empty}
        meta={meta}
        source={source}
        title={title}
        weight={weight}
      />
    );
  }
  return (
    <RenderedMarkdownDocument
      accessibility={accessibility}
      empty={empty}
      markdown={markdown ?? ''}
      meta={meta}
      source={source}
      title={title}
      weight={weight}
    />
  );
}

// oxlint-disable-next-line react/only-export-components
export const ClioMarkdownCatalogComponent = createComponentImplementation(
  {
    name: 'clio.markdown.v1',
    schema: refinedStrictObject(markdownProperties, checkMarkdownComponent),
  },
  ({ props }) => (
    <ClioMarkdown
      accessibility={props.accessibility}
      dataUri={props.dataUri}
      empty={props.empty}
      markdown={typeof props.markdown === 'string' ? props.markdown : ''}
      meta={props.meta}
      source={props.source}
      title={props.title}
      weight={props.weight}
    />
  ),
);
