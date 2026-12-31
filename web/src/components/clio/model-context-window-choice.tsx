import type { ContextControls, ProviderCatalog } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { createElement, useState, type SyntheticEvent } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import {
  formatContextSize,
  type ModelCapabilityTag,
} from '@/lib/model-capability-tags';
import {
  CLAUDE_CODE_STANDARD_CONTEXT,
  type ClioModelOption,
} from '@/lib/model-options';
import { queryKeys } from '@/lib/query-keys';
import {
  beginQueryWrite,
  finishQueryWriteError,
  finishQueryWriteSuccess,
  type QueryWriteTicket,
} from '@/lib/query-write-ownership';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { tagIcon } from './model-capability-tag-icons';
import { ph, t } from '@lingui/core/macro';

const CLAUDE_CODE_EXTENDED_CONTEXT = 1_000_000;

/**
 * Keep pointer and click events inside the context badge / popover from
 * reaching the parent picker row (React events bubble through Radix portals,
 * and a click reaching CascaderItem would select the model and close the picker).
 */
function contain(event: SyntheticEvent): void {
  event.stopPropagation();
}

function patchCatalogContextControls(
  catalog: ProviderCatalog | undefined,
  providerId: string,
  modelId: string,
  controls: ContextControls,
): ProviderCatalog | undefined {
  if (!catalog) return catalog;
  let changed = false;
  const providers = catalog.providers.map((provider) => {
    if (provider.id !== providerId) return provider;
    const models = provider.models.map((model) => {
      if (model.model_id !== modelId) return model;
      changed = true;
      return { ...model, context_controls: controls };
    });
    return { ...provider, models };
  });
  return changed ? { ...catalog, providers } : catalog;
}

interface ModelContextWindowChoiceProps {
  choice: ClioModelOption;
  contextWindow: number;
  contextTag?: ModelCapabilityTag;
}

/**
 * Clickable context-window badge on a Claude Code model picker row.
 *
 * Clicking opens a compact popover to switch that model between its full 1M
 * default and the standard 200K window without adding duplicate rows or
 * closing the model picker.
 */
export function ModelContextWindowChoice({
  choice,
  contextWindow,
  contextTag,
}: ModelContextWindowChoiceProps) {
  const [open, setOpen] = useState(false);
  const repository = useRepository();
  const client = useQueryClient();
  const { settings } = useConnectionSettings();

  const maximum =
    choice.contextControls?.maximum ?? choice.nativeContextWindow ?? CLAUDE_CODE_EXTENDED_CONTEXT;
  const current = choice.contextControls?.current ?? contextWindow;
  const isStandard = current <= CLAUDE_CODE_STANDARD_CONTEXT;

  const { canApplyLiveUi, captureOrigin, scope } = useConnectionActionOrigin();
  const mutation = useMutation({
    mutationFn: (target: 'max' | 'standard') =>
      repository.saveWorkingContext(
        choice.providerId,
        target === 'max'
          ? { model: choice.id, choice: 'max' }
          : { model: choice.id, choice: 'number', tokens: CLAUDE_CODE_STANDARD_CONTEXT },
      ),
    onMutate: () => {
      const origin = captureOrigin();
      const targetKey = queryKeys.workingContext(
        origin.endpoint,
        origin.scope,
        choice.providerId,
        choice.id,
      );
      const ticket: QueryWriteTicket = beginQueryWrite(client, targetKey);
      return { origin, targetKey, ticket };
    },
    onSuccess: (saved, _target, context) => {
      const targetEndpoint = context?.origin.endpoint ?? settings.endpoint;
      const targetScope = context?.origin.scope ?? scope;
      const catalogKey = queryKeys.providerCatalog(targetEndpoint, targetScope);
      const targetKey =
        context?.targetKey ??
        queryKeys.workingContext(targetEndpoint, targetScope, choice.providerId, choice.id);
      const commit = () => {
        client.setQueryData<ProviderCatalog>(catalogKey, (previous) =>
          patchCatalogContextControls(previous, choice.providerId, choice.id, saved),
        );
        client.setQueryData(targetKey, saved);
        void client.invalidateQueries({ queryKey: catalogKey });
        void client.invalidateQueries({ queryKey: ['context'] });
      };
      if (context?.ticket) {
        finishQueryWriteSuccess(client, context.ticket, commit);
      } else {
        commit();
      }
      if (canApplyLiveUi(context?.origin)) setOpen(false);
    },
    onError: (error, _target, context) => {
      if (context?.ticket) {
        finishQueryWriteError(
          client,
          context.ticket,
          error instanceof Error ? error.message : String(error),
          { retainError: false },
        );
      }
    },
  });

  const formattedCurrent = formatContextSize(current);
  const formattedMax = formatContextSize(maximum);
  const formattedStandard = formatContextSize(CLAUDE_CODE_STANDARD_CONTEXT);
  const hint = t`Context window: ${ph({ current: formattedCurrent })} — click to switch between ${ph({ max: formattedMax })} and ${ph({ standard: formattedStandard })}`;

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={hint}
          className={cn(
            'inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-[1px] font-mono text-caption text-muted-foreground tabular-nums transition-colors',
            'hover:bg-background hover:text-foreground hover:ring-1 hover:ring-border',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'data-[state=open]:bg-background data-[state=open]:text-foreground data-[state=open]:ring-1 data-[state=open]:ring-border',
          )}
          data-hint={open ? undefined : hint}
          data-slot="model-context-badge-trigger"
          data-tag={contextTag ? `context:${contextTag.value}` : undefined}
          onClick={contain}
          onMouseDown={contain}
          onMouseUp={contain}
          onPointerDown={contain}
          type="button"
        >
          {contextTag ? createElement(tagIcon(contextTag), { 'aria-hidden': true }) : null}
          <span>{formattedCurrent}</span>
          <ChevronDownIcon aria-hidden="true" className="size-2.5 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={t`Context window for ${ph({ name: choice.label })}`}
        className="w-48 p-1 text-menu shadow-md"
        collisionPadding={8}
        data-overlay-layer="nested"
        data-slot="model-context-popover"
        onClick={contain}
        onEscapeKeyDown={(event) => {
          event.stopPropagation();
        }}
        onMouseDown={contain}
        onMouseUp={contain}
        onPointerDown={contain}
        side="bottom"
        sideOffset={6}
      >
        <div className="px-2 py-1 text-caption font-medium text-muted-foreground">
          {t`Context window`}
        </div>
        <div className="flex flex-col gap-0.5" role="menu">
          <button
            aria-checked={!isStandard}
            className={cn(
              'flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-start text-sm transition-colors',
              'hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none',
              !isStandard && 'text-accent-foreground',
            )}
            data-slot="context-window-option-max"
            disabled={mutation.isPending}
            onClick={(event) => {
              event.stopPropagation();
              if (!isStandard) {
                setOpen(false);
                return;
              }
              mutation.mutate('max');
            }}
            role="menuitemradio"
            type="button"
          >
            <span aria-hidden="true" className="grid w-3.5 shrink-0 place-items-center">
              {!isStandard ? <CheckIcon className="size-3.5" /> : null}
            </span>
            <span className="font-mono font-medium tabular-nums">{formattedMax}</span>
            <span className="ms-auto text-caption text-muted-foreground">{t`Default`}</span>
          </button>
          <button
            aria-checked={isStandard}
            className={cn(
              'flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-start text-sm transition-colors',
              'hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none',
              isStandard && 'text-accent-foreground',
            )}
            data-slot="context-window-option-standard"
            disabled={mutation.isPending}
            onClick={(event) => {
              event.stopPropagation();
              if (isStandard) {
                setOpen(false);
                return;
              }
              mutation.mutate('standard');
            }}
            role="menuitemradio"
            type="button"
          >
            <span aria-hidden="true" className="grid w-3.5 shrink-0 place-items-center">
              {isStandard ? <CheckIcon className="size-3.5" /> : null}
            </span>
            <span className="font-mono font-medium tabular-nums">{formattedStandard}</span>
            <span className="ms-auto text-caption text-muted-foreground">{t`Standard`}</span>
          </button>
        </div>
        {mutation.error ? (
          <p className="px-2 pt-1 text-caption text-destructive">{mutation.error.message}</p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
