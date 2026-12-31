import type { SessionSettings } from '@clio/core/v3';
import { useId, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { SETTING_KEYS, settingSourceText } from '@/lib/session-settings';
import { IconButton } from '@clio/view-kit/react/icon-button';
import type { ChangeSettings } from './session-settings-view';
import { SettingsNumberInput } from './settings-runtime-number';
import { SettingsRow } from './settings-row';
import { t } from '@lingui/core/macro';

interface RowsProps {
  data: SessionSettings;
  change: ChangeSettings;
  editable: (key: string) => boolean;
}

/** How long a turn may show no progress before it is stopped. */
export function TurnTimeoutSetting({ data, change, editable }: RowsProps) {
  const setting = data.settings[SETTING_KEYS.turnTimeout]!;
  const seconds = Number(setting.value);
  const source = settingSourceText(setting);
  return (
    <NumberRow
      description={t`The agent is stopped when it shows no progress for this long. 0 means no limit.`}
      disabled={!editable(SETTING_KEYS.turnTimeout)}
      key={String(setting.value)}
      minimum={0}
      note={seconds === 0 ? t`${source}. No limit` : source}
      onChange={(value) => change({ [SETTING_KEYS.turnTimeout]: value })}
      own={setting.source === 'session'}
      step="any"
      title={t`Time without progress`}
      unit="seconds"
      value={Number.isFinite(seconds) ? seconds : undefined}
    />
  );
}

interface SamplingField {
  name: string;
  title: string;
  description?: string;
  minimum?: number;
  maximum?: number;
  whole?: boolean;
}

const FIRST_FIELDS: readonly SamplingField[] = [
  {
    name: 'temperature',
    title: t`Temperature`,
    description: t`Lower repeats itself more between runs; higher varies more.`,
    minimum: 0,
  },
  {
    name: 'max_tokens',
    title: t`Longest reply`,
    description: t`The most tokens of one model reply.`,
    minimum: 1,
    whole: true,
  },
  {
    name: 'seed',
    title: t`Seed`,
    description: t`The same seed asks the model for the same choices again.`,
    whole: true,
  },
];

const MORE_FIELDS: readonly SamplingField[] = [
  { name: 'top_p', title: t`Top P`, minimum: 0, maximum: 1 },
  { name: 'top_k', title: t`Top K`, minimum: 0, whole: true },
  { name: 'min_p', title: t`Min P`, minimum: 0, maximum: 1 },
  { name: 'presence_penalty', title: t`Presence penalty` },
  { name: 'frequency_penalty', title: t`Frequency penalty` },
  { name: 'repetition_penalty', title: t`Repetition penalty`, minimum: 0 },
];

/** How the model picks its words. An empty field leaves the value to the model. */
export function SamplingSettings({ data, change, editable }: RowsProps) {
  const setting = data.settings[SETTING_KEYS.sampling]!;
  const values = (setting.value ?? {}) as Record<string, unknown>;
  const own = (data.own[SETTING_KEYS.sampling] ?? {}) as Record<string, unknown>;
  const [all, setAll] = useState(false);
  const fields = [
    ...FIRST_FIELDS,
    ...MORE_FIELDS.filter((field) => all || values[field.name] !== undefined),
  ];
  const set = (name: string, value: number | null) => {
    const next = Object.fromEntries(Object.entries(own).filter(([key]) => key !== name));
    if (value !== null) next[name] = value;
    change({ [SETTING_KEYS.sampling]: Object.keys(next).length ? next : null });
  };
  return (
    <>
      {fields.map((field) => {
        const mine = field.name in own;
        const given = values[field.name];
        // The service writes "no value" of its own as a number below the field's range (0 tokens).
        const value =
          !mine && typeof given === 'number' && given < (field.minimum ?? given)
            ? undefined
            : given;
        const note = mine
          ? t`This conversation`
          : value === undefined
            ? t`The model’s own value`
            : settingSourceText({
                ...setting,
                source: setting.source === 'managed' ? 'managed' : 'server',
              });
        return (
          <NumberRow
            description={field.description}
            disabled={!editable(SETTING_KEYS.sampling)}
            key={`${field.name}:${String(value)}`}
            maximum={field.maximum}
            minimum={field.minimum}
            note={note}
            onChange={(next) => set(field.name, next)}
            own={mine}
            step={field.whole ? 1 : 'any'}
            title={field.title}
            value={typeof value === 'number' ? value : undefined}
          />
        );
      })}
      {all || fields.length < FIRST_FIELDS.length + MORE_FIELDS.length ? (
        <Button
          aria-expanded={all}
          className="mt-1.5 -ml-2 cursor-pointer"
          onClick={() => setAll(!all)}
          size="xs"
          variant="ghost"
        >
          {all ? t`Show fewer sampling values` : t`Show more sampling values`}
        </Button>
      ) : null}
    </>
  );
}

/** One number, saved when the field is left or Enter is pressed. */
function NumberRow({
  title,
  description,
  note,
  value,
  own,
  minimum,
  maximum,
  step,
  unit,
  disabled,
  onChange,
}: {
  title: string;
  description?: string;
  note: string;
  value?: number;
  /** The conversation sets it, so it can be given back. */
  own: boolean;
  minimum?: number;
  maximum?: number;
  step: number | 'any';
  unit?: string;
  disabled: boolean;
  /** `null` gives the value back to the service. */
  onChange: (value: number | null) => void;
}) {
  const id = useId();
  const saved = value === undefined ? '' : String(value);
  const [text, setText] = useState(saved);
  const typed = text.trim() === '' ? null : Number(text);
  const outside =
    typed !== null &&
    (!Number.isFinite(typed) ||
      (minimum !== undefined && typed < minimum) ||
      (maximum !== undefined && typed > maximum) ||
      (step === 1 && !Number.isInteger(typed)));
  const low = minimum ?? 0;
  const high = maximum ?? 0;
  const save = () => {
    if (outside || text === saved || (typed === null && !own)) {
      if (typed === null) setText(saved);
      return;
    }
    onChange(typed);
  };
  return (
    <SettingsRow
      description={description}
      error={
        outside
          ? step === 1 && Number.isFinite(typed) && !Number.isInteger(typed)
            ? t`Enter a whole number.`
            : maximum !== undefined
              ? t`Enter a number from ${low} to ${high}.`
              : t`Enter ${low} or more.`
          : undefined
      }
      htmlFor={id}
      inlineControl
      note={note}
      title={title}
    >
      <span
        className="flex items-center gap-1"
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save();
        }}
      >
        {own ? (
          <IconButton
            disabled={disabled}
            icon={<RetryIcon aria-hidden="true" />}
            label={t`Leave ${title} to the service`}
            onClick={() => onChange(null)}
            size="sm"
          />
        ) : null}
        <SettingsNumberInput
          disabled={disabled}
          id={id}
          label={title}
          maximum={maximum}
          minimum={minimum}
          onChange={setText}
          step={step}
          unit={unit}
          value={text}
        />
      </span>
    </SettingsRow>
  );
}
