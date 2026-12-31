import type { PendingInteractionField } from '@clio/core/v3';
import type { ChangeEvent } from 'react';
import { Checkbox } from '@clio/view-kit/react/checkbox';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldTitle,
} from '@clio/view-kit/react/field';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@clio/view-kit/react/cn';
import { fieldTitle, optionLabel } from './question-form-shapes';
import { t } from '@lingui/core/macro';

export function SchemaField({
  compact,
  prefix,
  disabled,
  error,
  field,
  onChange,
  value,
}: {
  /** A single choice's options flow on one line where they fit. */
  compact?: boolean;
  prefix: string;
  disabled?: boolean;
  error?: string;
  field: PendingInteractionField;
  onChange: (value: unknown) => void;
  value: unknown;
}) {
  const id = `elicitation-${prefix}-${field.name}`;
  const enumValues = field.enum ?? [];
  if (field.multi) {
    const selected = Array.isArray(value) ? value : [];
    return (
      <Field className="!w-full scroll-my-6" data-invalid={Boolean(error)}>
        <FieldTitle>{fieldTitle(field)}</FieldTitle>
        {field.description ? <FieldDescription>{field.description}</FieldDescription> : null}
        <div className="grid gap-2" data-slot="checkbox-group">
          {enumValues.map((option, index) => {
            const key = String(option);
            const checked = selected.some((item) => Object.is(item, option));
            return (
              <Label
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50"
                htmlFor={`${id}-${index}`}
                key={key}
              >
                <Checkbox
                  checked={checked}
                  disabled={disabled}
                  id={`${id}-${index}`}
                  onCheckedChange={(next) =>
                    onChange(
                      next === true
                        ? [...selected, option]
                        : selected.filter((item) => !Object.is(item, option)),
                    )
                  }
                />
                <FieldContent>
                  <FieldTitle>{optionLabel(field, key, index)}</FieldTitle>
                </FieldContent>
              </Label>
            );
          })}
        </div>
        <FieldError>{error}</FieldError>
      </Field>
    );
  }
  if (enumValues.length > 0) {
    return (
      <Field className="!w-full scroll-my-6" data-invalid={Boolean(error)}>
        <FieldTitle>{fieldTitle(field)}</FieldTitle>
        {field.description ? <FieldDescription>{field.description}</FieldDescription> : null}
        <RadioGroup
          className={compact ? 'flex flex-wrap gap-x-4 gap-y-1' : undefined}
          disabled={disabled}
          onValueChange={(next) => onChange(enumValues.find((option) => String(option) === next))}
          value={value === undefined ? '' : String(value)}
        >
          {enumValues.map((option, index) => (
            <Label
              className={cn(
                'flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50',
                !compact && 'w-full',
              )}
              htmlFor={`${id}-${index}`}
              key={String(option)}
            >
              <RadioGroupItem id={`${id}-${index}`} value={String(option)} />
              <FieldContent>
                <FieldTitle>{optionLabel(field, option, index)}</FieldTitle>
              </FieldContent>
            </Label>
          ))}
        </RadioGroup>
        <FieldError>{error}</FieldError>
      </Field>
    );
  }
  if (field.type === 'boolean') {
    // Yes and No are separate choices so an unanswered field never reads as "no".
    return (
      <Field className="!w-full scroll-my-6" data-invalid={Boolean(error)}>
        <FieldTitle id={`${id}-title`}>{fieldTitle(field)}</FieldTitle>
        {field.description ? <FieldDescription>{field.description}</FieldDescription> : null}
        <RadioGroup
          aria-invalid={Boolean(error)}
          // i18n-ignore: element id, not copy
          aria-labelledby={`${id}-title`}
          className="flex flex-wrap gap-x-4 gap-y-1"
          disabled={disabled}
          onValueChange={(next) => onChange(next === 'yes')}
          value={value === true ? 'yes' : value === false ? 'no' : ''}
        >
          {(['yes', 'no'] as const).map((option) => (
            <Label
              className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50"
              htmlFor={`${id}-${option}`}
              key={option}
            >
              <RadioGroupItem id={`${id}-${option}`} value={option} />
              <span>{option === 'yes' ? t`Yes` : t`No`}</span>
            </Label>
          ))}
        </RadioGroup>
        <FieldError>{error}</FieldError>
      </Field>
    );
  }
  // MCP's schema does not distinguish single-line from multiline strings.
  // Default an unconstrained string to the compact, predictable input used by
  // native questions; reserve a textarea for an explicitly long field.
  const textarea =
    field.type === 'string' && field.max_length !== undefined && field.max_length > 160;
  const controlProps = {
    'aria-invalid': Boolean(error),
    disabled,
    id,
    maxLength: field.max_length,
    minLength: field.min_length,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
    required: field.required,
    value: value === undefined ? '' : String(value),
  };
  return (
    <Field className="!w-full scroll-my-6" data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{fieldTitle(field)}</FieldLabel>
      {field.description ? <FieldDescription>{field.description}</FieldDescription> : null}
      {textarea ? (
        <Textarea {...controlProps} rows={3} />
      ) : (
        <Input {...controlProps} type={field.type === 'string' ? 'text' : 'number'} />
      )}
      <FieldError>{error}</FieldError>
    </Field>
  );
}
