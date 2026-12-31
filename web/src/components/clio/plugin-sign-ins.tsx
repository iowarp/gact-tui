import type { PluginSignIn } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { KeyRoundIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useSignInsChanged, type PluginKeys } from '@/hooks/use-plugin-keys';
import { useRepository } from '@/hooks/use-repository';
import { signInSentence } from '@/lib/plugin-card-text';
import { ConnectionLink, KeyField, PluginKeyFields } from './plugin-key-field';
import { t } from '@lingui/core/macro';

/** The keys a question's answer saves. */
export interface PluginKeyAsk {
  keys: PluginKeys;
  /** The plugin's name. */
  title: string;
  disabled?: boolean;
}

/**
 * The sign-ins of one plugin and the secrets its tool servers take, with the field for each secret of its own. The value goes
 * to the service's vault and never comes back here: only whether there is one.
 */
export function PluginSignIns({
  marketplace,
  plugin,
  signIns,
  onChanged,
  asks,
}: {
  marketplace: string;
  plugin: string;
  signIns: readonly PluginSignIn[];
  onChanged: () => void;
  /** On a question whether to use the plugin: the answer saves what was typed for what it lacks. */
  asks?: PluginKeyAsk;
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
              {asks && signIn.state === 'needs_secret' ? (
                <PluginKeyFields
                  disabled={asks.disabled}
                  keys={asks.keys}
                  signIns={[signIn]}
                  title={asks.title}
                />
              ) : signIn.connection ? (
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
        ? t`Your sign-in to ${connection} ended.`
        : t`You are not signed in to ${connection} yet.`;
  return (
    <span className="text-xs text-muted-foreground" role="status">
      {said}
      {signIn.state === 'ready' ? null : (
        <>
          <br />
          <ConnectionLink signIn={signIn} />
        </>
      )}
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
  const repository = useRepository();
  const signInsChanged = useSignInsChanged();
  const [secret, setSecret] = useState('');
  const saved = signIn.state === 'ready';
  const save = useMutation({
    mutationFn: (value: string | null) =>
      repository.setPluginSecret(marketplace, plugin, signIn.name, value),
    onSuccess: () => {
      setSecret('');
      signInsChanged();
      onChanged();
    },
  });
  const give = () => {
    if (secret.trim()) save.mutate(secret);
  };
  return (
    <KeyField
      disabled={save.isPending}
      error={save.error}
      onChange={setSecret}
      onEnter={give}
      placeholder={saved ? t`Saved. Type a new one to replace it` : ''}
      signIn={signIn}
      value={secret}
    >
      <Button disabled={!secret.trim() || save.isPending} onClick={give} size="sm" type="button">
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
    </KeyField>
  );
}
