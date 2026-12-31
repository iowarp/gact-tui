import { createComponentImplementation } from '@a2ui/react/v0_9';
import type { ResolvedChildRef } from '@a2ui/web_core/v0_9';
import { CardApi, ColumnApi, RowApi } from '@a2ui/web_core/v0_9/basic_catalog';
import { Fragment, type CSSProperties } from 'react';
import { z } from 'zod';
import { cn } from '@clio/view-kit/react/cn';

type ChildRef = string | ResolvedChildRef;

function mapJustify(justify: string | undefined): CSSProperties['justifyContent'] {
  switch (justify) {
    case 'center':
      return 'center';
    case 'end':
      return 'flex-end';
    case 'spaceAround':
      return 'space-around';
    case 'spaceBetween':
      return 'space-between';
    case 'spaceEvenly':
      return 'space-evenly';
    case 'stretch':
      return 'stretch';
    default:
      return 'flex-start';
  }
}

function mapAlign(align: string | undefined): CSSProperties['alignItems'] {
  switch (align) {
    case 'start':
      return 'flex-start';
    case 'center':
      return 'center';
    case 'end':
      return 'flex-end';
    default:
      return 'stretch';
  }
}

function weightStyle(weight: unknown): CSSProperties {
  if (typeof weight !== 'number' || !Number.isFinite(weight)) return {};
  return { flex: `${weight} 1 0%`, minWidth: 0 };
}

function childIds(rawChildren: unknown): string[] {
  if (!Array.isArray(rawChildren)) return [];
  return rawChildren.flatMap((entry) => {
    if (typeof entry === 'string') return [entry];
    if (entry && typeof entry === 'object' && 'id' in entry && typeof entry.id === 'string') {
      return [entry.id];
    }
    return [];
  });
}

function rowHasWeightedChild(context: {
  componentModel: { properties: Record<string, unknown> };
  surfaceComponents?: {
    get(id: string): { properties?: Record<string, unknown> } | undefined;
  };
}): boolean {
  const model = context.surfaceComponents;
  if (!model) return false;
  for (const id of childIds(context.componentModel.properties.children)) {
    const child = model.get(id);
    if (typeof child?.properties?.weight === 'number') return true;
  }
  return false;
}

function renderChildren(
  children: readonly ChildRef[] | undefined,
  buildChild: (id: string, basePath?: string) => React.ReactNode,
) {
  if (!Array.isArray(children)) return null;
  const seen = new Map<string, number>();
  return children.map((childRef, index) => {
    if (typeof childRef === 'string') {
      const count = seen.get(childRef) ?? 0;
      seen.set(childRef, count + 1);
      const key = count === 0 ? childRef : `${childRef}#${count}`;
      return <Fragment key={key}>{buildChild(childRef)}</Fragment>;
    }
    return (
      <Fragment key={`${childRef.id}-${childRef.basePath ?? index}`}>
        {buildChild(childRef.id, childRef.basePath)}
      </Fragment>
    );
  });
}

const CARD_TONE_CLASS: Record<string, string> = {
  positive: 'border-success/40 bg-success/5',
  warning: 'border-warning/40 bg-warning/5',
  negative: 'border-destructive/40 bg-destructive/5',
  busy: 'border-primary/40 bg-primary/5',
};

const cardApi = {
  ...CardApi,
  schema: CardApi.schema.extend({
    tone: z.enum(['neutral', 'positive', 'warning', 'negative', 'busy']).optional(),
  }),
};

/**
 * Row layout that treats weighted children (for example a `weight: 2` list
 * beside a `weight: 1` inspector card) as a responsive split pane: side-by-side
 * on wide viewports and stacked vertically when the surface narrows.
 */
export const ClioRow = createComponentImplementation(RowApi, ({ props, buildChild, context }) => {
  const split = rowHasWeightedChild(
    context as unknown as Parameters<typeof rowHasWeightedChild>[0],
  );
  const w = typeof props.weight === 'number' ? props.weight : undefined;
  return (
    <div
      data-a2ui-weight={w}
      data-slot="a2ui-row"
      data-split={split ? 'true' : undefined}
      style={{
        minWidth: 0,
        ...weightStyle(w),
        display: 'flex',
        flexDirection: 'row',
        justifyContent: mapJustify(props.justify),
        alignItems: props.align ? mapAlign(props.align) : split ? 'flex-start' : 'stretch',
        gap: split
          ? 'var(--a2ui-split-gap, 1rem)'
          : 'var(--a2ui-row-gap, var(--a2ui-spacing-m, 0.5rem))',
      }}
    >
      {renderChildren(props.children as readonly ChildRef[] | undefined, buildChild)}
    </div>
  );
});

export const ClioColumn = createComponentImplementation(ColumnApi, ({ props, buildChild }) => {
  const w = typeof props.weight === 'number' ? props.weight : undefined;
  return (
    <div
      data-a2ui-weight={w}
      data-slot="a2ui-column"
      style={{
        minWidth: 0,
        ...weightStyle(w),
        display: 'flex',
        flexDirection: 'column',
        justifyContent: mapJustify(props.justify),
        alignItems: mapAlign(props.align),
        gap: 'var(--a2ui-column-gap, var(--a2ui-spacing-m, 0.5rem))',
      }}
    >
      {renderChildren(props.children as readonly ChildRef[] | undefined, buildChild)}
    </div>
  );
});

export const ClioCard = createComponentImplementation(cardApi, ({ props, buildChild }) => {
  const w = typeof props.weight === 'number' ? props.weight : undefined;
  const toneClass = props.tone ? CARD_TONE_CLASS[props.tone] : undefined;
  return (
    <div
      className={cn('a2ui-card min-w-0', toneClass)}
      data-a2ui-weight={w}
      data-slot="a2ui-card"
      data-tone={props.tone}
      style={{
        boxSizing: 'border-box',
        ...weightStyle(w),
        display: 'block',
        border: toneClass ? undefined : 'var(--a2ui-card-border, 1px solid var(--border))',
        borderRadius: 'var(--a2ui-card-border-radius, var(--radius-lg))',
        padding: 'var(--a2ui-card-padding, 0.75rem 1rem)',
        background: toneClass ? undefined : 'var(--a2ui-card-background, var(--card))',
        color: 'var(--a2ui-color-on-surface, var(--card-foreground))',
        boxShadow: 'var(--a2ui-card-box-shadow, none)',
        margin: 'var(--a2ui-card-margin, 0)',
      }}
    >
      {props.child ? buildChild(props.child) : null}
    </div>
  );
});
