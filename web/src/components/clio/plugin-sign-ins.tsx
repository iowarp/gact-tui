import type { PluginSignIn } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { KeyRoundIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { useRepository } from '@/hooks/use-repository';
import { signInSentence } from '@/lib/plugin-card-text';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { t } from '@lingui/core/macro';

/**
 * The sign-ins of one plugin and the secrets its tool servers take, with the field for each secret of its own. The value goes
 * to the service's vault and never comes back here: only whether there is one.
 */
export function PluginSignIns({
  marketplace,
  plugin,
  signIns,
  onChanged,
}: {
  marketplace: string;
  plugin: string;
  signIns: readonly PluginSignIn[];
  onChanged: () => void;
}) {
  if (signIns.length === 0) return null;
  return (
    <section aria-label={t`Your sign-ins`} className="grid min-w-0 gap-1.5">
      <h3 className="font-medium">{t`Your sign-ins`}</h3>
      <ul className="grid min-w-0 gap-3">
        {signIns.map((signIn) => (
          <li
            className="flex min-w-0 items-start gap-2"
            data-slot="plugin-sign-in"
            key={signIn.name}
          >
            <KeyRoundIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="grid min-w-0 flex-1 gap-1">
              <span className="min-w-0 break-words">{signInSentence(signIn)}</span>
              {signIn.optional ? (
                <span className="text-xs text-muted-foreground">{t`It works without it.`}</span>
              ) : null}
              {signIn.views ? (
                <span className="text-xs text-muted-foreground">
                  {t`Its views read from there with it too, when they are open.`}
                </span>
              ) : null}
              {signIn.connection ? (
                <ConnectionState signIn={signIn} />
              ) : (
                <SecretField
                  marketplace={marketplace}
                  onChanged={onChanged}
                  plugin={plugin}
                  signIn={signIn}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      {signIns.some(({ servers }) => servers.length === 0) ? (
        <p className="text-xs text-muted-foreground">
          {t`The sign-in is added when a request is sent. The plugin's code never sees it, and it goes to no other host.`}
        </p>
      ) : null}
      {signIns.some(({ servers }) => servers.length > 0) ? (
        <p className="text-xs text-muted-foreground">
          {t`A program named beside a secret receives it and can read it. No other plugin gets it.`}
        </p>
      ) : null}
    </section>
  );
}

function ConnectionState({ signIn }: { signIn: PluginSignIn }) {
  const connection = signIn.connection_title || (signIn.connection ?? '');
  const said =
    signIn.state === 'ready'
      ? t`You are signed in to ${connection}`
      : signIn.state === 'needs_sign_in_again'
        ? t`Your sign-in to ${connection} ended. Sign in again in Settings`
        : t`You are not signed in to ${connection} yet. Sign in to it in Settings`;
  return (
    <span className="text-xs text-muted-foreground" role="status">
      {said}
    </span>
  );
}

function SecretField({
  marketplace,
  plugin,
  signIn,
  onChanged,
}: {
  marketplace: string;
  plugin: string;
  signIn: PluginSignIn;
  onChanged: () => void;
}) {
  const id = useId();
  const repository = useRepository();
  const [secret, setSecret] = useState('');
  const saved = signIn.state === 'ready';
  const save = useMutation({
    mutationFn: (value: string | null) =>
      repository.setPluginSecret(marketplace, plugin, signIn.name, value),
    onSuccess: () => {
      setSecret('');
      onChanged();
    },
  });
  const label = signIn.title || signIn.name;
  return (
    <form
      className="grid min-w-0 gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        // Kept inside a dialog that may have a form of its own.
        event.stopPropagation();
        if (secret.trim()) save.mutate(secret);
      }}
    >
      <label className="text-xs font-medium" htmlFor={id}>
        {label}
      </label>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          aria-describedby={signIn.description ? `${id}-hint` : undefined}
          autoComplete="new-password"
          className="h-8 min-w-0"
          disabled={save.isPending}
          id={id}
          onChange={(event) => setSecret(event.target.value)}
          placeholder={saved ? t`Saved. Type a new one to replace it` : ''}
          spellCheck={false}
          type="password"
          value={secret}
        />
        <Button disabled={!secret.trim() || save.isPending} size="sm" type="submit">
          {t`Save`}
        </Button>
        {saved ? (
          <Button
            disabled={save.isPending}
            onClick={() => save.mutate(null)}
            size="sm"
            type="button"
            variant="outline"
          >
            {t`Remove`}
          </Button>
        ) : null}
      </div>
      {signIn.description ? (
        <span className="break-words text-xs text-muted-foreground" id={`${id}-hint`}>
          {signIn.description}
        </span>
      ) : null}
      {save.isError ? (
        <div className="text-xs text-destructive" role="alert">
          <p>{t`${label} could not be saved. Check that it is one line of text, and try again.`}</p>
          <TechnicalDetails title={t`Technical details`}>
            <p className="break-words">{save.error.message}</p>
          </TechnicalDetails>
        </div>
      ) : null}
    </form>
  );
}
