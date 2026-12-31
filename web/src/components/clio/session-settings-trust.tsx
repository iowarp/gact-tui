import { unattendedTrustSchema, type SessionSettings } from '@clio/core/v3';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { SETTING_KEYS, settingSourceText } from '@/lib/session-settings';
import { IconButton } from '@clio/view-kit/react/icon-button';
import type { ChangeSettings } from './session-settings-view';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { UNATTENDED_TRUST_OPTIONS } from './unattended-trust-options';
import { t } from '@lingui/core/macro';

/** What answers when a plugin needs the person's trust and nobody is asked. */
export function UnattendedTrustSetting({
  data,
  change,
  editable,
}: {
  data: SessionSettings;
  change: ChangeSettings;
  editable: (key: string) => boolean;
}) {
  const setting = data.settings[SETTING_KEYS.unattendedTrust];
  const value = unattendedTrustSchema.safeParse(setting?.value).data;
  const chosen = UNATTENDED_TRUST_OPTIONS.find((option) => option.value === value);
  if (!setting || !chosen) return null;
  const disabled = !editable(SETTING_KEYS.unattendedTrust);
  return (
    <>
      <SettingsGroupLabel>{t`Trust in plugins`}</SettingsGroupLabel>
      <SettingsRow
        description={t`On Automatic, and in a script, nobody is asked whether to trust a plugin, a site it wants to reach or a sign-in it wants to use. This answers instead.`}
        htmlFor="unattended-trust"
        note={`${chosen.description} ${settingSourceText(setting)}`}
        title={t`When you are not asked`}
      >
        <Select
          disabled={disabled}
          onValueChange={(next) => change({ [SETTING_KEYS.unattendedTrust]: next })}
          value={chosen.value}
        >
          <SelectTrigger id="unattended-trust">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {UNATTENDED_TRUST_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {setting.source === 'session' ? (
          <IconButton
            disabled={disabled}
            icon={<RetryIcon aria-hidden="true" />}
            label={t`Use the service’s choice`}
            onClick={() => change({ [SETTING_KEYS.unattendedTrust]: null })}
            size="sm"
          />
        ) : null}
      </SettingsRow>
    </>
  );
}
