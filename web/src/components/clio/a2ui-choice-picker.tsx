import { ChoicePicker as BasicChoicePicker, createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { ChoicePickerApi } from '@a2ui/web_core/v0_9/basic_catalog';
import { useId, useState } from 'react';
import { z } from 'zod';
import { CheckIcon, ChevronsUpDownIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { FieldError } from '@/components/ui/field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SegmentedControl } from '@clio/view-kit/react/segmented-control';
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandItem,
} from '@/components/ui/command';
import { plural, t } from '@lingui/core/macro';

const INLINE_OPTION_LIMIT = 8;
// Single-choice chip pickers render as the app's wrapping segmented control up to the inline limit.
const SEGMENTED_OPTION_LIMIT = INLINE_OPTION_LIMIT;

const upstreamOptions = ChoicePickerApi.schema.shape.options;
// The workspace catalog's ChoiceOption: the service bounds a value at 1–128 characters
// and an option may carry a one-line description, an icon and a tone. Upstream's option
// is strict {label, value}, so without these a declared option failed validation.
const choicePickerApi = {
  ...ChoicePickerApi,
  schema: ChoicePickerApi.schema.extend({
    help: CommonSchemas.DynamicString.optional(),
    options: z
      .array(
        upstreamOptions.element.extend({
          value: z.string().min(1).max(128),
          description: z.string().max(500).optional(),
          icon: z.string().optional(),
          tone: z.enum(['neutral', 'positive', 'warning', 'negative']).optional(),
        }),
      )
      .describe(upstreamOptions.description ?? ''),
  }),
};

/** Keep small choice groups familiar; large groups become searchable dropdowns. */
export const ClioChoicePicker = createComponentImplementation(
  choicePickerApi,
  ({ props, context, buildChild }) => {
    const [open, setOpen] = useState(false);
    const popupId = useId();
    const options = (props.options ?? []).map((option) => ({
      ...option,
      label: context.dataContext.resolveDynamicValue<string>(option.label),
    }));
    const errors = (props.validationErrors ?? []).filter(
      (message): message is string => typeof message === 'string',
    );
    const fieldError = errors.length ? (
      <FieldError errors={errors.map((message) => ({ message }))} />
    ) : null;
    const values = Array.isArray(props.value)
      ? props.value
      : typeof props.value === 'string'
        ? [props.value]
        : [];
    const help =
      typeof props.help === 'string' && props.help.trim() ? props.help.trim() : undefined;
    if (
      props.displayStyle === 'chips' &&
      props.variant !== 'multipleSelection' &&
      options.length >= 2 &&
      options.length <= SEGMENTED_OPTION_LIMIT
    ) {
      return (
        <div
          className="min-w-0 space-y-1.5"
          data-slot="a2ui-choice-field"
          data-invalid={errors.length ? 'true' : undefined}
        >
          {props.label || help ? (
            <div className="grid gap-0.5">
              {props.label ? <p className="text-sm leading-snug font-medium">{props.label}</p> : null}
              {help ? <p className="text-xs leading-snug text-pretty text-muted-foreground">{help}</p> : null}
            </div>
          ) : null}
          <SegmentedControl
            label={props.label || t`Options`}
            radiogroup
            wrap
            options={options.map((option) => ({ value: option.value, label: option.label }))}
            value={values[0] ?? ''}
            onValueChange={(value) => props.setValue([value])}
          />
          {fieldError}
        </div>
      );
    }
    if (options.length <= INLINE_OPTION_LIMIT) {
      // The upstream picker ignores its failed `checks`; mark it and show them here.
      const Original = BasicChoicePicker.render;
      return (
        <div
          className="min-w-0 space-y-1.5"
          data-slot="a2ui-choice-field"
          data-invalid={errors.length ? 'true' : undefined}
        >
          {help ? <p className="text-xs leading-snug text-pretty text-muted-foreground">{help}</p> : null}
          <Original context={context} buildChild={buildChild} />
          {fieldError}
        </div>
      );
    }
    const selected = options.filter((option) => values.includes(option.value));
    const label = props.label;
    const caption =
      selected.length > 2
        ? plural(selected.length, { one: '# selected', other: '# selected' })
        : selected.map((option) => option.label).join(', ') || t`Choose…`;
    return (
      <div className="min-w-0 space-y-1.5" data-slot="a2ui-searchable-choice">
        {props.label || help ? (
          <div className="grid gap-0.5">
            {props.label ? <p className="text-sm leading-snug font-medium">{props.label}</p> : null}
            {help ? <p className="text-xs leading-snug text-pretty text-muted-foreground">{help}</p> : null}
          </div>
        ) : null}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              aria-label={props.label || t`Choose options`}
              aria-expanded={open}
              aria-controls={open ? popupId : undefined}
              role="combobox"
              variant="outline"
              aria-invalid={errors.length ? true : undefined}
              className="w-full cursor-pointer justify-between"
            >
              <span
                className="truncate"
                data-hint={selected.map((option) => option.label).join(', ')}
              >
                {caption}
              </span>
              <ChevronsUpDownIcon aria-hidden="true" className="size-4 shrink-0" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            id={popupId}
            aria-label={label ? t`${label} choices` : t`Options choices`}
            className="w-(--radix-popover-trigger-width) min-w-64 max-w-[90vw] p-0"
            align="start"
          >
            <Command
              label={label ? t`Search ${label}` : t`Search options`}
              filter={(value, search, keywords) =>
                [value, ...(keywords ?? [])].some((text) =>
                  text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
                )
                  ? 1
                  : 0
              }
            >
              <CommandInput
                aria-label={label ? t`Search ${label}` : t`Search options`}
                placeholder={label ? t`Search ${label}…` : t`Search options…`}
              />
              <CommandList className="max-h-72">
                <CommandEmpty>{t`No matching options.`}</CommandEmpty>
                {options.map((option) => {
                  const isPicked = values.includes(option.value);
                  return (
                    <CommandItem
                      className={isPicked ? 'cursor-pointer items-start bg-accent/50' : 'cursor-pointer items-start'}
                      key={option.value}
                      value={option.value}
                      keywords={[option.label, ...(option.description ? [option.description] : [])]}
                      onSelect={() => {
                        const exclusive = props.variant === 'mutuallyExclusive';
                        props.setValue(
                          exclusive
                            ? [option.value]
                            : isPicked
                              ? values.filter((value) => value !== option.value)
                              : [...values, option.value],
                        );
                        if (exclusive) setOpen(false);
                      }}
                    >
                      <CheckIcon
                        aria-hidden="true"
                        className={isPicked ? 'mt-0.5 size-4 shrink-0 text-primary' : 'mt-0.5 size-4 shrink-0 opacity-0'}
                      />
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span className="truncate font-medium text-foreground">{option.label}</span>
                        {option.description ? (
                          <span className="text-xs leading-snug text-pretty text-muted-foreground">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {fieldError}
      </div>
    );
  },
);
