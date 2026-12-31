import type { ReactElement } from 'react';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';

interface A2uiTooltipProps {
  /** The hover name: a button's tooltip or an icon's accessible label. */
  name?: string;
  /** The protocol's `accessibility.description`, the extra line about the element. */
  description?: string;
  children: ReactElement;
}

/**
 * The one hover tooltip every A2UI component shows, through CLIO's shared
 * `NamedTooltip`. A2UI v0.9 has no visual tooltip property in common: every
 * component carries `accessibility.label` and `accessibility.description`, so a
 * fact that is not an action (a Text or an Icon) shows its description here
 * instead of having to be a button. With a name, the description is the
 * tooltip's second line.
 */
export function A2uiTooltip({ name, description, children }: A2uiTooltipProps) {
  const label = name ?? description;
  if (!label) return children;
  const detail = name && description && description !== name ? description : undefined;
  return (
    <TooltipProvider disableHoverableContent>
      <NamedTooltip label={label} detail={detail} detailTone="text">
        {children}
      </NamedTooltip>
    </TooltipProvider>
  );
}
