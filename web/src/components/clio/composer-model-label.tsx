import { CircleAlertIcon, LoaderCircleIcon, TriangleAlertIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { ModelSelectorLogo } from '@/components/ai-elements/model-selector';
import { Button } from '@clio/view-kit/react/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { type ClioModelOption, compactModelName, isVendorApi } from '@/lib/model-options';
import { modelRouteName, providerLogoId } from '@/lib/provider-presentation';
import { useShortcutPresentation } from '@/lib/shortcuts/hooks';
import { cn } from '@clio/view-kit/react/cn';
import { HeldKeyBadge } from './primitives/key-chip';
import { TOOLTIP_KEY } from '@clio/view-kit/react/tooltip-key';
import { t } from '@lingui/core/macro';

/**
 * The route and the model, with the full selection on hover or keyboard focus.
 * The route is named only when it isn't the model maker's own API (codex / luna 6.1,
 * but luna 6.1 through OpenAI). The `text` appearance is the composer row's bare
 * button: it gives up the route before anything else on the row yields, then keeps
 * the whole model name (no cut word) until only the logo fits, as under 270px.
 */
export function ComposerModelButton({
  option,
  placeholder = t`Choose a model`,
  loading = false,
  problem,
  appearance = 'pill',
  shortcut,
  hideSignInBadge = false,
  className,
  children,
  ...props
}: ComponentProps<typeof Button> & {
  option?: ClioModelOption;
  placeholder?: string;
  /** The service is connected and the model catalog is still loading with no resolved model. */
  loading?: boolean;
  /** Why no model is shown, as a short word and its sentence for the tooltip. */
  problem?: { label: string; detail: string };
  appearance?: 'pill' | 'text';
  /** Catalog id of the key that opens the picker: its tooltip and held-key badge show it. */
  shortcut?: string;
  /** Hide the inline badge when an adjacent interactive Sign in control handles it. */
  hideSignInBadge?: boolean;
}) {
  const text = appearance === 'text';
  const presentation = useShortcutPresentation(shortcut);
  const route = option && !isVendorApi(option.providerId, option.id);
  const needsSignIn = Boolean(option && !option.available);
  const isLoading = Boolean(loading && !option && !problem);
  const baseName = option
    ? `${option.providerName} / ${option.label}${option.label === option.id ? '' : ` (${option.id})`}`
    : (problem?.detail ??
      (isLoading ? t`Loading available models…` : t`Choose the model this conversation uses`));
  const fullName =
    option && needsSignIn
      ? `${baseName} — ${option.availabilityDetail || t`Sign in required`}`
      : baseName;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            {...props}
            aria-busy={isLoading || undefined}
            aria-description={option || problem || isLoading ? fullName : undefined}
            aria-keyshortcuts={presentation?.aria}
            className={cn(
              shortcut && 'relative',
              // Shrinks first, but not below the logo and the whole name (its
              // min-content) until a fifth-width row, where only the logo may stay.
              // The weight is large enough that the mode button's share of the
              // shrinking stays under a layout unit (its word stays whole) until
              // this button stops at that minimum.
              text &&
                'h-[26px] shrink-[1000000] gap-1.5 rounded-[6px] px-1.5 text-meta font-normal text-muted-foreground hover:bg-hover hover:text-foreground aria-expanded:bg-hover @max-[300px]/composer:min-w-0',
              text && !option && 'min-w-0',
              className,
            )}
          >
            {option ? (
              <>
                <ModelSelectorLogo
                  className={text ? 'size-3.5 rounded-none bg-transparent' : undefined}
                  provider={providerLogoId(option.providerId)}
                />
                {/* One line: the model sits first and the route wraps off the line
                    (clipped) when both don't fit, so a short route stays at narrow
                    widths and a long one never squeezes the model. The model wraps
                    off whole too, behind an empty lead, rather than losing letters.
                    Order keeps the reading order route → model for assistive
                    technology. */}
                <span
                  className={cn(
                    'flex min-w-0 flex-1 items-center text-left',
                    text
                      ? 'h-4 flex-row-reverse flex-wrap justify-end overflow-hidden leading-4'
                      : 'gap-1',
                  )}
                  data-slot="model-choice-label"
                >
                  {text ? <span aria-hidden="true" className="h-full w-0" /> : null}
                  {route ? (
                    <span
                      className={cn(
                        'min-w-0',
                        // pre-wrap: only its longest word counts towards the
                        // button's minimum, so the name sets that floor.
                        text
                          ? 'order-2 shrink-0 whitespace-pre-wrap @max-[270px]/composer:hidden'
                          : 'flex max-w-32 items-center gap-1',
                      )}
                    >
                      <span
                        className={cn(!text && 'min-w-0 truncate')}
                        data-slot="model-choice-provider"
                      >
                        {modelRouteName(option.providerId, option.providerName)}
                      </span>
                      <span aria-hidden="true">{' / '}</span>
                    </span>
                  ) : null}
                  <span
                    className={cn(
                      'min-w-0',
                      text
                        ? 'order-1 shrink-0 whitespace-nowrap @max-[270px]/composer:hidden'
                        : 'grow truncate',
                    )}
                    data-slot="model-choice-model"
                  >
                    {compactModelName(option.id, option.label)}
                  </span>
                </span>
                {needsSignIn && !hideSignInBadge ? (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-warning/15 px-1 py-0.5 text-[11px] font-medium leading-none text-warning"
                    data-slot="model-choice-auth-state"
                  >
                    <TriangleAlertIcon aria-hidden="true" className="size-3 shrink-0" />
                    <span>{t`Sign in`}</span>
                  </span>
                ) : null}
              </>
            ) : problem ? (
              <>
                <CircleAlertIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-destructive"
                />
                <span className="truncate">{problem.label}</span>
              </>
            ) : isLoading ? (
              <>
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 motion-safe:animate-spin"
                />
                {text ? (
                  <span className="flex h-4 min-w-0 flex-1 flex-wrap items-center overflow-hidden leading-4">
                    <span aria-hidden="true" className="h-full w-0" />
                    <span className="shrink-0 whitespace-nowrap">{t`Loading models…`}</span>
                  </span>
                ) : (
                  <span className="truncate">{t`Loading models…`}</span>
                )}
              </>
            ) : (
              <span className="truncate">{placeholder}</span>
            )}
            {children}
            {shortcut ? <HeldKeyBadge id={shortcut} side="above-icon" /> : null}
          </Button>
        </TooltipTrigger>
        <TooltipContent className="gap-2 break-words">
          <span>{fullName}</span>
          {presentation ? <kbd className={TOOLTIP_KEY}>{presentation.text}</kbd> : null}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
