import { createComponentImplementation } from '@a2ui/react/v0_9';
import { TextApi } from '@a2ui/web_core/v0_9/basic_catalog';
import type { CSSProperties } from 'react';
import {
  a2uiAccessibilityDescription,
  a2uiAccessibilityProps,
} from '@/components/clio/a2ui-accessibility';
import { A2uiMarkdownBody } from '@/components/clio/a2ui-markdown-body';
import { A2uiTooltip } from '@/components/clio/a2ui-tooltip';
import { cn } from '@clio/view-kit/react/cn';

/**
 * CLIO's override of the basic catalog's `Text`, split out of
 * `kernel-catalog.tsx` for file size like `kernel-catalog-icon.tsx`.
 *
 * Upstream renders h1-h5 as bare heading elements that Tailwind's preflight
 * leaves at body size and weight, so a heading variant looked like body text.
 * Here each level takes a step of the spec type scale
 * (docs/design/visual-language/README.md#type-scale). Upstream also drops the
 * component's `accessibility`; here it reaches the element, and
 * `accessibility.description` shows as the shared hover tooltip, so a fact that
 * is not an action does not have to be a button. Body text still goes through
 * the surface's Markdown renderer, and a caption keeps the `<span><em>` markup
 * `index.css` styles.
 */
const HEADING_CLASS = {
  h1: 'font-heading text-welcome font-semibold text-foreground',
  h2: 'font-heading text-title font-semibold text-foreground',
  h3: 'text-h3 font-semibold text-foreground',
  h4: 'text-ui font-semibold text-foreground',
  h5: 'text-label font-medium text-muted-foreground',
} as const;

type HeadingVariant = keyof typeof HEADING_CLASS;

function isHeading(variant: string | undefined): variant is HeadingVariant {
  return variant !== undefined && Object.hasOwn(HEADING_CLASS, variant);
}

function weightStyle(weight: unknown): CSSProperties | undefined {
  return typeof weight === 'number' ? { flex: weight, minWidth: 0, minHeight: 0 } : undefined;
}

export const KernelText = createComponentImplementation(TextApi, ({ props }) => {
  const text = typeof props.text === 'string' ? props.text : String(props.text ?? '');
  const variant = props.variant;
  const description = a2uiAccessibilityDescription(props.accessibility);
  const ariaProps = a2uiAccessibilityProps(props.accessibility);
  const style = { boxSizing: 'border-box', ...weightStyle(props.weight) } as const;
  const described = description ? 'w-fit max-w-full cursor-help' : undefined;

  let element;
  if (isHeading(variant)) {
    const Heading = variant;
    element = (
      <Heading
        {...ariaProps}
        data-slot="a2ui-text"
        data-variant={variant}
        className={cn('m-0 min-w-0 break-words', HEADING_CLASS[variant], described)}
        style={style}
      >
        {text}
      </Heading>
    );
  } else if (variant === 'caption') {
    element = (
      <span
        {...ariaProps}
        data-slot="a2ui-text"
        data-variant="caption"
        className={cn('caption', described)}
        style={style}
      >
        <em>{text}</em>
      </span>
    );
  } else {
    element = (
      <A2uiMarkdownBody
        {...ariaProps}
        text={text}
        className={cn('body', described)}
        style={style}
      />
    );
  }
  return <A2uiTooltip description={description}>{element}</A2uiTooltip>;
});
