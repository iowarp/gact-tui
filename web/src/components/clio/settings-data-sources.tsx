import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TransportError,
  type RevocationOutcome,
  type SourceProvider,
} from '@clio/core/v3';
import { LogOutIcon } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { useAuthPosture } from '@/hooks/use-auth-posture';
import { useAuthSubjects } from '@/hooks/use-auth-subject';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ConnectedAccountSignIn } from './connected-source-auth';
import { AuthDelegationsSection } from './auth-delegations-panel';
import { UnifiedAuthStatusBadge } from './unified-auth-control';
import {
  CredentialLocationRow,
  RevocationOutcomeNotice,
} from './credential-location-row';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { SignInErrorAlert } from './sign-in-error-alert';
import { SlotButton } from './extension-parts';
import type { ObsidianChoice } from './obsidian-source-form';
import { DetailPane, ListDetailLayout } from './primitives/detail-pane';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemList, ItemRow } from './primitives/item-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator, type StatusTone } from '@clio/view-kit/react/status-indicator';
import { SettingsGroupLabel } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { SettingsSourceConnect } from './settings-source-connect';
import { SourceProviderLogo } from './source-provider-logo';
import { t, ph } from '@lingui/core/macro';

const { agent } = vocab;

const INFO = t`Sign in to services that require an account, then connect their data to a workspace or create a new knowledge vault. Accounts are shared across workspaces on this service. Signing in does not attach data or grant an agent access to a dataset. Manage attached sources in the workspace Files view.`;

/** What each account brings, for a row that has no account name to show. */
const PURPOSE: Partial<Record<SourceProvider['id'], string>> = {
  github: t`Repository folders at a branch, tag or commit`,
  google_drive: t`Files and folders from Google Drive`,
  globus: t`Collections and transfers through Globus`,
  ndp: t`Datasets from National Data Platform catalogs`,
  obsidian: t`Knowledge graphs from linked notes`,
};

/** A service that does not serve these routes at all, as opposed to one that failed. */
const unsupported = (error: unknown) =>
  error instanceof TransportError && [404, 405, 501].includes(error.status ?? 0);

/** The provider's square brand mark at the row's icon size. */
function AccountLogo({ provider }: { provider: SourceProvider['id'] }) {
  return <SourceProviderLogo provider={provider} size="md" />;
}

function accountState(row: SourceProvider): { tone: StatusTone; label: string } | null {
  if (row.id === 'obsidian') return { tone: 'idle', label: t`Local` };
  if (row.authenticated) return { tone: 'success', label: t`Signed in` };
  if (!row.configured) return { tone: 'warning', label: t`Setup needed` };
  return { tone: 'idle', label: t`Signed out` };
}

function accountMeta(row: SourceProvider): string {
  if (row.authenticated && row.account_name)
    return t`Signed in as ${ph({ account_name: row.account_name })}`;
  if (!row.configured && row.setup_requirement) return row.setup_requirement;
  return PURPOSE[row.id] ?? '';
}

/** Shared accounts and explicit workspace-scoped source entry points. */
export function DataSourceSettings() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const client = useQueryClient();
  const [connection, setConnection] = useState<{
    scope: string;
    provider: SourceProvider;
    choice?: ObsidianChoice;
  }>();
  const [selection, setSelection] = useState<{ scope: string; provider: SourceProvider }>();
  const [leaving, setLeaving] = useState<{ scope: string; provider: SourceProvider }>();
  const [revocationNotice, setRevocationNotice] = useState<{
    scope: string;
    outcomes: RevocationOutcome[];
  }>();
  const authPosture = useAuthPosture();
  const login = selection?.scope === scope ? selection.provider : undefined;
  const signingOut = leaving?.scope === scope ? leaving.provider : undefined;
  const recentRevocations =
    revocationNotice?.scope === scope ? revocationNotice.outcomes : [];
  const setLogin = (provider?: SourceProvider) =>
    setSelection(provider ? { scope, provider } : undefined);
  const connect = (provider: SourceProvider, choice?: ObsidianChoice) =>
    setConnection({ scope, provider, choice });
  const authSubjects = useAuthSubjects();
  const subjectByProvider = new Map(
    (authSubjects.data ?? [])
      .filter((item) => item.kind === 'storage_account' || item.kind === 'storage')
      .map((item) => [item.provider_id, item]),
  );
  const providers = useQuery({
    queryKey: ['connected-storage', scope, 'accounts'],
    queryFn: ({ signal }) => repository.storageProviders(signal),
    retry: false,
  });
  const signOut = useMutation({
    mutationFn: (provider: SourceProvider) =>
      repository.signOutAuthSubject(`storage:${provider.id}`),
    onSuccess: async (result) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['connected-storage', scope] }),
        client.invalidateQueries({ queryKey: queryKeys.key('auth-posture', settings.endpoint) }),
      ]);
      if (result.revocation.length > 0) {
        setRevocationNotice({ scope, outcomes: result.revocation });
      }
      setLeaving(undefined);
    },
  });
  const accounts =
    providers.data?.providers.filter(
      (row) => row.authentication === 'browser' || row.id === 'obsidian',
    ) ?? [];

  const row = (account: SourceProvider) => {
    const liveSubject = subjectByProvider.get(account.id);
    const state = accountState(account);
    const obsidian = account.id === 'obsidian';
    const isAuthed = liveSubject ? liveSubject.state === 'ready' : account.authenticated;
    const baseMeta =
      liveSubject?.state === 'failed' && liveSubject.error_message
        ? liveSubject.error_message
        : liveSubject?.state === 'expired'
          ? liveSubject.error_message || t`Sign-in expired. Sign in again.`
          : liveSubject?.state === 'revoked'
            ? liveSubject.error_message || t`Access revoked. Sign in again.`
            : accountMeta(account);
    const showLocation = Boolean(
      account.credential_location &&
        (account.authenticated ||
          account.credential_location.locked ||
          account.credential_location.backend === 'policy_blocked' ||
          (account.credential_location.policy_locked && Boolean(account.credential_location.detail))),
    );
    const metaNode =
      showLocation && account.credential_location ? (
        <span className="flex min-w-0 flex-col gap-0.5">
          {baseMeta ? <span>{baseMeta}</span> : null}
          <CredentialLocationRow
            authenticated={account.authenticated}
            location={account.credential_location}
            providerId={obsidian ? undefined : account.id}
            providerName={account.name}
          />
        </span>
      ) : (
        baseMeta || undefined
      );
    return (
      <ItemRow
        actions={
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <IconButton
                icon={<MoreIcon />}
                label={t`More actions for ${ph({ name: account.name })}`}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem
                onSelect={() => connect(account, obsidian ? 'existing' : undefined)}
              >
                {obsidian ? t`Connect an existing vault…` : t`Connect to a workspace…`}
              </DropdownMenuItem>
              {account.authenticated && account.account_url ? (
                <DropdownMenuItem asChild>
                  <ExternalLink href={account.account_url}>{t`Manage access`}</ExternalLink>
                </DropdownMenuItem>
              ) : null}
              {account.authenticated ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      signOut.reset();
                      setLeaving({ scope, provider: account });
                    }}
                  >
                    {t`Sign out…`}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        }
        icon={<AccountLogo provider={account.id} />}
        key={account.id}
        meta={metaNode}
        wrapMeta
        selected={login?.id === account.id}
        slot={
          obsidian ? (
            <SlotButton onClick={() => connect(account, 'new')}>{t`New vault`}</SlotButton>
          ) : isAuthed ? null : (
            <SlotButton
              disabled={!account.configured}
              label={t`Sign in to ${ph({ name: account.name })}`}
              onClick={() => setLogin(account)}
            >
              {t`Sign in`}
            </SlotButton>
          )
        }
        status={
          liveSubject && !obsidian ? (
            <UnifiedAuthStatusBadge state={liveSubject.state} />
          ) : state ? (
            <StatusIndicator label={state.label} tone={state.tone} />
          ) : null
        }
        title={account.name}
      />
    );
  };

  const list = (
    <div className="min-w-0">
      <SettingsGroupLabel className="mt-2">{t`Accounts`}</SettingsGroupLabel>
      <SecretStorePostureNotice className="mb-2" posture={authPosture.data} />
      {recentRevocations.length > 0 ? (
        <RevocationOutcomeNotice className="mb-2" outcomes={recentRevocations} />
      ) : null}
      <ItemList label={t`Data source accounts`}>
        {providers.isPending ? (
          <StateView kind="loading" size="row" title={t`Loading accounts…`} />
        ) : providers.error ? (
          unsupported(providers.error) ? (
            <StateView
              kind="unavailable"
              size="row"
              title={t`This service doesn’t offer data sources.`}
            />
          ) : (
            <StateView
              action={{ label: t`Retry`, onClick: () => void providers.refetch() }}
              kind="error"
              size="row"
              title={t`Accounts couldn’t be loaded.`}
            />
          )
        ) : accounts.length ? (
          accounts.map(row)
        ) : (
          <StateView
            kind="empty"
            size="row"
            title={t`No account providers are available on this service.`}
          />
        )}
      </ItemList>
      <AuthDelegationsSection hideWhenUnsupported showPolicyRows={false} />
    </div>
  );

  return (
    <div className="min-w-0">
      <SettingsSectionHeading info={INFO} title={t`Data sources`} />
      <ListDetailLayout
        detail={
          login ? (
            <DetailPane
              icon={<AccountLogo provider={login.id} />}
              key={`${scope}:${login.id}`}
              onClose={() => setLogin(undefined)}
              title={t`Sign in to ${ph({ name: login.name })}`}
            >
              <ConnectedAccountSignIn
                appUrl={login.account_url}
                onComplete={() => {
                  void client.invalidateQueries({ queryKey: ['connected-storage', scope] });
                  void client.invalidateQueries({
                    queryKey: queryKeys.key('auth-posture', scope),
                  });
                  setLogin(undefined);
                }}
                provider={login.id}
              />
            </DetailPane>
          ) : undefined
        }
        list={list}
      />
      <DialogFrame
        confirm={{
          label: signOut.isPending ? t`Signing out…` : t`Sign out`,
          disabled: signOut.isPending,
          onConfirm: () => {
            if (signingOut) signOut.mutate(signingOut);
          },
        }}
        description={t`This signs you out across all workspaces on this ${agent}.`}
        icon={<LogOutIcon className="size-3.5" />}
        onOpenChange={(open) => {
          if (!open && !signOut.isPending) setLeaving(undefined);
        }}
        open={Boolean(signingOut)}
        title={
          signingOut?.name
            ? t`Sign out of ${ph({ name: signingOut.name })}?`
            : t`Sign out of account?`
        }
      >
        <p className="text-muted-foreground">
          {t`Downloaded files stay available. Linked folders will need you to sign in again.`}
        </p>
        {signOut.error ? (
          <SignInErrorAlert
            className="mt-2"
            error={signOut.error}
            fallback={t`Couldn’t sign out. Try again.`}
          />
        ) : null}
      </DialogFrame>
      {connection?.scope === scope ? (
        <SettingsSourceConnect
          choice={connection.choice}
          key={`${scope}:${connection.provider.id}:${connection.choice}`}
          onClose={() => setConnection(undefined)}
          provider={connection.provider}
        />
      ) : null}
    </div>
  );
}
