import type {
  PluginRole,
  PluginRoleModel,
  PluginSetting,
  PluginSettings,
  PluginSettingValue,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Switch } from '@/components/ui/switch';
import { useProviderGroups } from '@/hooks/use-provider-groups';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { formatNumber } from '@clio/view-kit/react/locale-format';
import { useConnectionSettings } from '@/providers/connection-provider';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { t } from '@lingui/core/macro';
import { ModelSelectField } from './model-select-field';

/** A setting's default as a person reads it. */
function defaultText(value: PluginSettingValue): string {
  if (typeof value === 'boolean') return value ? t`Its default is on.` : t`Its default is off.`;
  if (value === '') return t`It is empty by default.`;
  return t`Its default is ${typeof value === 'number' ? formatNumber(value, 20) : value}.`;
}

/** What a role runs on until the person chooses. */
function usualModel({ prefers }: PluginRole): string {
  const { model, provider, role } = prefers;
  if (model) return t`Suggested: ${provider ? `${provider}/${model}` : model}`;
  if (role) return t`The helper model for ${role}`;
  return t`The conversation's model`;
}

/** Saves one choice; the answer has every setting and role as they are now. */
function useChoice<T>(
  marketplace: string,
  plugin: string,
  send: (choice: T) => Promise<PluginSettings>,
) {
  const queryClient = useQueryClient();
  const { settings: connection } = useConnectionSettings();
  return useMutation({
    mutationFn: send,
    onSuccess: (now) =>
      queryClient.setQueryData(
        ['plugin-settings', connectionScope(connection), marketplace, plugin],
        now,
      ),
  });
}

/**
 * What the person can set for a plugin, as its author declared it: text, a number, on or off,
 * and the model of each job it has one for. A change counts from the next time the plugin reads
 * it. A plugin with none shows nothing.
 */
export function PluginSettingsForm({
  marketplace,
  plugin,
}: {
  marketplace: string;
  plugin: string;
}) {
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
  if (!read.data) return null;
  const { settings, roles } = read.data;
  return (
    <>
      {settings.length ? (
        <Choices heading={t`Its settings`} slot="plugin-settings">
          {settings.map((setting) => (
            <SettingField
              // A value set elsewhere starts the field again.
              key={`${setting.name}:${String(setting.value)}`}
              marketplace={marketplace}
              plugin={plugin}
              setting={setting}
            />
          ))}
        </Choices>
      ) : null}
      {roles.length ? (
        <Choices heading={t`Its models`} slot="plugin-roles">
          {roles.map((role) => (
            <RoleField key={role.name} marketplace={marketplace} plugin={plugin} role={role} />
          ))}
        </Choices>
      ) : null}
    </>
  );
}

function Choices({
  heading,
  slot,
  children,
}: {
  heading: string;
  slot: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2 text-menu" data-slot={slot}>
      <h3 className="font-medium text-foreground" id={id}>
        {heading}
      </h3>
      <div className="grid min-w-0 gap-3">{children}</div>
    </section>
  );
}

/** Goes back from what the person chose. */
function UseDefault({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={t`Use the default for ${label}`}
      className="cursor-pointer text-primary underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {t`Use the default`}
    </button>
  );
}

function NotSaved({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <p className="text-xs break-words text-destructive" role="alert">
      {t`It was not saved: ${error.message}`}
    </p>
  );
}

function RoleField({
  marketplace,
  plugin,
  role,
}: {
  marketplace: string;
  plugin: string;
  role: PluginRole;
}) {
  const id = useId();
  const repository = useRepository();
  const { options, catalog } = useProviderGroups();
  const save = useChoice(marketplace, plugin, (model: PluginRoleModel | null) =>
    repository.setPluginRole(marketplace, plugin, role.name, model),
  );
  const { model } = role;
  const label = role.title || role.name;
  return (
    <div className="grid min-w-0 gap-1" data-slot="plugin-role">
      <label className="min-w-0 break-words" htmlFor={id}>
        {label}
      </label>
      {/* A long model name does not widen the page. */}
      <div className="flex min-w-0 [contain:inline-size]">
        <ModelSelectField
          busy={save.isPending}
          catalogStatus={catalog.isPending ? 'loading' : catalog.isError ? 'error' : 'ready'}
          id={id}
          label={label}
          modelId={model?.model_id}
          onChange={(chosen) =>
            save.mutate({ provider_id: chosen.providerId, model_id: chosen.id })
          }
          onRetryCatalog={() => void catalog.refetch()}
          option={options.find(
            (known) => known.providerId === model?.provider_id && known.id === model.model_id,
          )}
          options={options}
          placeholder={usualModel(role)}
          providerId={model?.provider_id}
          title={t`Choose the model for ${label}`}
        />
      </div>
      <p className="text-xs break-words text-muted-foreground">
        {role.description}
        {model ? (
          <>
            {' '}
            <UseDefault disabled={save.isPending} label={label} onClick={() => save.mutate(null)} />
          </>
        ) : null}
      </p>
      <NotSaved error={save.error} />
    </div>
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
  const { name, title, description, value, default: usual } = setting;
  const [typed, setTyped] = useState(String(value));
  const save = useChoice(marketplace, plugin, (next: PluginSettingValue | null) =>
    repository.setPluginSetting(marketplace, plugin, name, next),
  );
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
            <UseDefault disabled={save.isPending} label={label} onClick={() => save.mutate(null)} />
          </>
        ) : null}
      </p>
      <NotSaved error={save.error} />
    </form>
  );
}
