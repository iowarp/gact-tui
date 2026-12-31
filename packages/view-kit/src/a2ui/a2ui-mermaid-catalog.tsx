import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { z } from 'zod';
import { Alert, AlertDescription, AlertTitle } from '../react/alert.js';
import { a2uiAccessibilityDescription, a2uiAccessibilityLabel } from './a2ui-accessibility.js';
import { refinedStrictObject } from './a2ui-refined-schema.js';
import { useArtifactText } from './artifact-text-query.js';
import { ClioMermaidDiagram } from './mermaid-diagram.js';
import { t } from '@lingui/core/macro';

interface ClioMermaidArtifactSourceProps {
  accessibilityDescription?: string;
  accessibilityLabel?: string;
  dataUri: string;
  title?: string;
}

/** Resolves `clio.mermaid.v1`'s `dataUri` to text, then renders the same diagram inline source uses. */
// oxlint-disable-next-line react/only-export-components
function ClioMermaidArtifactSource({
  accessibilityDescription,
  accessibilityLabel,
  dataUri,
  title,
}: ClioMermaidArtifactSourceProps) {
  const { text, loading, error } = useArtifactText(dataUri);
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{t`Diagram unavailable`}</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (loading || text === undefined) {
    return (
      <div
        aria-label={title ? t`Loading ${title}` : t`Loading diagram`}
        className="h-48 motion-safe:animate-pulse rounded-lg bg-muted"
      />
    );
  }
  return (
    <ClioMermaidDiagram
      accessibilityDescription={accessibilityDescription}
      accessibilityLabel={accessibilityLabel}
      dataUri={dataUri}
      source={text}
      title={title}
    />
  );
}

const mermaidDataProperties = {
  source: CommonSchemas.DynamicString.optional(),
  dataUri: z
    .string()
    .regex(/^artifact:\/\/artifact_[A-Za-z0-9_-]+$/u)
    .optional(),
  title: CommonSchemas.DynamicString.optional(),
  accessibility: CommonSchemas.AccessibilityAttributes.optional(),
  weight: z.number().optional(),
};

type MermaidShape = z.infer<z.ZodObject<typeof mermaidDataProperties>>;

/**
 * `clio.mermaid.v1`'s cross-field rule: exactly one of `source` or `dataUri`.
 * Presence, not truthiness: `source: ''` is a provided (if empty) inline
 * diagram, not an absent one — `Boolean('')` reading as "not provided" would
 * fail an old surface that deliberately sends an empty diagram inline.
 */
function checkMermaidComponent(value: MermaidShape, context: z.RefinementCtx): void {
  if ((value.source !== undefined) === (value.dataUri !== undefined)) {
    // i18n-ignore: validation message returned to the agent
    context.addIssue({ code: 'custom', message: 'Provide exactly one of source or dataUri' });
  }
}

export const mermaidComponentSchema = refinedStrictObject(
  mermaidDataProperties,
  checkMermaidComponent,
);

export const ClioMermaidCatalogComponent = createComponentImplementation(
  { name: 'clio.mermaid.v1', schema: mermaidComponentSchema },
  ({ props }) =>
    props.dataUri ? (
      <ClioMermaidArtifactSource
        accessibilityDescription={a2uiAccessibilityDescription(props.accessibility)}
        accessibilityLabel={a2uiAccessibilityLabel(props.accessibility)}
        dataUri={props.dataUri}
        title={props.title}
      />
    ) : (
      <ClioMermaidDiagram
        accessibilityDescription={a2uiAccessibilityDescription(props.accessibility)}
        accessibilityLabel={a2uiAccessibilityLabel(props.accessibility)}
        source={props.source!}
        title={props.title}
      />
    ),
);
