import { TriangleAlertIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import type { ClioModelOption } from '@/lib/model-options';
import { ProviderConnectCard } from './a2ui-connect-card';
import { ComposerModelButton } from './composer-model-label';
import { ClioModelPicker } from './model-picker';
import { ph, t } from '@lingui/core/macro';

/** The composer's model chip and the picker it opens (`Ctrl '`). */
export function ComposerModelControl({
  catalogStatus,
  loading = false,
  onChange,
  onReselect,
  onRetryCatalog,
  options,
  problem,
  returnFocus,
  selected,
}: {
  catalogStatus: 'error' | 'loading' | 'ready';
  loading?: boolean;
  onChange: (option: ClioModelOption) => void;
  onReselect?: (option: ClioModelOption) => void;
  onRetryCatalog?: (providerId?: string) => void;
  options: readonly ClioModelOption[];
  /** Shown on the chip when no model can be: why, as a word and a sentence. */
  problem?: { label: string; detail: string };
  /** Focus the editor after a pick, or after a shortcut-opened picker closes. */
  returnFocus?: () => void;
  selected?: ClioModelOption;
}) {
  const needsSignIn = Boolean(selected && !selected.available);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <ClioModelPicker
        catalogStatus={catalogStatus}
        model={selected?.id}
        onChange={onChange}
        onReselect={onReselect}
        onRetryCatalog={onRetryCatalog}
        options={options}
        provider={selected?.providerId}
        placement="composer"
        returnFocus={returnFocus}
        shortcut="model-picker"
        trigger={
          <ComposerModelButton
            appearance="text"
            aria-label={t`Change model`}
            className="max-w-56 @min-[48rem]/composer:max-w-72"
            data-tour="model-picker"
            hideSignInBadge={needsSignIn}
            loading={loading}
            option={selected}
            problem={problem}
            shortcut="model-picker"
            type="button"
            variant="ghost"
          />
        }
      />
      {needsSignIn && selected ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              aria-label={t`Sign in to ${ph({ provider: selected.providerName })}`}
              className="h-5 shrink-0 gap-1 rounded bg-warning/15 px-1.5 text-[11px] font-medium leading-none text-warning hover:bg-warning/25 hover:text-warning"
              data-slot="model-choice-auth-state"
              size="xs"
              type="button"
              variant="ghost"
            >
              <TriangleAlertIcon aria-hidden="true" className="size-3 shrink-0" />
              <span>{t`Sign in`}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[26rem] max-w-[calc(100vw-2rem)] border-0 bg-transparent p-0 shadow-none" side="top">
            <ProviderConnectCard
              providers={[
                {
                  id: selected.providerId,
                  label: selected.providerName,
                  description: selected.availabilityDetail || undefined,
                },
              ]}
            />
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
