import { CpuIcon } from 'lucide-react';
import { ModelSelectorLogo } from '@/components/ai-elements/model-selector';
import { type ClioModelOption, compactModelName } from '@/lib/model-options';
import { providerLogoId } from '@/lib/provider-presentation';
import { SettingsSelectField } from '@clio/view-kit/react/select-field';
import { ClioModelPicker } from './model-picker';

/** "Provider / model" with the provider's logo; opens the model picker. */
export function ModelSelectField({
  id,
  title,
  options,
  providerId,
  modelId,
  providerName,
  option,
  placeholder,
  catalogStatus,
  onRetryCatalog,
  onChange,
  disabled,
  busy,
  label,
  inherited,
}: {
  id?: string;
  /** The field's accessible name when no `<label for={id}>` names it. */
  label?: string;
  /** The picker's title ("Choose the default model"); also the field's accessible name. */
  title: string;
  options: readonly ClioModelOption[];
  providerId?: string;
  modelId?: string;
  providerName?: string;
  option?: ClioModelOption;
  placeholder: string;
  catalogStatus: 'error' | 'loading' | 'ready';
  onRetryCatalog: (providerId?: string) => void;
  onChange: (choice: ClioModelOption) => void;
  disabled?: boolean;
  /** A save is pending: blocks opening but keeps the field focusable. */
  busy?: boolean;
  /** The value is inherited: show it, but leave the picker without a current row so choosing it pins it. */
  inherited?: boolean;
}) {
  const model = option ? compactModelName(option.id, option.label) : modelId;
  const provider = providerName ?? option?.providerName;
  return (
    <ClioModelPicker
      catalogStatus={catalogStatus}
      model={inherited ? undefined : (option?.id ?? modelId)}
      onChange={onChange}
      onRetryCatalog={onRetryCatalog}
      options={options}
      provider={providerId}
      title={title}
      trigger={
        <SettingsSelectField
          aria-label={label}
          busy={busy}
          disabled={disabled}
          icon={
            providerId ? (
              <ModelSelectorLogo className="size-3.5" provider={providerLogoId(providerId)} />
            ) : (
              <CpuIcon />
            )
          }
          id={id}
          placeholder={placeholder}
          data-hint={model ? `${provider ? `${provider} / ` : ''}${model}` : placeholder}
          value={
            model ? (
              <>
                {provider ? (
                  <>
                    <span data-slot="model-select-provider">{provider}</span>
                    <span className="px-1 text-faint">/</span>
                  </>
                ) : null}
                <span data-slot="model-select-name">{model}</span>
              </>
            ) : undefined
          }
        />
      }
    />
  );
}
