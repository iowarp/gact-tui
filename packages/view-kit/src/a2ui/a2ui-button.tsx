import { a2uiHost } from './host.js';
import { withShiftExternalLink } from './link-intent.js';
import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { ButtonApi } from '@a2ui/web_core/v0_9/basic_catalog';
import { z } from 'zod';
import { Button } from '../react/button.js';
import { cn } from '../react/cn.js';
import { a2uiAccessibilityDescription, a2uiAccessibilityLabel } from './a2ui-accessibility.js';
import { A2uiTooltip } from './a2ui-tooltip.js';

const buttonApi = {
  ...ButtonApi,
  schema: ButtonApi.schema.extend({
    tooltip: CommonSchemas.DynamicString.optional(),
    tone: z.enum(['default', 'destructive']).optional(),
  }),
};

function isOpenUrlButton(properties: Record<string, unknown> | undefined): boolean {
  const action = properties?.action;
  if (!action || typeof action !== 'object') return false;
  const fc = (action as Record<string, unknown>).functionCall;
  return Boolean(fc && typeof fc === 'object' && (fc as Record<string, unknown>).call === 'openUrl');
}

/** Render standard A2UI actions with the same affordances as CLIO's own controls. */
export const ClioA2UIButton = createComponentImplementation(
  buttonApi,
  ({ props, context, buildChild }) => {
    const accessibilityLabel = a2uiAccessibilityLabel(props.accessibility);
    const description = a2uiAccessibilityDescription(props.accessibility);
    const explicitTooltip =
      typeof props.tooltip === 'string' && props.tooltip.trim() ? props.tooltip.trim() : undefined;
    const label = accessibilityLabel ?? explicitTooltip;
    const childId = typeof props.child === 'string' ? props.child : undefined;
    // A lone glyph (view/edit/test/remove/stop) is a uniform square icon button named by its label/tooltip.
    const iconOnly =
      label !== undefined &&
      childId !== undefined &&
      context.surfaceComponents.get(childId)?.type === 'Icon';
    const opensUrl = isOpenUrlButton(
      context.componentModel.properties as Record<string, unknown> | undefined,
    );
    const destructive = props.tone === 'destructive';
    const button = (
      <Button
        type="button"
        variant={
          destructive && !iconOnly
            ? 'destructive'
            : props.variant === 'primary'
              ? 'default'
              : props.variant === 'borderless'
                ? 'ghost'
                : 'outline'
        }
        aria-label={label}
        aria-description={description}
        size={iconOnly ? 'icon-sm' : undefined}
        className={cn(
          'max-w-full cursor-pointer self-start [&_p]:m-0',
          iconOnly
            ? cn(
                'size-8 shrink-0 self-center text-muted-foreground hover:text-foreground',
                destructive && 'hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive',
              )
            : 'h-auto min-h-9 px-4 py-2 whitespace-normal',
        )}
        style={typeof props.weight === 'number' ? { flex: props.weight, minWidth: 0 } : undefined}
        onClick={(event) => {
          if (props.action) withShiftExternalLink(event.shiftKey, props.action);
        }}
        disabled={props.isValid === false}
      >
        {props.child ? buildChild(props.child) : null}
      </Button>
    );
    const tooltip = explicitTooltip ?? (iconOnly ? label : opensUrl ? a2uiHost().linkHint('sign-in') : undefined);
    return (
      <A2uiTooltip name={tooltip} description={description}>
        {button}
      </A2uiTooltip>
    );
  },
);
