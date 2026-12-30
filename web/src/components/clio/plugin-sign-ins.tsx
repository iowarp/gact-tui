import type { PluginSignIn } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRoundIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { pluginSignInSentence } from '@/lib/plugin-review';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { TechnicalDetails } from './technical-details';
import { t } from '@lingui/core/macro';

/**
 * The sign-ins of one plugin, with the field for each secret of its own. The value goes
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
      <h3 className="text-sm font-medium">{t`Your sign-ins`}</h3>
      <ul className="grid min-w-0 gap-3">
        {signIns.map((signIn) => (
          <li
            className="flex min-w-0 items-start gap-2 text-sm"
            data-slot="plugin-sign-in"
            key={signIn.name}
          >
            <KeyRoundIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="grid min-w-0 flex-1 gap-1">
              <span className="min-w-0 break-words">{pluginSignInSentence(signIn)}</span>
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
      <p className="text-xs text-muted-foreground">
        {t`The sign-in is added when a request is sent. The plugin's code never sees it, and it goes to no other host.`}
      </p>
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

/** The sign-ins of an installed plugin, read from the service. Nothing for a plugin without any. */
export function InstalledPluginSignIns({
  marketplace,
  plugin,
}: {
  marketplace: string;
  plugin: string;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const queryKey = queryKeys.key(
    'plugin-sign-ins',
    settings.endpoint,
    connectionScope(settings),
    marketplace,
    plugin,
  );
  const signIns = useQuery({
    queryKey,
    queryFn: ({ signal }) => repository.pluginSignIns(marketplace, plugin, signal),
  });
  if (!signIns.data?.sign_ins.length) return null;
  return (
    <div className="mt-4">
      <PluginSignIns
        marketplace={marketplace}
        onChanged={() => void queryClient.invalidateQueries({ queryKey })}
        plugin={plugin}
        signIns={signIns.data.sign_ins}
      />
    </div>
  );
}

/** What the plugins of a marketplace would sign in to as the person, said before the yes. */
export function MarketplaceSignIns({ name }: { name: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const review = useQuery({
    queryKey: ['plugin-review', connectionScope(settings), name],
    queryFn: ({ signal }) =>
      repository.pluginReview(`/v1/plugins/${encodeURIComponent(name)}/review`, signal),
  });
  if (review.isError) {
    return (
      <p className="mt-2 text-destructive" role="alert">
        {t`What its plugins would sign in to could not be read.`}
      </p>
    );
  }
  const cards = review.data?.cards.filter((card) => card.sign_ins.length > 0) ?? [];
  return cards.map(({ marketplace, card, sign_ins: signIns }) => (
    <div className="mt-3" key={card.id}>
      <p className="font-medium">{card.title || card.id}</p>
      <PluginSignIns
        marketplace={marketplace}
        onChanged={() => void review.refetch()}
        plugin={card.id}
        signIns={signIns}
      />
    </div>
  ));
}
