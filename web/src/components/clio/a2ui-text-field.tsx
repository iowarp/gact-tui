import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { TextFieldApi } from '@a2ui/web_core/v0_9/basic_catalog';
import { useId, type ChangeEvent } from 'react';

// clio-workspace/v1 adds `enabled`: a field that only applies with another choice
// (a spending limit, once the person picks "Ask above a limit") stays shaded until then.
const textFieldApi = {
  ...TextFieldApi,
  schema: TextFieldApi.schema.extend({
    enabled: CommonSchemas.DynamicBoolean.optional(),
  }),
};

/**
 * The basic TextField with `enabled`. It keeps the upstream markup (label, input,
 * first error as a span) so the surface's field rules in `index.css` still style it.
 */
export const ClioTextField = createComponentImplementation(textFieldApi, ({ props }) => {
  const id = useId();
  const disabled = props.enabled === false;
  const error = props.validationErrors?.[0];
  const onChange = (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    props.setValue(event.target.value);
  const type =
    props.variant === 'number' ? 'number' : props.variant === 'obscured' ? 'password' : 'text';
  return (
    <div data-slot="a2ui-text-field" data-disabled={disabled ? '' : undefined}>
      {props.label ? <label htmlFor={id}>{props.label}</label> : null}
      {props.variant === 'longText' ? (
        <textarea id={id} value={props.value ?? ''} onChange={onChange} disabled={disabled} />
      ) : (
        <input
          id={id}
          type={type}
          value={props.value ?? ''}
          onChange={onChange}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
        />
      )}
      {error && !disabled ? <span>{error}</span> : null}
    </div>
  );
});
