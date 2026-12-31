import { Input } from '@clio/view-kit/react/input';
import { formatTokens, modelEffectiveContext } from './context-control-model';
import { SettingsChoice, SettingsRow } from './settings-row';
import type { WorkingContextState } from './use-working-context';
import { ph, t } from '@lingui/core/macro';

/**
 * Context size as one setting row: Max or a typed number. The context in force
 * shows under the label only when it differs from the field. A change applies
 * from the next turn.
 */
export function WorkingContextRow({ state }: { state: WorkingContextState }) {
  const { current, value, draft, setDraft, error, saving } = state;
  const effective = modelEffectiveContext(current);
  const shown =
    value.choice === 'number'
      ? value.tokens
      : value.choice === 'max' && current.maximum !== undefined
        ? String(current.maximum)
        : '';
  const inForce =
    effective?.length !== undefined && String(effective.length) !== shown
      ? effective.length
      : undefined;
  return (
    <SettingsRow
      dirty={Boolean(draft)}
      error={error}
      htmlFor="working-context-tokens"
      info={
        current.maximum_reason
          ? t`How much of the conversation this model is given each turn. Compaction keeps the conversation within it. A change applies from the next turn. Max: ${ph({ reason: current.maximum_reason })}.`
          : t`How much of the conversation this model is given each turn. Compaction keeps the conversation within it. A change applies from the next turn. Max: the model’s maximum.`
      }
      note={
        inForce !== undefined ? (
          <span data-slot="context-effective" data-hint={effective?.reason}>
            {t`In force: ${ph({ tokens: formatTokens(inForce) })} tokens`}
          </span>
        ) : undefined
      }
      title={t`Context size`}
    >
      <SettingsChoice
        id="working-context-choice"
        label={t`Context size choice`}
        onChange={(choice) =>
          setDraft(
            choice === 'max'
              ? { choice: 'max', tokens: '', strategy: '' }
              : {
                  choice: 'number',
                  tokens: value.tokens || String(current.current ?? current.maximum ?? ''),
                  strategy: '',
                },
          )
        }
        options={[
          { value: 'max', label: t`Max`, description: t`The model’s maximum` },
          { value: 'number', label: t`Number`, description: t`A typed number of tokens` },
        ]}
        value={value.choice === 'number' ? 'number' : 'max'}
      />
      <Input
        aria-invalid={error ? true : undefined}
        className="h-[1.875rem] w-28 shrink-0 text-menu tabular-nums"
        disabled={saving}
        id="working-context-tokens"
        inputMode="numeric"
        max={current.maximum}
        min={current.minimum}
        onChange={(event) =>
          setDraft({ choice: 'number', tokens: event.target.value, strategy: '' })
        }
        placeholder={t`Tokens`}
        step={1}
        type="number"
        value={shown}
      />
    </SettingsRow>
  );
}
