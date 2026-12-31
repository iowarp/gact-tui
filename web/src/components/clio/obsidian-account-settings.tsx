import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import { Button } from '@clio/view-kit/react/button';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { vocab } from '@/lib/brand-vocabulary';
import { UnifiedAuthControl } from './unified-auth-control';
import { SignInErrorAlert } from './sign-in-error-alert';
import { t, ph } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

const { agent } = vocab;

/** The same managed-client/account owner serves Settings and the vault connection flow. */
export function ObsidianAccountSettings() {
  const { settings } = useConnectionSettings();
  return <ObsidianAccountForm key={connectionScope(settings)} />;
}

function ObsidianAccountForm() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const client = useQueryClient();
  const key = ['obsidian-account', scope];
  const status = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => repository.obsidianStatus(signal),
    refetchInterval: (query) => (query.state.data?.state === 'installing' ? 1000 : false),
    retry: false,
  });
  const install = useMutation({
    mutationFn: () => repository.installObsidian(),
    onSuccess: (data) => client.setQueryData(key, data),
  });
  const error = status.error || install.error;
  return (
    <section className="grid gap-4" aria-label={t`Obsidian Sync account`}>
      <p className="text-sm text-muted-foreground">
        <Trans>
          Sync is optional. {agent} installs and manages the official client on this service. An{' '}
          <ExternalLink href="https://obsidian.md/sync" className="underline">
            Obsidian Sync subscription
          </ExternalLink>{' '}
          is required to use account sync.
        </Trans>
      </p>
      {status.isPending ? <p role="status">{t`Checking Obsidian Sync…`}</p> : null}
      {status.data &&
      (!status.data.installed ||
        status.data.state === 'installing' ||
        status.data.state === 'failed') ? (
        <div className="grid gap-2">
          <p role="status" className="text-sm">
            {status.data.message || t`The Sync client is not installed in ${agent} yet.`}
          </p>
          <Button
            type="button"
            className="w-fit"
            variant="outline"
            disabled={install.isPending || status.data.state === 'installing'}
            onClick={() => install.mutate()}
          >
            {status.data.state === 'installing'
              ? t`Installing client…`
              : status.data.state === 'failed'
                ? t`Retry installation`
                : t`Install Sync client`}
          </Button>
        </div>
      ) : status.data?.installed ? (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            {t`Client ${ph({ version: status.data.version })} is managed by ${agent}.`}
          </p>
          <UnifiedAuthControl
            fallbackLabel="Obsidian Sync"
            onReady={() => {
              void client.invalidateQueries({ queryKey: key });
              void client.invalidateQueries({ queryKey: ['obsidian-vaults', scope] });
            }}
            onSignedOut={() => {
              void client.invalidateQueries({ queryKey: key });
              void client.invalidateQueries({ queryKey: ['obsidian-vaults', scope] });
            }}
            showPostureNotice={false}
            subjectId="obsidian:sync:default"
            variant="row"
          />
        </div>
      ) : null}
      {error ? <SignInErrorAlert error={error} /> : null}
    </section>
  );
}
