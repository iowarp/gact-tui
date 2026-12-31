import type { AgentResolution, SessionModelChoice, SessionSettings } from '@clio/core/v3';
import { BotIcon, CpuIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useProviderGroups } from '@/hooks/use-provider-groups';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { MAIN_MODEL, SETTING_KEYS, modelChoice, settingSourceText } from '@/lib/session-settings';
import { findHeldModelOption, findSelectedModelOption } from '@/lib/model-options';
import { ClioModelPicker } from './model-picker';
import { SettingsSelectField } from '@clio/view-kit/react/select-field';
import { IconButton } from '@clio/view-kit/react/icon-button';
import type { ChangeSettings } from './session-settings-view';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { ChoicePicker, type PickerOption } from '@clio/view-kit/react/option-picker';
import { t } from '@lingui/core/macro';

/** The model of CLIO's helper work, and of each subagent started without naming one. */
export function SessionSettingsModels({
  data,
  change,
  editable,
  resolution,
}: {
  data: SessionSettings;
  change: ChangeSettings;
  editable: (key: string) => boolean;
  resolution?: AgentResolution;
}) {
  const fast = data.settings[SETTING_KEYS.fastModel];
  const subagents = data.settings[SETTING_KEYS.subagents];
  if (!fast && !subagents) return null;
  const chosen = (data.own[SETTING_KEYS.subagents] ?? {}) as Record<string, unknown>;
  const effective = (subagents?.value ?? {}) as Record<string, unknown>;
  const names = [
    ...new Set([...(resolution?.subagents ?? []).map((row) => row.id), ...Object.keys(effective)]),
  ].sort((a, b) => a.localeCompare(b));
  const setSubagent = (name: string, value: unknown) => {
    const next = Object.fromEntries(Object.entries(chosen).filter(([key]) => key !== name));
    if (value !== undefined) next[name] = value;
    change({ [SETTING_KEYS.subagents]: Object.keys(next).length ? next : null });
  };
  return (
    <>
      <SettingsGroupLabel>{t`Models for other work`}</SettingsGroupLabel>
      {fast ? (
        <SettingsRow
          description={t`Writes titles, judges goals and explores files. The conversation keeps its own model.`}
          note={
            modelChoice(fast.value)
              ? settingSourceText(fast)
              : t`None chosen. This work runs on the conversation’s model.`
          }
          title={t`Fast model`}
        >
          <ModelField
            disabled={!editable(SETTING_KEYS.fastModel)}
            name={t`Fast model`}
            onChoose={(model) => change({ [SETTING_KEYS.fastModel]: model })}
            value={modelChoice(fast.value)}
          />
          {fast.source === 'session' ? (
            <IconButton
              disabled={!editable(SETTING_KEYS.fastModel)}
              icon={<RetryIcon aria-hidden="true" />}
              label={t`Use the service’s fast model`}
              onClick={() => change({ [SETTING_KEYS.fastModel]: null })}
              size="sm"
            />
          ) : null}
        </SettingsRow>
      ) : null}
      {subagents
        ? names.map((name) => (
            <SubagentModel
              disabled={!editable(SETTING_KEYS.subagents)}
              key={name}
              name={name}
              note={name in effective ? settingSourceText(subagents) : t`The subagent’s own choice`}
              onChange={(value) => setSubagent(name, value)}
              value={effective[name]}
            />
          ))
        : null}
    </>
  );
}

type SubagentChoice = 'own' | 'main' | 'named';

function SubagentModel({
  name,
  value,
  note,
  disabled,
  onChange,
}: {
  name: string;
  /** `main`, a model, or `undefined` when the conversation names none. */
  value: unknown;
  note: string;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  // Choosing "a model" only opens the picker beside it; the picked model is what is saved.
  const [picking, setPicking] = useState(false);
  const model = modelChoice(value);
  const saved: SubagentChoice = value === MAIN_MODEL ? 'main' : model ? 'named' : 'own';
  const choice = picking ? 'named' : saved;
  const options: PickerOption<SubagentChoice>[] = [
    {
      value: 'own',
      label: t`Its own choice`,
      description: t`What the subagent prefers, else the agent’s model.`,
      icon: BotIcon,
    },
    {
      value: 'main',
      label: t`The agent’s model`,
      description: t`Follows the model of this conversation.`,
      icon: CpuIcon,
    },
    {
      value: 'named',
      label: t`One model`,
      description: t`Choose the model it runs on.`,
      icon: CpuIcon,
    },
  ];
  const current = options.find((option) => option.value === choice)!;
  return (
    <SettingsRow note={note} title={t`Subagent ${name}`}>
      <span className="grid w-full min-w-0 gap-1.5">
        <ChoicePicker<SubagentChoice>
          disabled={disabled}
          icon={current.icon}
          isDefault={choice === 'own'}
          label={current.label}
          name={t`Model of ${name}`}
          onChoose={(next) => {
            setPicking(next === 'named' && saved !== 'named');
            if (next === 'main') onChange(MAIN_MODEL);
            if (next === 'own' && saved !== 'own') onChange(undefined);
          }}
          options={options}
          search={t`Model of ${name}`}
          selected={choice}
        />
        {choice === 'named' ? (
          <ModelField
            disabled={disabled}
            name={t`Model ${name} runs on`}
            onChoose={(next) => {
              setPicking(false);
              onChange(next);
            }}
            value={model}
          />
        ) : null}
      </span>
    </SettingsRow>
  );
}

/** The one model picker behind a select-shaped field. */
function ModelField({
  name,
  value,
  disabled,
  onChoose,
}: {
  name: string;
  value?: SessionModelChoice;
  disabled: boolean;
  onChoose: (model: SessionModelChoice) => void;
}): ReactNode {
  const { options, catalog } = useProviderGroups();
  const option =
    findSelectedModelOption(options, value?.provider_id, value?.model_id) ??
    findHeldModelOption(options, value?.provider_id, value?.model_id);
  const text = option ? `${option.providerName} / ${option.label}` : (value?.model_id ?? '');
  return (
    <ClioModelPicker
      catalogStatus={catalog.isPending ? 'loading' : catalog.isError ? 'error' : 'ready'}
      model={value?.model_id}
      onChange={(choice) => onChoose({ provider_id: choice.providerId, model_id: choice.id })}
      onRetryCatalog={() => void catalog.refetch()}
      options={options}
      provider={value?.provider_id}
      title={name}
      trigger={
        <SettingsSelectField
          aria-label={text ? `${name}: ${text}` : name}
          disabled={disabled}
          icon={<CpuIcon />}
          placeholder={t`Choose a model`}
          value={text || undefined}
          wrap
        />
      }
    />
  );
}
