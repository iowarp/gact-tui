import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { LockIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useRepository } from '@/hooks/use-repository';
import { announce } from '@/lib/announce';
import { vocab } from '@/lib/brand-vocabulary';
import { providerDisplayName } from '@/lib/provider-presentation';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { useConnectionSettings } from '@/providers/connection-provider';
import { SaveBar } from './primitives/save-bar';
import { StatusIndicator } from './primitives/status-indicator';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { type LocalProfile, useLocalProfile } from './settings-profile-store';
import { t } from '@lingui/core/macro';

const FIELD =
  'h-[1.875rem] rounded-md px-[9px] text-menu placeholder:text-faint md:text-menu';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** Name, email and a few words about the person, saved only on this computer. */
const { agent } = vocab;

export function ProfileSettings() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const { profile, save } = useLocalProfile();
  const [draft, setDraft] = useState<Partial<LocalProfile>>({});
  const configuration = useQuery({
    queryKey: queryKeys.key('language-model-configuration', settings.endpoint),
    queryFn: ({ signal }) => repository.languageModelConfiguration(signal),
    enabled: Boolean(settings.endpoint),
  });
  const signInProviders = (configuration.data?.presets ?? []).filter(
    (preset) => preset.auth_method === 'subscription' || preset.auth_method === 'oauth',
  );
  const value: LocalProfile = { ...profile, ...draft };
  const changed = (Object.keys(draft) as (keyof LocalProfile)[]).filter(
    (field) => (draft[field] ?? '').trim() !== profile[field],
  );
  const emailError =
    value.email.trim() && !EMAIL.test(value.email.trim()) ? t`Enter an email address.` : undefined;
  const edit = (field: keyof LocalProfile) => (next: string) =>
    setDraft((current) => ({ ...current, [field]: next }));

  return (
    <div>
      <SettingsSectionHeading
        info={t`Who you are, for ${agent}. Saved only on this computer.`}
        title={t`Profile`}
      />
      <SettingsRow dirty={changed.includes('name')} htmlFor="profile-name" title={t`Name`}>
        <Input
          autoComplete="name"
          className={FIELD}
          id="profile-name"
          onChange={(event) => edit('name')(event.target.value)}
          value={value.name}
        />
      </SettingsRow>
      <SettingsRow
        dirty={changed.includes('email')}
        error={emailError}
        htmlFor="profile-email"
        title={t`Email`}
      >
        <Input
          aria-invalid={Boolean(emailError)}
          autoComplete="email"
          className={FIELD}
          id="profile-email"
          onChange={(event) => edit('email')(event.target.value)}
          placeholder={t`Optional`}
          type="email"
          value={value.email}
        />
      </SettingsRow>
      <SettingsRow
        info={t`What you work on and how. Kept on this computer; not sent to ${agent} yet.`}
        dirty={changed.includes('about')}
        htmlFor="profile-about"
        title={t`About you`}
      >
        <Textarea
          className={cn(
            FIELD,
            'h-[3.875rem] min-h-[3.875rem] resize-none py-1.5 leading-[1.45] field-sizing-fixed',
          )}
          id="profile-about"
          onChange={(event) => edit('about')(event.target.value)}
          value={value.about}
        />
      </SettingsRow>
      <p
        className="flex h-[1.875rem] min-w-0 items-center gap-2 text-xs whitespace-nowrap text-muted-foreground"
        data-slot="settings-footnote"
      >
        <LockIcon aria-hidden="true" className="size-[0.8125rem] shrink-0" />
        <span className="min-w-0 truncate">{t`Stays local. Saved only on this computer.`}</span>
      </p>
      {signInProviders.length > 0 ? (
        <section aria-label={t`Provider sign-in`} data-slot="profile-provider-sign-in">
          <SettingsGroupLabel>{t`Provider sign-in`}</SettingsGroupLabel>
          {signInProviders.map((preset) => {
            const label = providerDisplayName(preset, preset.label);
            const signedIn = Boolean(preset.is_authenticated);
            return (
              <SettingsRow key={preset.id} title={label}>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <StatusIndicator
                    label={signedIn ? t`Signed in` : t`Not signed in`}
                    tone={signedIn ? 'success' : 'warning'}
                  />
                  <Button asChild size="sm" variant="outline">
                    <Link to="/settings/providers">
                      {signedIn ? t`Manage` : t`Sign in`}
                    </Link>
                  </Button>
                </div>
              </SettingsRow>
            );
          })}
        </section>
      ) : null}
      <SaveBar
        count={changed.length}
        invalid={Boolean(emailError)}
        onDiscard={() => setDraft({})}
        onSave={() => {
          save(value);
          setDraft({});
          announce(t`Profile saved`);
        }}
      />
    </div>
  );
}
