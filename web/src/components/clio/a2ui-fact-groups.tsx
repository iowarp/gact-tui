import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { z } from 'zod';
import { cn } from '@clio/view-kit/react/cn';
import { a2uiAccessibilityProps } from './a2ui-accessibility';
import { A2uiTooltip } from './a2ui-tooltip';
import { t } from '@lingui/core/macro';

/*
 * `clio.fact-groups.v1`: grouped facts with plain names first, optional
 * technical terms second, plain provenance sources, and unmeasured gaps shown
 * as "Not measured yet". Used for the Compute resource-graph pop-up and any
 * structured capability/environment inspection surface.
 */

const sourceToneSchema = z.enum(['neutral', 'positive', 'warning', 'muted']);

const factItemSchema = z
  .object({
    label: z.string().min(1),
    technical: z.string().optional(),
    value: z.string().nullish(),
    unknown: z.boolean().optional(),
    source: z.string().optional(),
    sourceTone: sourceToneSchema.optional(),
    // The source's hover tooltip, like `accessibility.description` on a Text.
    sourceDescription: z.string().optional(),
  })
  .strict();

const factGroupSchema = z
  .object({
    id: z.string().min(1).optional(),
    title: z.string().min(1),
    technical: z.string().optional(),
    facts: z.array(factItemSchema).max(64),
  })
  .strict();

const factGroupsSchema = z
  .object({
    meta: z.string().optional(),
    empty: z.string().optional(),
    unknownLabel: z.string().min(1).optional(),
    groups: z.array(factGroupSchema).max(24),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  })
  .strict();

type Props = z.infer<typeof factGroupsSchema>;
type SourceTone = z.infer<typeof sourceToneSchema>;

const SOURCE_BADGE_TONE: Record<SourceTone, string> = {
  positive: 'border-primary/30 bg-primary/10 text-primary',
  warning: 'border-warning/35 bg-warning/10 text-warning',
  neutral: 'border-border bg-muted/60 text-muted-foreground',
  muted: 'border-border/70 bg-transparent text-muted-foreground',
};

export function ClioFactGroups({ props }: { props: Props }) {
  const unknownLabel = props.unknownLabel || t`Not measured yet`;

  if (!props.groups.length) {
    return (
      <p
        {...a2uiAccessibilityProps(props.accessibility)}
        className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground"
        data-slot="a2ui-fact-groups"
      >
        {props.empty || t`No facts recorded yet.`}
      </p>
    );
  }

  return (
    <div
      {...a2uiAccessibilityProps(props.accessibility)}
      className="grid min-w-0 gap-4"
      data-slot="a2ui-fact-groups"
      role="region"
      style={typeof props.weight === 'number' ? { flex: props.weight, minWidth: 0 } : undefined}
    >
      {props.meta ? (
        <p className="text-xs leading-snug text-muted-foreground break-words">{props.meta}</p>
      ) : null}

      {props.groups.map((group, groupIndex) => (
        <section
          aria-label={group.title}
          className="grid min-w-0 gap-1.5"
          data-slot="a2ui-fact-group"
          key={group.id ?? `${groupIndex}-${group.title}`}
        >
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-0.5">
            <h3 className="text-sm font-semibold text-foreground">{group.title}</h3>
            {group.technical ? (
              <span className="font-mono text-xs text-muted-foreground">{group.technical}</span>
            ) : null}
          </div>

          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <dl className="divide-y divide-border/70">
              {group.facts.map((fact, factIndex) => {
                const rawValue = typeof fact.value === 'string' ? fact.value.trim() : '';
                const isUnknown = fact.unknown === true || rawValue.length === 0;
                const displayValue = isUnknown ? unknownLabel : rawValue;
                const tone: SourceTone = fact.sourceTone ?? (isUnknown ? 'muted' : 'neutral');

                return (
                  <div
                    className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[minmax(9.5rem,1.05fr)_minmax(0,1.4fr)_auto] sm:items-baseline"
                    data-slot="a2ui-fact-row"
                    data-unknown={isUnknown ? 'true' : undefined}
                    key={`${factIndex}-${fact.label}`}
                  >
                    <dt className="grid min-w-0 gap-0.5">
                      <span className="text-sm leading-snug font-medium text-foreground break-words">
                        {fact.label}
                      </span>
                      {fact.technical ? (
                        <span className="font-mono text-xs leading-snug text-muted-foreground break-words">
                          {fact.technical}
                        </span>
                      ) : null}
                    </dt>

                    <dd
                      className={cn(
                        'min-w-0 text-sm leading-snug break-words',
                        isUnknown ? 'text-muted-foreground' : 'text-foreground',
                      )}
                    >
                      {displayValue}
                    </dd>

                    <div className="flex shrink-0 items-center sm:justify-end">
                      {fact.source ? (
                        <A2uiTooltip description={fact.sourceDescription}>
                          <span
                            className={cn(
                              'inline-flex max-w-full items-center rounded-md border px-2 py-0.5 text-xs leading-tight break-words',
                              SOURCE_BADGE_TONE[tone],
                              fact.sourceDescription ? 'cursor-help' : undefined,
                            )}
                          >
                            {fact.source}
                          </span>
                        </A2uiTooltip>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </dl>
          </div>
        </section>
      ))}
    </div>
  );
}

// oxlint-disable-next-line react/only-export-components
export const ClioFactGroupsCatalogComponent = createComponentImplementation(
  { name: 'clio.fact-groups.v1', schema: factGroupsSchema },
  ({ props }) => <ClioFactGroups props={props as unknown as Props} />,
);
