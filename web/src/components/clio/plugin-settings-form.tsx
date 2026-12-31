import type { PluginSetting, PluginSettingValue } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Switch } from '@/components/ui/switch';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { formatNumber } from '@clio/view-kit/react/locale-format';
import { useConnectionSettings } from '@/providers/connection-provider';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { t } from '@lingui/core/macro';

/** A setting's default as a person reads it. */
function defaultText(value: PluginSettingValue): string {
  if (typeof value === 'boolean') return value ? t`Its default is on.` : t`Its default is off.`;
  if (value === '') return t`It is empty by default.`;
  return t`Its default is ${typeof value === 'number' ? formatNumber(value, 20) : value}.`;
}

/**
 * What the person can set for a plugin, as its author declared it: text, a number, on or off.
 * A change counts from the next time the plugin reads it. A plugin with none shows nothing.
 */
export function PluginSettingsForm({
  marketplace,
  plugin,
}: {
  marketplace: string;
  plugin: string;
}) {
  const id = useId();
  const repository = useRepository();
  const { settings: connection } = useConnectionSettings();
  const read = useQuery({
    queryKey: ['plugin-settings', connectionScope(connection), marketplace, plugin],
    queryFn: ({ signal }) => repository.pluginSettings(marketplace, plugin, signal),
  });
  if (read.isError) {
    return (
      <div role="alert">
        <p className="text-destructive">{t`Its settings could not be read.`}</p>
        <TechnicalDetails title={t`Technical details`}>
          <p className="break-words">{read.error.message}</p>
        </TechnicalDetails>
        <Button onClick={() => void read.refetch()} size="xs" type="button" variant="outline">
          {t`Try again`}
        </Button>
      </div>
    );
  }
  if (!read.data?.length) return null;
  return (
    <section
      aria-labelledby={id}
      className="grid min-w-0 gap-2 text-menu"
      data-slot="plugin-settings"
    >
      <h3 className="font-medium text-foreground" id={id}>
        {t`Its settings`}
      </h3>
      <div className="grid min-w-0 gap-3">
        {read.data.map((setting) => (
          <SettingField
            // A value set elsewhere starts the field again.
            key={`${setting.name}:${String(setting.value)}`}
            marketplace={marketplace}
            plugin={plugin}
            setting={setting}
          />
        ))}
      </div>
    </section>
  );
}

function SettingField({
  marketplace,
  plugin,
  setting,
}: {
  marketplace: string;
  plugin: string;
  setting: PluginSetting;
}) {
  const id = useId();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings: connection } = useConnectionSettings();
  const { name, title, description, value, default: usual } = setting;
  const [typed, setTyped] = useState(String(value));
  const save = useMutation({
    mutationFn: (next: PluginSettingValue | null) =>
      repository.setPluginSetting(marketplace, plugin, name, next),
    onSuccess: (rows) =>
      queryClient.setQueryData(
        ['plugin-settings', connectionScope(connection), marketplace, plugin],
        rows,
      ),
  });
  const hint = `${id}-hint`;
  const number = typeof usual === 'number';
  const next = number ? Number(typed) : typed;
  const invalid = number && (typed.trim() === '' || !Number.isFinite(next));
  const dirty = typed !== String(value);
  const label = title || name;
  return (
    <form
      className="grid min-w-0 gap-1"
      data-slot="plugin-setting"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (dirty && !invalid) save.mutate(next);
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <label className="min-w-0 flex-1 break-words" htmlFor={id}>
          {label}
        </label>
        {typeof usual === 'boolean' ? (
          <Switch
            aria-describedby={hint}
            checked={value === true}
            disabled={save.isPending}
            id={id}
            onCheckedChange={(on) => save.mutate(on)}
          />
        ) : null}
      </div>
      {typeof usual === 'boolean' ? null : (
        <div className="flex min-w-0 items-center gap-2">
          <Input
            aria-describedby={hint}
            aria-invalid={invalid || undefined}
            className="h-8 min-w-0"
            disabled={save.isPending}
            id={id}
            inputMode={number ? 'decimal' : undefined}
            onChange={(event) => setTyped(event.target.value)}
            value={typed}
          />
          <Button
            aria-label={t`Save ${label}`}
            disabled={!dirty || invalid || save.isPending}
            size="sm"
            type="submit"
          >
            {t`Save`}
          </Button>
        </div>
      )}
      <p className="text-xs break-words text-muted-foreground" id={hint}>
        {invalid ? t`Write a number.` : [description, defaultText(usual)].filter(Boolean).join(' ')}
        {setting.set ? (
          <>
            {' '}
            <button
              aria-label={t`Use the default for ${label}`}
              className="cursor-pointer text-primary underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
              disabled={save.isPending}
              onClick={() => save.mutate(null)}
              type="button"
            >
              {t`Use the default`}
            </button>
          </>
        ) : null}
      </p>
      {save.isError ? (
        <p className="text-xs break-words text-destructive" role="alert">
          {t`It was not saved: ${save.error.message}`}
        </p>
      ) : null}
    </form>
  );
}
