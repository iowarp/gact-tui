import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { TextFieldApi } from '@a2ui/web_core/v0_9/basic_catalog';
import { useId, type ChangeEvent } from 'react';

// clio-workspace/v1 adds `enabled`, `help` (one-line muted guidance directly under the
// label), and `placeholder`.
const textFieldApi = {
  ...TextFieldApi,
  schema: TextFieldApi.schema.extend({
    enabled: CommonSchemas.DynamicBoolean.optional(),
    help: CommonSchemas.DynamicString.optional(),
    placeholder: CommonSchemas.DynamicString.optional(),
  }),
};

/**
 * The basic TextField with `enabled`, one-line `help` under the label, and
 * `placeholder`. Keeps the upstream input/error span markup so the surface's
 * field rules in `index.css` still style it.
 */
export const ClioTextField = createComponentImplementation(textFieldApi, ({ props }) => {
  const id = useId();
  const helpId = `${id}-help`;
  const disabled = props.enabled === false;
  const error = props.validationErrors?.[0];
  const help = typeof props.help === 'string' && props.help.trim() ? props.help.trim() : undefined;
  const placeholder = typeof props.placeholder === 'string' ? props.placeholder : undefined;
  const onChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    props.setValue(event.target.value);
  const type =
    props.variant === 'number' ? 'number' : props.variant === 'obscured' ? 'password' : 'text';
  return (
    <div data-slot="a2ui-text-field" data-disabled={disabled ? '' : undefined}>
      {props.label ? (
        <label
          className={
            help
              ? 'mb-0.5 block text-sm leading-snug font-medium text-foreground'
              : 'mb-1.5 block text-sm leading-none font-medium text-foreground'
          }
          htmlFor={id}
        >
          {props.label}
        </label>
      ) : null}
      {help ? (
        <p
          className="mb-1.5 text-xs leading-snug text-pretty text-muted-foreground"
          data-slot="a2ui-field-help"
          id={helpId}
        >
          {help}
        </p>
      ) : null}
      {props.variant === 'longText' ? (
        <textarea
          aria-describedby={help ? helpId : undefined}
          disabled={disabled}
          id={id}
          onChange={onChange}
          placeholder={placeholder}
          value={props.value ?? ''}
        />
      ) : (
        <input
          aria-describedby={help ? helpId : undefined}
          aria-invalid={error ? true : undefined}
          disabled={disabled}
          id={id}
          onChange={onChange}
          placeholder={placeholder}
          type={type}
          value={props.value ?? ''}
        />
      )}
      {error && !disabled ? <span>{error}</span> : null}
    </div>
  );
});
